import { and, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import type { ListSnapshotTiming } from '../app/list-snapshot-timing.js';
import { pageItems, PaginationError, parseCollectionPageQuery, type Page } from '../app/pagination.js';
import { agents, projects, pullRequestRefs, runs, toolUsageAggregates, userAvatars, users } from '../db/schema.js';
import { AccessError, requireUser, withActor, withProject, type Database, type Transaction, type UserAccess } from './access.js';

type AgentRow = typeof agents.$inferSelect;
type RunRow = typeof runs.$inferSelect;
type PrRow = typeof pullRequestRefs.$inferSelect;
type ToolRow = typeof toolUsageAggregates.$inferSelect;

export interface RunListRecord {
  run: RunRow;
  prReferences: PrRow[];
  tools: ToolRow[] | null;
  childRunIds: string[];
}

export async function readAccount(db: Database, access: UserAccess) {
  requireUser(access);
  return withActor(db, access, async (tx) => {
    const [user] = await tx.select({
      id: users.id,
      displayName: users.displayName,
      email: users.email,
      emailVerified: users.emailVerified,
      publicHandle: users.publicHandle,
      alertBlocked: users.alertBlocked,
      alertStale: users.alertStale,
      alertReview: users.alertReview,
      publicName: users.publicName,
      publicBio: users.publicBio,
      publicGithub: users.publicGithub,
      publicX: users.publicX,
      publicLinkedin: users.publicLinkedin,
      profileTimezone: users.profileTimezone,
      avatarUpdatedAt: userAvatars.updatedAt,
    }).from(users).leftJoin(userAvatars, eq(userAvatars.userId, users.id)).where(eq(users.id, access.userId));
    if (!user) throw new AccessError('not_found');
    return user;
  });
}

/** Resolves a run to its project for this user. The owner predicate is the authorization boundary. */
export async function findOwnedRun(db: Database, access: UserAccess, runId: string): Promise<{ projectId: string }> {
  requireUser(access);
  return withActor(db, access, async (tx) => {
    const [row] = await tx.select({ projectId: runs.projectId }).from(runs)
      .innerJoin(projects, eq(projects.id, runs.projectId))
      .where(and(eq(runs.id, runId), eq(projects.ownerId, access.userId)));
    if (!row) throw new AccessError('not_found');
    return row;
  });
}

type ListQuery = { projectId?: string; cursor?: unknown; limit?: unknown; ids?: string[] };

type Collection = 'agents' | 'runs';

/** Capture the oldest transaction still capable of publishing new versions. Unlike a
 * wall-clock lookback this overlap also covers writers waiting indefinitely on a lock. */
export async function pollCollection(db: Database, access: UserAccess, collection: Collection, projectId: string | undefined, since: string) {
  requireUser(access);
  const read = async (tx: Transaction) => {
    const [snapshot] = await tx.select({
      low: sql<string>`pg_snapshot_xmin(pg_current_snapshot())::text`,
      high: sql<string>`pg_snapshot_xmax(pg_current_snapshot())::text`,
    }).from(users).where(eq(users.id, access.userId));
    const { low: token, high } = snapshot!;
    if (since === 'start') return { token, ownerId: access.userId };
    const floor = BigInt(since);
    const span = BigInt(high) - floor;
    if (span < 0n) throw new PaginationError('changed_since is invalid');
    // Tuple xmin is a 32-bit transaction ID. Compare on the ring, including
    // subtransaction IDs. A tab older than a full wrap reconciles all versions.
    const table = collection === 'runs' ? runs : agents;
    const xid = sql`${table}.xmin::text::bigint`;
    const wrap = 1n << 32n;
    const inWindow = span >= wrap ? undefined : sql`mod(${xid} - ${String(floor % wrap)}::bigint + 4294967296, 4294967296) < ${String(span)}::bigint`;
    const owned = and(eq(projects.ownerId, access.userId), projectId ? eq(table.projectId, projectId) : undefined, inWindow);
    // Only version metadata crosses the overlap twice. Hydration fetches the
    // IDs missing or different in this tab, so an idle poll sends no records.
    const changes = collection === 'runs'
      ? await tx.select({ id: runs.id, revision: runs.revision, lastContactAt: runs.lastContactAt }).from(runs)
        .innerJoin(projects, eq(projects.id, runs.projectId)).where(owned)
      : await tx.select({ id: agents.id }).from(agents).innerJoin(projects, eq(projects.id, agents.projectId)).where(owned);
    return { token, ownerId: access.userId, changes };
  };
  return projectId ? withProject(db, access, projectId, read) : withActor(db, access, read);
}

export async function listUserAgents(
  db: Database,
  access: UserAccess,
  query: ListQuery & { changedSince?: string } = {},
  timing?: ListSnapshotTiming,
): Promise<Page<AgentRow>> {
  requireUser(access);
  const { cursor, limit } = parseCollectionPageQuery(query);
  const read = (tx: Transaction) => listAgents(tx, access, query.projectId, cursor, limit, query.ids, timing);
  const started = timing ? performance.now() : 0;
  const page = query.projectId ? withProject(db, access, query.projectId, read) : withActor(db, access, read);
  if (!timing) return page;
  const result = await page;
  timing.listTransactionMs = performance.now() - started;
  return result;
}

async function listAgents(
  tx: Transaction, access: UserAccess, projectId: string | undefined, cursor: string | null, limit: number,
  ids: string[] | undefined, timing: ListSnapshotTiming | undefined,
): Promise<Page<AgentRow>> {
  const afterId = cursor ? decodeIdCursor(cursor) : null;
  let boundary: ReturnType<typeof sql> | undefined;
  if (afterId) {
    const query = tx.select({ name: agents.name }).from(agents)
      .innerJoin(projects, eq(projects.id, agents.projectId))
      .where(and(eq(agents.id, afterId), eq(projects.ownerId, access.userId), projectId ? eq(agents.projectId, projectId) : undefined));
    const started = timing ? performance.now() : 0;
    const [anchor] = await query;
    timing?.statement('agentAnchorMs', started);
    if (!anchor) throw new PaginationError('cursor is invalid');
    boundary = sql`(${agents.name}, ${agents.id}) > (${anchor.name}, ${afterId})`;
  }
  const query = tx.select({ agent: agents }).from(agents)
    .innerJoin(projects, eq(projects.id, agents.projectId))
    .where(and(eq(projects.ownerId, access.userId), projectId ? eq(agents.projectId, projectId) : undefined, ids ? inArray(agents.id, ids) : undefined, boundary))
    .orderBy(agents.name, agents.id)
    .limit(limit + 1);
  const started = timing ? performance.now() : 0;
  const rows = await query;
  if (timing) {
    timing.statement('agentsMs', started);
    timing.rows = rows.length;
  }
  const mapStarted = timing ? performance.now() : 0;
  const page = pageItems(rows, limit, (row) => encodeIdCursor(row.agent.id));
  const result = { items: page.items.map((row) => row.agent), nextCursor: page.nextCursor };
  timing?.mapped(mapStarted);
  return result;
}

export async function listUserRuns(
  db: Database,
  access: UserAccess,
  query: ListQuery & { changedSince?: string } = {},
  timing?: ListSnapshotTiming,
): Promise<Page<RunListRecord>> {
  requireUser(access);
  const { cursor, limit } = parseCollectionPageQuery(query);
  if (cursor && !/^[A-Za-z0-9-]{1,128}$/.test(cursor)) throw new PaginationError('cursor is invalid');
  const read = (tx: Transaction) => listRuns(tx, access, query.projectId, cursor, limit, query.ids, timing);
  const started = timing ? performance.now() : 0;
  const page = query.projectId ? withProject(db, access, query.projectId, read) : withActor(db, access, read);
  if (!timing) return page;
  const result = await page;
  timing.listTransactionMs = performance.now() - started;
  return result;
}

async function listRuns(
  tx: Transaction, access: UserAccess, projectId: string | undefined, cursor: string | null, limit: number,
  ids: string[] | undefined, timing: ListSnapshotTiming | undefined,
): Promise<Page<RunListRecord>> {
  const query = tx.select({ run: runs }).from(runs)
    .innerJoin(projects, eq(projects.id, runs.projectId))
    .where(and(
      eq(projects.ownerId, access.userId),
      projectId ? eq(runs.projectId, projectId) : undefined,
      ids ? inArray(runs.id, ids) : undefined,
      cursor ? lt(runs.id, cursor) : undefined,
    ))
    .orderBy(desc(runs.id))
    .limit(limit + 1);
  const started = timing ? performance.now() : 0;
  const rows = await query;
  if (timing) {
    timing.statement('runsMs', started);
    timing.rows = rows.length;
  }
  const pageStarted = timing ? performance.now() : 0;
  const page = pageItems(rows.map((row) => row.run), limit, (run) => run.id);
  const idsOnPage = page.items.map((run) => run.id);
  timing?.mapped(pageStarted);
  const attached = await attachments(tx, access, idsOnPage, timing);
  const mapStarted = timing ? performance.now() : 0;
  const result = {
    items: page.items.map((run) => ({
      run,
      prReferences: attached.prs.get(run.id) ?? [],
      tools: attached.tools.get(run.id) ?? null,
      childRunIds: attached.children.get(run.id) ?? [],
    })),
    nextCursor: page.nextCursor,
  };
  timing?.mapped(mapStarted);
  return result;
}

async function attachments(tx: Transaction, access: UserAccess, runIds: readonly string[], timing?: ListSnapshotTiming) {
  const prs = new Map<string, PrRow[]>();
  const tools = new Map<string, ToolRow[]>();
  const children = new Map<string, string[]>();
  if (runIds.length === 0) return { prs, tools, children };
  const ids = [...runIds];
  const owned = and(eq(projects.ownerId, access.userId), inArray(runs.id, ids));
  const prQuery = tx.select({ pr: pullRequestRefs }).from(pullRequestRefs)
    .innerJoin(runs, eq(runs.id, pullRequestRefs.runId))
    .innerJoin(projects, eq(projects.id, runs.projectId))
    .where(owned)
    .orderBy(desc(pullRequestRefs.primary), pullRequestRefs.repositoryName, pullRequestRefs.number);
  const prStarted = timing ? performance.now() : 0;
  const prRows = await prQuery;
  if (timing) {
    timing.statement('prMs', prStarted);
    timing.prRows = prRows.length;
  }
  const prMapStarted = timing ? performance.now() : 0;
  for (const row of prRows) {
    const list = prs.get(row.pr.runId) ?? [];
    list.push(row.pr);
    prs.set(row.pr.runId, list);
  }
  timing?.mapped(prMapStarted);
  const toolQuery = tx.select({ tool: toolUsageAggregates }).from(toolUsageAggregates)
    .innerJoin(runs, eq(runs.id, toolUsageAggregates.runId))
    .innerJoin(projects, eq(projects.id, runs.projectId))
    .where(owned)
    .orderBy(toolUsageAggregates.name, toolUsageAggregates.source);
  const toolStarted = timing ? performance.now() : 0;
  const toolRows = await toolQuery;
  if (timing) {
    timing.statement('toolMs', toolStarted);
    timing.toolRows = toolRows.length;
  }
  const toolMapStarted = timing ? performance.now() : 0;
  for (const row of toolRows) {
    const list = tools.get(row.tool.runId) ?? [];
    list.push(row.tool);
    tools.set(row.tool.runId, list);
  }
  timing?.mapped(toolMapStarted);
  const childQuery = tx.select({ id: runs.id, parentRunId: runs.parentRunId }).from(runs)
    .innerJoin(projects, eq(projects.id, runs.projectId))
    .where(and(eq(projects.ownerId, access.userId), inArray(runs.parentRunId, ids)))
    .orderBy(runs.id);
  const childStarted = timing ? performance.now() : 0;
  const childRows = await childQuery;
  if (timing) {
    timing.statement('childMs', childStarted);
    timing.childRows = childRows.length;
  }
  const childMapStarted = timing ? performance.now() : 0;
  for (const row of childRows) {
    if (!row.parentRunId) continue;
    const list = children.get(row.parentRunId) ?? [];
    list.push(row.id);
    children.set(row.parentRunId, list);
  }
  timing?.mapped(childMapStarted);
  return { prs, tools, children };
}

function encodeIdCursor(id: string): string {
  return Buffer.from(JSON.stringify({ id })).toString('base64url');
}

function decodeIdCursor(raw: string): string {
  try {
    const value = JSON.parse(Buffer.from(raw, 'base64url').toString()) as { id?: unknown };
    if (typeof value.id !== 'string' || value.id.length < 1 || value.id.length > 128) throw new Error('bad cursor');
    return value.id;
  } catch {
    throw new PaginationError('cursor is invalid');
  }
}
