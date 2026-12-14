import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { FastifyInstance } from 'fastify';
import type { InjectPayload } from 'light-my-request';
import type pg from 'pg';

import { buildApp } from '../app/build-app.js';
import { createLoggerOptions } from '../app/logging.js';
import { createDb } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { createPool } from '../db/pool.js';
import { users } from '../db/schema.js';
import { migrationsDir, spaRoot } from '../paths.js';
import { createProject, type Project } from '../repo/projects.js';
import { createScratchDatabase, type ScratchDatabase } from '../test/database.js';
import { CREDENTIAL_REQUESTS_PER_MINUTE, JSON_RPC_BATCH_UNSUPPORTED } from './routes.js';

const userId = 'mcp-batch-owner';
const owner = { kind: 'user' as const, userId };
const origin = 'https://tracker.example.test';
const missingChallenge = `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource", error_description="Supa Agent Tracker uses bearer tokens; add Authorization: Bearer <token> (Settings -> MCP tokens). OAuth sign-in is not available."`;
const batchError = {
  jsonrpc: '2.0',
  error: { code: -32600, message: JSON_RPC_BATCH_UNSUPPORTED },
  id: null,
};
const accept = 'application/json, text/event-stream';
const sentinel = 'BATCH-SENTINEL-p2at-9f3c';

describe('MCP JSON-RPC batches over real Postgres', () => {
  let scratch: ScratchDatabase;
  let pool: pg.Pool;
  let app: FastifyInstance;
  let project: Project;
  let bearer: string;
  const logs: string[] = [];

  beforeAll(async () => {
    scratch = await createScratchDatabase();
    pool = createPool(scratch.connectionString);
    await runMigrations(pool, migrationsDir);
    const db = createDb(pool);
    await db.insert(users).values({ id: userId, email: 'mcp-batch@example.test' });
    project = await createProject(db, owner, { name: 'Batch', type: 'coding' });
    app = await buildApp({
      config: { databaseUrl: scratch.connectionString, publicUrl: origin, nodeEnv: 'test',
        port: 0, migrateOnBoot: false, trustProxyHops: 0 },
      pool, migrationsDir, spaRoot, logger: createLoggerOptions({ write: (message) => logs.push(message) }),
    });
    bearer = await issue('batch-token');
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await scratch?.drop();
  });

  async function issue(label: string) {
    const response = await app.inject({
      method: 'POST', url: '/api/tokens', headers: { 'x-test-user-id': userId },
      payload: { label, project_ids: [project.id], request_id: label },
    });
    expect(response.statusCode).toBe(200);
    return `Bearer ${response.json<{ plaintext: string }>().plaintext}`;
  }

  async function runCount() {
    const { rows } = await pool.query<{ n: number }>('select count(*)::int n from runs where project_id = $1', [project.id]);
    return rows[0]!.n;
  }

  function checkInMessage(requestId: string) {
    return {
      jsonrpc: '2.0', id: requestId, method: 'tools/call',
      params: { name: 'check_in', arguments: {
        project_id: project.id, agent_name: 'batch-worker', title: sentinel, workload_type: 'coding',
        task_id: 'P2-AT', request_id: requestId,
      } },
    };
  }

  function batchOf(count: number, prefix: string) {
    return Array.from({ length: count }, (_, index) => checkInMessage(`${prefix}-${index}`));
  }

  async function post(headers: Record<string, string | undefined>, payload: InjectPayload) {
    return app.inject({ method: 'POST', url: '/mcp', headers, payload });
  }

  function expectBatchRejected(response: Awaited<ReturnType<typeof post>>) {
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual(batchError);
    expect(response.headers['content-type']).toBe('application/json');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-request-id']).toEqual(expect.any(String));
    expect(String(response.headers['x-request-id']).length).toBeGreaterThan(0);
    expect(response.body).not.toContain(sentinel);
    expect(response.body).not.toContain(project.id);
  }

  it('rejects a 100-message check_in batch before any tool, server, or row', async () => {
    const before = await runCount();
    const connect = vi.spyOn(McpServer.prototype, 'connect');
    const handle = vi.spyOn(StreamableHTTPServerTransport.prototype, 'handleRequest');
    try {
      const response = await post(
        { authorization: bearer, 'content-type': 'application/json', accept },
        JSON.stringify(batchOf(100, 'hundred')),
      );
      expect(await runCount(), 'check_in rows created by the batch').toBe(before);
      expectBatchRejected(response);
      expect(connect).not.toHaveBeenCalled();
      expect(handle).not.toHaveBeenCalled();
      expect(logs.join('\n')).not.toContain(sentinel);
    } finally {
      connect.mockRestore();
      handle.mockRestore();
    }
  });

  it('rejects arrays of one, of zero, and of a lone notification', async () => {
    const before = await runCount();
    const one = await post({ authorization: bearer, accept }, [checkInMessage('one-element')]);
    const none = await post({ authorization: bearer, accept }, []);
    const notification = await post({ authorization: bearer, accept }, [
      { jsonrpc: '2.0', method: 'notifications/initialized' },
    ]);
    expectBatchRejected(one);
    expectBatchRejected(none);
    expectBatchRejected(notification);
    expect(notification.statusCode).not.toBe(202);
    expect(await runCount()).toBe(before);
  });

  it('answers an unauthenticated array with the missing-bearer challenge', async () => {
    const before = await runCount();
    const response = await post({ accept }, [checkInMessage('no-auth')]);
    expect(response.statusCode).toBe(401);
    expect(response.headers['www-authenticate']).toBe(missingChallenge);
    expect(response.json()).toEqual({
      error: { code: 'unauthenticated', message: 'Supa Agent Tracker uses bearer tokens; add Authorization: Bearer <token> (Settings -> MCP tokens). OAuth sign-in is not available.' },
    });
    expect(await runCount()).toBe(before);
  });

  it('counts each rejected batch as one credential request', async () => {
    const limitedBearer = await issue('batch-limit');
    for (let i = 0; i < CREDENTIAL_REQUESTS_PER_MINUTE; i++) {
      const response = await post({ authorization: limitedBearer, accept }, []);
      expect(response.statusCode, `batch ${i}`).toBe(400);
    }
    const limited = await post({ authorization: limitedBearer, accept }, []);
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['retry-after']).toBe('60');
    expect(limited.json().error).toEqual({ code: 'rate_limited', message: 'Credential request limit exceeded' });
  }, 30_000);

  it('creates no runs for an array under every body shape Fastify may not parse as JSON', async () => {
    // build-app.ts registers no content-type parser of its own. Fastify's defaults
    // are application/json (parameters included) and text/plain. The other shapes
    // never match a parser, so the handler must not be the only gate.
    const shapes: { name: string; contentType?: string }[] = [
      { name: 'no Content-Type' },
      { name: 'text/plain', contentType: 'text/plain' },
      { name: 'application/json with charset', contentType: 'application/json; charset=utf-8' },
      { name: 'application/json-rpc', contentType: 'application/json-rpc' },
    ];
    const observed: Record<string, { single: number; batch: number }> = {};
    for (const [index, shape] of shapes.entries()) {
      const headers: Record<string, string> = { authorization: bearer, accept };
      if (shape.contentType !== undefined) headers['content-type'] = shape.contentType;
      const before = await runCount();
      const single = await post(headers, JSON.stringify(checkInMessage(`single-shape-${index}`)));
      const afterSingle = await runCount();
      const batch = await post(headers, JSON.stringify(batchOf(100, `shape-${index}`)));
      const afterBatch = await runCount();
      expect(afterBatch, shape.name).toBe(afterSingle);
      observed[shape.name] = { single: single.statusCode, batch: batch.statusCode };
      if (shape.contentType === 'application/json; charset=utf-8') {
        expect(single.statusCode).toBe(200);
        expect(afterSingle).toBe(before + 1);
        expectBatchRejected(batch);
      } else {
        expect(afterSingle, shape.name).toBe(before);
        expect(batch.statusCode, shape.name).toBe(single.statusCode);
      }
    }
    expect(observed).toEqual({
      'no Content-Type': { single: 415, batch: 415 },
      'text/plain': { single: 415, batch: 415 },
      'application/json with charset': { single: 200, batch: 400 },
      'application/json-rpc': { single: 415, batch: 415 },
    });
  });

  it('still inserts one run for a single check_in object', async () => {
    const before = await runCount();
    const response = await post(
      { authorization: bearer, 'content-type': 'application/json', accept },
      JSON.stringify(checkInMessage('single-object')),
    );
    expect(response.statusCode).toBe(200);
    expect(await runCount()).toBe(before + 1);
  });
});
