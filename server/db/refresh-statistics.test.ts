import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { migrationsDir } from '../paths.js';
import { createScratchDatabase, type ScratchDatabase } from '../test/database.js';
import { runMigrations } from './migrate.js';
import { createPool } from './pool.js';
import { refreshStatistics } from './refresh-statistics.js';

describe('startup statistics refresh', () => {
  let scratch: ScratchDatabase;
  let pool: pg.Pool;

  beforeAll(async () => {
    scratch = await createScratchDatabase();
    pool = createPool(scratch.connectionString);
    await runMigrations(pool, migrationsDir);
  });

  afterAll(async () => {
    await pool?.end();
    await scratch?.drop();
  });

  it('analyzes migrated and newly added public tables and logs one duration', async () => {
    const log = { info: vi.fn(), warn: vi.fn() };
    await pool.query(`
      INSERT INTO public.users (id, email) VALUES ('owner', 'owner@example.test');
      INSERT INTO public.projects (owner_id, name, type)
        VALUES ('owner', 'First', 'coding'), ('owner', 'Second', 'automation');
      CREATE TABLE public."Future table" (id int);
      INSERT INTO public."Future table" VALUES (1), (2), (3);
      CREATE SCHEMA outside_public;
      CREATE TABLE outside_public."Future table" (id int);
      INSERT INTO outside_public."Future table" VALUES (1);
    `);

    const readEstimates = async () => {
      const { rows } = await pool.query<{ schema: string; name: string; estimate: number }>(`
        SELECT relnamespace::regnamespace::text AS schema, relname AS name, reltuples AS estimate
        FROM pg_catalog.pg_class
        WHERE oid IN ('public.users'::regclass, 'public.projects'::regclass,
                      'public."Future table"'::regclass, 'outside_public."Future table"'::regclass)
      `);
      return Object.fromEntries(rows.map(({ schema, name, estimate }) => [`${schema}.${name}`, estimate]));
    };

    expect(await readEstimates()).toEqual({
      'public.users': -1,
      'public.projects': -1,
      'public.Future table': -1,
      'outside_public.Future table': -1,
    });
    await refreshStatistics(pool, log);
    expect(await readEstimates()).toEqual({
      'public.users': 1,
      'public.projects': 2,
      'public.Future table': 3,
      'outside_public.Future table': -1,
    });
    expect(log.info.mock.calls).toEqual([[{ durationMs: expect.any(Number) }, 'statistics refreshed']]);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('resolves and logs only one warning if it cannot query', async () => {
    const endedPool = createPool(scratch.connectionString);
    await endedPool.end();
    const log = { info: vi.fn(), warn: vi.fn() };

    await expect(refreshStatistics(endedPool, log)).resolves.toBeUndefined();
    expect(log.warn.mock.calls).toEqual([['statistics refresh failed']]);
    expect(log.info).not.toHaveBeenCalled();
  });

  it.each([
    { event: 'shutdown', shutdown: true, warnings: [] },
    { event: 'connection loss', shutdown: false, warnings: [['statistics refresh failed']] },
  ])('releases its connection on $event while analyze waits on a table lock', async ({ shutdown, warnings }) => {
    const lockingClient = await pool.connect();
    const refreshPool = createPool(scratch.connectionString);
    const poolError = vi.fn();
    refreshPool.on('error', poolError);
    const controller = new AbortController();
    const log = { info: vi.fn(), warn: vi.fn() };
    let refresh: Promise<void> | undefined;
    try {
      await lockingClient.query('BEGIN');
      await lockingClient.query('LOCK TABLE public.projects IN SHARE MODE');
      refresh = refreshStatistics(refreshPool, log, controller.signal);
      let backendPid: number | undefined;
      await expect.poll(async () => {
        const { rows } = await lockingClient.query<{ pid: number }>(`
          SELECT pid FROM pg_catalog.pg_locks
          WHERE database = (SELECT oid FROM pg_catalog.pg_database WHERE datname = current_database())
            AND relation = 'public.projects'::regclass AND mode = 'ShareUpdateExclusiveLock' AND NOT granted
        `);
        backendPid = rows[0]?.pid;
        return backendPid;
      }, { timeout: 3000 }).toBeTypeOf('number');

      if (shutdown) {
        controller.abort();
      } else {
        const { rows } = await lockingClient.query<{ terminated: boolean }>(
          'SELECT pg_terminate_backend($1) AS terminated', [backendPid],
        );
        expect(rows[0]?.terminated).toBe(true);
      }
      await refresh;
      expect(refreshPool.totalCount).toBe(0);
      expect(log.info).not.toHaveBeenCalled();
      expect(log.warn.mock.calls).toEqual(warnings);
    } finally {
      controller.abort();
      try {
        await lockingClient.query('ROLLBACK');
      } finally {
        lockingClient.release();
        await refresh;
        await refreshPool.end();
      }
    }
    expect(poolError).not.toHaveBeenCalled();
  });
});
