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
    let released = false;
    const release = (discard: boolean) => {
      if (released) return;
      released = true;
      client.release(discard);
    };
    // A checked-out pg client also emits socket errors separately from query rejections.
    const discard = () => release(true);
    client.on('error', discard);
    // Closing the refresh connection lets pool.end() finish even during a lock wait.
    signal?.addEventListener('abort', discard, { once: true });
    let succeeded = false;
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
      succeeded = true;
    } finally {
      signal?.removeEventListener('abort', discard);
      client.removeListener('error', discard);
      release(!succeeded);
    }
  } catch {
    if (!signal?.aborted) log.warn('statistics refresh failed');
    return;
  }
  if (!signal?.aborted) {
    log.info({ durationMs: Math.round((performance.now() - startedAt) * 10) / 10 }, 'statistics refreshed');
  }
}
