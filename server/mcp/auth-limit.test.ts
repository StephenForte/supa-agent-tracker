import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';

import { buildApp } from '../app/build-app.js';
import { createLoggerOptions } from '../app/logging.js';
import { createDb } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { createPool } from '../db/pool.js';
import { users } from '../db/schema.js';
import { migrationsDir, spaRoot } from '../paths.js';
import * as credentials from '../repo/credentials.js';
import { createScratchDatabase, type ScratchDatabase } from '../test/database.js';
import { hashToken } from '../tokens/auth.js';
import { createRejectedBearerLimiter } from './auth-limit.js';

const userId = 'mcp-auth-limit-owner';
const origin = 'https://tracker.example.test';
const missingChallenge = `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource", error_description="Supa Agent Tracker uses bearer tokens; add Authorization: Bearer <token> (Settings -> MCP tokens). OAuth sign-in is not available."`;
const invalidChallenge = `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource", error="invalid_token", error_description="Token missing, revoked or mistyped; create a new one in Settings -> MCP tokens."`;
const rejectionLimitMessage = 'Address bearer rejection limit exceeded';
const unknownBearer = () => `Bearer sat_${randomBytes(32).toString('base64url')}`;

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { wait, release };
}

describe('MCP bearer lookup limits over real Postgres', () => {
  let scratch: ScratchDatabase;
  let pool: pg.Pool;
  let app: FastifyInstance;
  const logs: string[] = [];

  beforeAll(async () => {
    scratch = await createScratchDatabase();
    pool = createPool(scratch.connectionString);
    await runMigrations(pool, migrationsDir);
    await createDb(pool).insert(users).values({ id: userId, email: 'mcp-auth-limit@example.test' });
    app = await buildApp({
      config: { databaseUrl: scratch.connectionString, publicUrl: origin, nodeEnv: 'test',
        port: 0, migrateOnBoot: false, trustProxyHops: 0 },
      pool, migrationsDir, spaRoot, logger: createLoggerOptions({ write: (message) => logs.push(message) }),
    });
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await scratch?.drop();
  });

  async function issue(label: string) {
    const response = await app.inject({
      method: 'POST', url: '/api/tokens', headers: { 'x-test-user-id': userId },
      payload: { label, project_ids: [], request_id: label },
    });
    expect(response.statusCode).toBe(200);
    const { plaintext, token } = response.json<{ plaintext: string; token: { id: string } }>();
    return { bearer: `Bearer ${plaintext}`, id: token.id };
  }

  function request(remoteAddress: string, authorization?: string, extraHeaders: Record<string, string> = {}) {
    const headers = authorization === undefined ? extraHeaders : { authorization, ...extraHeaders };
    return app.inject({ method: 'GET', url: '/mcp', remoteAddress, headers });
  }

  it('rejects the 21st bearer before acquiring a connection and isolates addresses', async () => {
    const blockedIp = '192.0.2.1';
    const { bearer } = await issue('isolated-address');
    const acquired = vi.fn();
    pool.on('acquire', acquired);
    try {
      for (let i = 0; i < 20; i++) {
        expect((await request(blockedIp, unknownBearer())).statusCode).toBe(401);
      }
      expect(acquired).toHaveBeenCalledTimes(20);
      acquired.mockClear();

      const limited = await request(blockedIp, unknownBearer());
      expect(limited.statusCode).toBe(429);
      expect(limited.headers).toMatchObject({ 'retry-after': '60', 'cache-control': 'no-store' });
      expect(limited.json().error).toEqual({ code: 'rate_limited', message: rejectionLimitMessage });
      for (let i = 0; i < 50; i++) {
        expect((await request(blockedIp, unknownBearer())).statusCode).toBe(429);
      }
      expect(acquired, 'Blocked bearer requests acquired a Postgres connection').not.toHaveBeenCalled();

      expect((await request(blockedIp, bearer)).statusCode).toBe(429);
      expect((await request(blockedIp, bearer, { 'x-forwarded-for': '203.0.113.88' })).statusCode).toBe(429);
      expect((await request(blockedIp, bearer, { origin })).statusCode).toBe(403);
      expect((await request(blockedIp, 'Bearer invalid')).statusCode).toBe(401);
      expect(acquired).not.toHaveBeenCalled();
      expect((await request('192.0.2.2', bearer)).statusCode).toBe(405);
      expect(acquired).toHaveBeenCalled();
    } finally {
      pool.off('acquire', acquired);
    }
  });

  it('serves valid bearers from one address up to the unchanged credential limit', async () => {
    const { bearer } = await issue('valid-only');
    for (let i = 0; i < 200; i++) {
      const response = await request('192.0.2.3', bearer);
      expect(response.statusCode).toBe(i < 120 ? 405 : 429);
      if (i >= 120) {
        expect(response.json().error).toEqual({ code: 'rate_limited', message: 'Credential request limit exceeded' });
      }
    }
  });

  it('preserves the challenges for missing and malformed headers without acquiring a connection', async () => {
    const ip = '192.0.2.4';
    const { bearer } = await issue('malformed-only');
    const acquired = vi.fn();
    pool.on('acquire', acquired);
    try {
      for (let i = 0; i < 30; i++) {
        for (const authorization of [undefined, 'Bearer invalid', 'Basic x']) {
          const response = await request(ip, authorization);
          expect(response.statusCode).toBe(401);
          expect(response.headers['www-authenticate']).toBe(authorization ? invalidChallenge : missingChallenge);
        }
      }
      expect(acquired).not.toHaveBeenCalled();
      expect((await request(ip, bearer)).statusCode).toBe(405);
    } finally {
      pool.off('acquire', acquired);
    }
  });

  it('counts a revoked bearer and reopens the original window at 60 seconds', async () => {
    const ip = '192.0.2.5';
    const revoked = await issue('revoked');
    const valid = await issue('window-expiry');
    const revocation = await app.inject({
      method: 'POST', url: `/api/tokens/${revoked.id}/revoke`, headers: { 'x-test-user-id': userId },
      payload: { expected_revision: 1, request_id: 'revoke' },
    });
    expect(revocation.statusCode).toBe(200);

    const start = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      expect((await request(ip, revoked.bearer)).statusCode).toBe(401);
      now.mockReturnValue(start + 59_999);
      for (let i = 0; i < 19; i++) {
        expect((await request(ip, unknownBearer())).statusCode).toBe(401);
      }
      expect((await request(ip, valid.bearer)).statusCode).toBe(429);
      now.mockReturnValue(start + 60_000);
      expect((await request(ip, valid.bearer)).statusCode).toBe(405);
    } finally {
      now.mockRestore();
    }
  });

  it('holds slots through the last-used touch and releases them after success and database errors', async () => {
    const { bearer } = await issue('concurrent');
    const queuedTokens: string[] = [];
    for (let i = 0; i < 100; i++) queuedTokens.push((await issue(`queued-${i}`)).bearer);
    const touch = credentials.touchCredentialLastUsed;
    const holds = Array.from({ length: 4 }, gate);
    let entered = 0;
    const touchSpy = vi.spyOn(credentials, 'touchCredentialLastUsed');
    for (const hold of holds) {
      touchSpy.mockImplementationOnce(async (...args) => {
        entered += 1;
        await hold.wait;
        await touch(...args);
      });
    }
    const pending = holds.map((_, i) => request(`192.0.2.${10 + i}`, bearer).then((response) => response));
    const acquired = vi.fn();
    pool.on('acquire', acquired);
    try {
      await vi.waitFor(() => expect(entered).toBe(4));
      const countWhileHeld = acquired.mock.calls.length;
      const ip = '192.0.2.20';
      const originalLookup = credentials.authenticateCredentialHash;
      let queuedLookupsRunning = 0;
      let peakQueuedLookups = 0;
      const lookupOrder = vi.spyOn(credentials, 'authenticateCredentialHash').mockImplementation(async (...args) => {
        queuedLookupsRunning++;
        peakQueuedLookups = Math.max(peakQueuedLookups, queuedLookupsRunning);
        try {
          return await originalLookup(...args);
        } finally {
          queuedLookupsRunning--;
        }
      });
      let completed = 0;
      const queued = queuedTokens.map((token) => request(ip, token).then((response) => {
        completed += 1;
        return response.statusCode;
      }));
      for (let i = 0; i < 21; i++) {
        const busy = await request(ip, bearer);
        expect(busy.statusCode).toBe(429);
        expect(busy.headers).toMatchObject({ 'retry-after': '1', 'cache-control': 'no-store' });
        expect(busy.json().error.code).toBe('rate_limited');
      }
      expect(acquired).toHaveBeenCalledTimes(countWhileHeld);
      expect(completed).toBe(0);
      expect(lookupOrder).not.toHaveBeenCalled();
      // Keep three touches held so the fourth slot must serve the entire FIFO.
      holds[0]!.release();
      await vi.waitFor(() => expect(completed, 'queued requests stopped draining').toBe(100), { timeout: 3000 });
      expect(await Promise.all(queued)).toEqual(Array(100).fill(405));
      expect(lookupOrder.mock.calls.map(([, hash]) => hash))
        .toEqual(queuedTokens.map((token) => hashToken(token.slice('Bearer '.length))));
      expect(peakQueuedLookups).toBe(1);
      lookupOrder.mockRestore();
      expect((await request(ip, bearer)).statusCode).toBe(405);

      for (let i = 0; i < 19; i++) {
        expect((await request(ip, unknownBearer())).statusCode).toBe(401);
      }
      const tokenHash = hashToken(bearer.slice('Bearer '.length));
      const lookup = vi.spyOn(credentials, 'authenticateCredentialHash')
        .mockRejectedValueOnce(new Error(`Failed query: test lookup\nparams: ${tokenHash}`));
      try {
        const failed = await request(ip, bearer);
        expect(failed.statusCode).toBe(500);
        expect(failed.json().error).toEqual({ code: 'internal_error', message: 'Internal server error' });
        expect(logs.some((line) => line.includes(tokenHash)), 'Database error leaked the bearer hash').toBe(false);
        expect(logs.some((line) => line.includes('MCP bearer lookup failed'))).toBe(true);
        expect((await request(ip, bearer)).statusCode).toBe(405);
      } finally {
        lookup.mockRestore();
      }
    } finally {
      for (const hold of holds) hold.release();
      const responses = await Promise.all(pending);
      vi.restoreAllMocks();
      pool.off('acquire', acquired);
      expect(responses.map((r) => r.statusCode)).toEqual([405, 405, 405, 405]);
    }
  });

  it('rechecks queued addresses before acquiring a connection and serves another address', async () => {
    const { bearer } = await issue('separate-address');
    const acquired = vi.fn();
    pool.on('acquire', acquired);
    try {
      const attempts = Array.from({ length: 103 }, () =>
        request('192.0.2.60', unknownBearer()).then((r) => r.statusCode));
      const valid = request('192.0.2.61', bearer).then((r) => r.statusCode);
      for (let i = 103; i < 200; i++) {
        attempts.push(request('192.0.2.60', unknownBearer()).then((r) => r.statusCode));
      }
      const statuses = await Promise.all(attempts);
      expect(await valid).toBe(405);
      expect(statuses.every((code) => code === 401 || code === 429)).toBe(true);
      expect(statuses.filter((code) => code === 401).length).toBeGreaterThanOrEqual(20);
      // The valid credential uses two connections (lookup and last-used touch).
      expect(acquired.mock.calls.length - 2, 'connections acquired for rejected bearers').toBeLessThanOrEqual(24);
    } finally {
      pool.off('acquire', acquired);
    }
  });

  it.each(['lookup', 'touch'] as const)('recovers all four slots after a queued %s error', async (phase) => {
    const { bearer } = await issue(`slot-recovery-${phase}`);
    const hold = gate();
    const fresh = gate();
    const original = credentials.authenticateCredentialHash;
    const lookup = vi.spyOn(credentials, 'authenticateCredentialHash');
    let started = 0;
    let running = 0;
    let peak = 0;
    lookup.mockImplementation(async (...args) => {
      const index = started++;
      peak = Math.max(peak, ++running);
      try {
        if (index < 4) await hold.wait;
        if (index === 0 && phase === 'lookup') throw new Error('lookup failed');
        if (index >= 6) await fresh.wait;
        return await original(...args);
      } finally {
        running--;
      }
    });
    if (phase === 'touch') vi.spyOn(credentials, 'touchCredentialLastUsed').mockRejectedValueOnce(new Error('touch failed'));
    const send = () => request('192.0.2.70', bearer).then((r) => r.statusCode);
    try {
      const first = Array.from({ length: 6 }, send);
      await vi.waitFor(() => expect(running).toBe(4));
      hold.release();
      expect((await Promise.all(first)).sort()).toEqual([405, 405, 405, 405, 405, 500]);
      const next = Array.from({ length: 4 }, send);
      await vi.waitFor(() => expect(running, 'a slot was lost after the error').toBe(4));
      fresh.release();
      expect(await Promise.all(next)).toEqual([405, 405, 405, 405]);
      expect(peak).toBe(4);
    } finally {
      hold.release();
      fresh.release();
      vi.restoreAllMocks();
    }
  });
});

it('bounds the rejection table without blocking untracked addresses and prunes expired entries', () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(0);
  try {
    const limiter = createRejectedBearerLimiter(1, 60_000);
    for (let i = 0; i < 10_000; i++) limiter.recordRejection(`2001:db8::${i.toString(16)}`);
    const overflow = '2001:db8::ffff';
    limiter.recordRejection(overflow);
    expect(limiter.isBlocked('2001:db8::0')).toBe(true);
    expect(limiter.isBlocked(overflow)).toBe(false);

    now.mockReturnValue(60_000);
    limiter.prune(60_000);
    expect(limiter.isBlocked('2001:db8::0')).toBe(false);
    limiter.recordRejection(overflow);
    expect(limiter.isBlocked(overflow)).toBe(true);
  } finally {
    now.mockRestore();
  }
});
