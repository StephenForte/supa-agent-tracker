import Fastify from 'fastify';
import { expect, it, vi } from 'vitest';

import { ListSnapshotTiming } from './list-snapshot-timing.js';
import { createLoggerOptions } from './logging.js';

it('adds mapping intervals and rounds transaction timings after summing them', async () => {
  const logs: string[] = [];
  const app = Fastify({ logger: createLoggerOptions({ write: (line) => logs.push(line) }) });
  const clock = vi.spyOn(performance, 'now');
  app.get('/', (_request, reply) => {
    const timing = new ListSnapshotTiming('agents', 0);
    timing.tokenMs = 1.04;
    timing.listTransactionMs = 2.04;
    clock.mockReturnValue(4.04);
    timing.statement('agentsMs', 3);
    timing.mapped(4);
    clock.mockReturnValue(5.04);
    timing.mapped(5);
    return timing.send(reply, app.log, { items: [] });
  });

  try {
    const response = await app.inject('/');
    expect(response.statusCode).toBe(200);
    const snapshots = logs.map((line) => JSON.parse(line)).filter((log) => log.msg === 'list snapshot');
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toMatchObject({ agentsMs: 1, tokenMs: 1, dbMs: 3.1, mapMs: 0.1, totalMs: 5 });
  } finally {
    clock.mockRestore();
    await app.close();
  }
});
