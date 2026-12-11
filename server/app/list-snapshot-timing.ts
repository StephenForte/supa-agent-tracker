import type { FastifyBaseLogger, FastifyReply } from 'fastify';

type Statement = 'runsMs' | 'agentsMs' | 'agentAnchorMs' | 'prMs' | 'toolMs' | 'childMs';

function rounded(ms: number): number {
  return Math.round(ms * 10) / 10;
}

export class ListSnapshotTiming {
  rows = 0;
  prRows = 0;
  toolRows = 0;
  childRows = 0;
  tokenMs = 0;
  listTransactionMs = 0;
  private mapMs = 0;
  private readonly statements: Partial<Record<Statement, number>> = {};

  constructor(private readonly collection: 'runs' | 'agents', private readonly started: number) {}

  statement(field: Statement, started: number): void {
    this.statements[field] = rounded(performance.now() - started);
  }

  mapped(started: number): void {
    this.mapMs += performance.now() - started;
  }

  send(reply: FastifyReply, logger: FastifyBaseLogger, body: object): FastifyReply {
    // Fastify uses JSON.stringify for these schema-free replies. Setting a
    // reply serializer requires setting the matching content type explicitly.
    return reply.type('application/json; charset=utf-8').serializer((value: unknown) => {
      const jsonStarted = performance.now();
      const json = JSON.stringify(value);
      const jsonMs = performance.now() - jsonStarted;
      const bytes = Buffer.byteLength(json);
      logger.info({
        collection: this.collection,
        rows: this.rows,
        ...(this.collection === 'runs' ? { prRows: this.prRows, toolRows: this.toolRows, childRows: this.childRows } : {}),
        ...this.statements,
        tokenMs: rounded(this.tokenMs),
        dbMs: rounded(this.tokenMs + this.listTransactionMs),
        mapMs: rounded(this.mapMs),
        jsonMs: rounded(jsonMs),
        bytes,
        totalMs: rounded(performance.now() - this.started),
      }, 'list snapshot');
      return json;
    }).send(body);
  }
}
