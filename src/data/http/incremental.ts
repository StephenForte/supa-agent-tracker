import type { LogicalAgent, Run } from '../../domain/types.js';
import { segment, SessionExpiredError, type HttpClient } from './client.js';

type ListRun = Omit<Run, 'events'>;
type Row = ListRun | LogicalAgent;
type Change = { id: string; revision?: number; lastContactAt?: string };
type Page<T> = { items: T[]; nextCursor: string | null; ownerId: string; token: string };
type Snapshot<T> = { rows: Map<string, T>; token: string };

function incrementalList<T extends Row>(client: HttpClient, path: string, checkOwner: (id: string) => void,
  merge: (rows: Map<string, T>, changed: T[]) => Map<string, T>) {
  let snapshot: Snapshot<T> | undefined;
  let previous: Promise<unknown> = Promise.resolve();
  const query = (params: URLSearchParams) => path + (path.includes('?') ? '&' : '?') + params;

  async function pages(ids?: string[]) {
    const params = new URLSearchParams({ changed_since: 'start', limit: '100' });
    if (ids) params.set('ids', ids.join(','));
    const rows: T[] = [];
    let token = '';
    const seen = new Set<string>();
    for (;;) {
      const page = await client.request<Page<T>>(query(params));
      checkOwner(page.ownerId);
      token ||= page.token; // Keep the floor from before the FIRST page read.
      rows.push(...page.items);
      if (!page.nextCursor) return { rows, token };
      if (seen.has(page.nextCursor)) throw new Error('The server returned a repeated page cursor');
      seen.add(page.nextCursor);
      params.set('cursor', page.nextCursor);
    }
  }

  async function refresh() {
    if (!snapshot) {
      const { rows, token } = await pages();
      snapshot = { rows: new Map(rows.map(row => [row.id, row])), token };
    } else {
      const delta = await client.request<{ ownerId: string; token: string; changes: Change[] }>(
        query(new URLSearchParams({ changed_since: snapshot.token })));
      checkOwner(delta.ownerId);
      const current = snapshot.rows;
      const ids = delta.changes.filter(change => {
        const cached = current.get(change.id);
        return !cached || ('revision' in cached && (cached.revision !== change.revision || cached.lastContactAt !== change.lastContactAt));
      }).map(change => change.id);
      const changed: T[] = [];
      for (let i = 0; i < ids.length; i += 50) changed.push(...(await pages(ids.slice(i, i + 50))).rows);
      snapshot = { token: delta.token, rows: changed.length ? merge(current, changed) : current };
    }
    return [...snapshot.rows.values()];
  }

  return () => {
    // A write or focus refresh queued behind a poll needs its own server read.
    const next = previous.then(refresh);
    previous = next.then(() => {}, () => {});
    return next;
  };
}

function mergeRuns(current: Map<string, ListRun>, changed: ListRun[]) {
  const rows = new Map(current);
  for (const run of changed) rows.set(run.id, run);
  for (const run of changed) {
    const parent = run.parentRunId && rows.get(run.parentRunId);
    if (parent && !parent.childRunIds.includes(run.id)) {
      rows.set(parent.id, { ...parent, childRunIds: [...parent.childRunIds, run.id].sort() });
    }
  }
  return new Map([...rows].sort(([a], [b]) => b.localeCompare(a)));
}

function mergeAgents(current: Map<string, LogicalAgent>, changed: LogicalAgent[]) {
  const rows = new Map(current);
  for (const agent of changed) rows.set(agent.id, agent);
  return new Map([...rows].sort(([, a], [, b]) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)));
}

class OwnerChanged extends Error {}

export function createListCache(client: HttpClient, invalidate: () => void) {
  let epoch = 0;
  let owner: string | null | undefined;
  const runs = new Map<string, () => Promise<ListRun[]>>();
  const agents = new Map<string, () => Promise<LogicalAgent[]>>();
  function reset() {
    epoch++;
    owner = undefined;
    runs.clear(); agents.clear(); invalidate();
  }
  function identify(id: string | null) {
    if (owner !== undefined && owner !== id) reset();
    owner = id;
  }
  async function read<T extends Row>(table: string, project: string | undefined, lists: Map<string, () => Promise<T[]>>,
    merge: (rows: Map<string, T>, changed: T[]) => Map<string, T>, retry = true): Promise<T[]> {
    const key = project ?? '';
    const generation = epoch;
    let load = lists.get(key);
    if (!load) {
      load = incrementalList(client, '/api/' + table + (project ? '?project_id=' + segment(project) : ''), id => {
        if (generation !== epoch) throw new SessionExpiredError();
        if (!id) throw new Error('List response is missing the account identifier');
        identify(id);
        if (generation !== epoch) throw new OwnerChanged();
      }, merge);
      lists.set(key, load);
    }
    try {
      const rows = await load();
      if (generation !== epoch) throw new SessionExpiredError();
      return rows;
    } catch (error) {
      if (retry && error instanceof OwnerChanged) return read(table, project, lists, merge, false);
      throw error;
    }
  }
  return { reset, identify, generation: () => epoch,
    runs: (project?: string) => read('runs', project, runs, mergeRuns),
    agents: (project?: string) => read('agents', project, agents, mergeAgents) };
}
