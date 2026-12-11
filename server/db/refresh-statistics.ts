import type pg from 'pg';

interface StatisticsLogger {
  info(fields: { durationMs: number }, message: string): void;
  warn(message: string): void;
}

export async function refreshStatistics(
  pool: pg.Pool,
  log: StatisticsLogger,
  signal?: AbortSignal,
): Promise<void> {
  const startedAt = performance.now();
  try {
    const client = await pool.connect();
    let discarded = false;
    const cancel = () => {
      // Discard the connection so pool.end() can finish even if ANALYZE is waiting on a lock.
      discarded = true;
      client.release(true);
    };
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      if (signal?.aborted) return;
      const { rows } = await client.query<{ name: string }>(`
        SELECT pg_catalog.format('%I.%I', n.nspname, c.relname) AS name
        FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'm', 'f')
      `);
      if (signal?.aborted) return;
      if (rows.length > 0) {
        await client.query(`ANALYZE ${rows.map(({ name }) => name).join(', ')}`);
      }
    } finally {
      signal?.removeEventListener('abort', cancel);
      if (!discarded) client.release();
    }
  } catch {
    if (!signal?.aborted) log.warn('statistics refresh failed');
    return;
  }
  if (!signal?.aborted) {
    log.info({ durationMs: Math.round((performance.now() - startedAt) * 10) / 10 }, 'statistics refreshed');
  }
}
