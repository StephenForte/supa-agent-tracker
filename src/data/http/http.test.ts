import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHttpSources } from './createHttpSources';
import { SessionExpiredError } from './client';
import { createObservable, type Visibility } from './observable';
import type { ProjectInput } from '../../domain/types';
const input: ProjectInput = { name: 'Project', description: '', type: 'automation', lifecycle: 'active', tags: [], repositoryName: null, repositoryUrl: null, prdUrl: null, reportingPolicy: { staleThresholdMinutes: 15, heartbeatExpected: true, instructions: '' } };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
describe('HTTP contract adapters', () => {
  it('maps success, validation, not-found, conflict, rate-limit and server failures', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(); const { tracker } = createHttpSources({ fetch });
    fetch.mockResolvedValueOnce(json({ id: 'p', revision: 1 }));
    expect(await tracker.createProject(input)).toEqual({ status: 'saved', value: { id: 'p', revision: 1 } });
    for (const [status, expected] of [[400, { status: 'invalid', message: 'Invalid name' }], [404, { status: 'not_found' }], [409, { status: 'conflict', current: { id: 'p', revision: 2 } }]] as const) {
      fetch.mockResolvedValueOnce(json({ error: { message: 'Invalid name', details: { current: { id: 'p', revision: 2 } } } }, status));
      expect(await tracker.updateProject('p', {}, 1)).toEqual(expected);
    }
    for (const status of [429, 500, 503]) {
      fetch.mockResolvedValueOnce(json({ error: { message: 'unsafe database details' } }, status));
      await expect(tracker.createProject(input)).rejects.toThrow(status === 429 ? 'Too many requests' : 'The server could not complete');
    }
    fetch.mockResolvedValueOnce(json({ error: {} }, 404)); expect(await tracker.getProject('missing')).toBeNull();
  });
  it('signals session expiry on a read and a write without swallowing 401', async () => {
    const onUnauthorized = vi.fn(); const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => json({ error: {} }, 401));
    const { tracker, privateNotes } = createHttpSources({ fetch, onUnauthorized });
    await expect(tracker.listProjects()).rejects.toBeInstanceOf(SessionExpiredError);
    await expect(privateNotes.save('p', 'private', 0)).rejects.toBeInstanceOf(SessionExpiredError);
    expect(onUnauthorized).toHaveBeenCalledTimes(2);
  });
  it('ignores a pre-login 401 for session expiry but still signals a current-session 401', async () => {
    let release: ((response: Response) => void) | undefined;
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async path => {
      if (path === '/api/account') return new Promise<Response>(resolve => { release = resolve; });
      return String(path).startsWith('/api/auth/') ? json({ success: true }) : json({ error: {} }, 401);
    });
    const onUnauthorized = vi.fn(); const { tracker } = createHttpSources({ fetch, onUnauthorized });
    const stale = tracker.getAccount();
    // Attach the rejection assertion before releasing the delayed response.
    const rejected = expect(stale).rejects.toBeInstanceOf(SessionExpiredError);
    await tracker.auth!.submit('sign-in/email', { email: 'user@example.test', password: 'test-password' });
    release!(json({ error: {} }, 401)); await rejected; expect(onUnauthorized).not.toHaveBeenCalled();
    await expect(tracker.listProjects()).rejects.toBeInstanceOf(SessionExpiredError); expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });
  it('follows every cursor for all lists, includes archived projects, and never loads run details for a list', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async path => {
      const url = String(path); return json({ ownerId: 'u', token: '1', items: [{ id: url.includes('cursor=') ? 'second' : 'first', ...(url.startsWith('/api/agents') ? { projectId: 'p' } : {}) }], nextCursor: url.includes('cursor=') ? null : 'opaque/next' });
    });
    const { tracker } = createHttpSources({ fetch });
    expect((await tracker.listProjects()).map(x => x.id)).toEqual(['first', 'second']);
    expect((await tracker.listAgents('p')).map(x => x.id)).toEqual(['first', 'second']);
    expect(await tracker.listRuns()).toEqual([{ id: 'first', events: [] }, { id: 'second', events: [] }]);
    expect(fetch).toHaveBeenCalledTimes(6);
    expect(String(fetch.mock.calls[0]![0]).replace('&limit=100', '')).toBe('/api/projects?include_archived=true');
    expect(String(fetch.mock.calls[1]![0]).replace('&limit=100', '')).toBe('/api/projects?include_archived=true&cursor=opaque%2Fnext');
    for (const [path] of fetch.mock.calls) {
      expect(new URL(String(path), 'https://tracker.example').searchParams.getAll('limit')).toEqual(['100']);
    }
    expect(fetch.mock.calls.map(call => call[0]).filter(url => String(url).startsWith('/api/runs/'))).toEqual([]);
  });
  it('reads 250 runs in three requests using the page limit on every request', async () => {
    const runIds = Array.from({ length: 250 }, (_, index) => String(index));
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async path => {
      const url = new URL(String(path), 'https://tracker.example');
      const limit = Number(url.searchParams.get('limit') ?? 50);
      const start = Number(url.searchParams.get('cursor') ?? 0);
      const end = start + limit;
      return json({
        ownerId: 'u', token: '1',
        items: runIds.slice(start, end).map(id => ({ id })),
        nextCursor: end < runIds.length ? String(end) : null,
      });
    });
    const { tracker } = createHttpSources({ fetch });

    expect((await tracker.listRuns()).map(run => run.id)).toEqual(runIds);
    expect(fetch.mock.calls.map(([path]) => path)).toEqual([
      '/api/runs?changed_since=start&limit=100',
      '/api/runs?changed_since=start&limit=100&cursor=100',
      '/api/runs?changed_since=start&limit=100&cursor=200',
    ]);
  });
  it('reuses the serialized request_id on a transport retry and creates a fresh id for the next action', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValueOnce(new TypeError('connection lost')).mockImplementation(async () => json({ id: 'p' }));
    const { tracker } = createHttpSources({ fetch });
    await tracker.createProject(input); await tracker.createProject(input);
    const bodies = fetch.mock.calls.map(call => String(call[1]?.body));
    expect(bodies[0]).toBe(bodies[1]); expect(JSON.parse(bodies[1]!).request_id).not.toBe(JSON.parse(bodies[2]!).request_id);
    for (const [path, init] of fetch.mock.calls) { expect(String(path)).toMatch(/^\/api\//); expect(init?.credentials).toBe('same-origin'); }
  });
  it('indexes step/project routes and reads current revisions for close, rotate and revoke', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (path, init) => {
      if (init?.method === 'POST') return json(String(path).endsWith('/rotate') ? { token: { id: 'new' }, plaintext: 'secret' } : String(path).endsWith('/revoke') ? { token: { id: 't' } } : { id: 'saved' });
      if (String(path).endsWith('/next-steps')) return json({ steps: [{ id: 'step', projectId: 'p' }], waitingNote: null });
      if (path === '/api/tokens') return json([{ id: 't', revision: 9 }]);
      return json({ id: 'run', revision: 7 });
    });
    const { tracker } = createHttpSources({ fetch });
    expect(await tracker.setNextStepDone('unknown', true, 1)).toEqual({ status: 'not_found' }); expect(fetch).not.toHaveBeenCalled();
    await tracker.listNextSteps('p'); await tracker.setNextStepDone('step', true, 3);
    await tracker.closeRun('run', 'cancelled', 'Abandoned'); await tracker.rotateToken('t'); await tracker.revokeToken('t');
    const writes = fetch.mock.calls.filter(call => call[1]?.method === 'POST');
    expect(writes.map(call => [call[0], JSON.parse(String(call[1]?.body)).expected_revision])).toEqual([
      ['/api/projects/p/next-steps/step/completion', 3], ['/api/runs/run/close', 7], ['/api/tokens/t/rotate', 9], ['/api/tokens/t/revoke', 9],
    ]);
    expect(await tracker.simulateAgentStepUpdate('s', '', 'r', 1)).toMatchObject({ status: 'invalid' });
    await expect(tracker.resetDemo()).rejects.toThrow('unavailable');
  });
  it('posts dismiss with a fresh revision, invalidates attention reads and skips missing runs', async () => {
    let dismissed = false;
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (path, init) => {
      if (String(path).endsWith('/missing')) return json({ error: {} }, 404);
      if (init?.method === 'POST') { dismissed = true; return json({ id: 'run', revision: 8, workStatus: 'failed' }); }
      if (String(path).startsWith('/api/runs?changed_since=start')) return json({ ownerId: 'u', token: '1', items: [{ id: 'run', revision: dismissed ? 8 : 7, workStatus: dismissed ? 'failed' : 'blocked' }], nextCursor: null });
      if (path === '/api/runs?changed_since=1') return json({ ownerId: 'u', token: '2', changes: [{ id: 'run', revision: 8 }] });
      return json({ id: 'run', revision: 7 });
    });
    const { tracker } = createHttpSources({ fetch });
    const stop = tracker.subscribe(() => {});
    expect((await tracker.listRuns())[0]!.workStatus).toBe('blocked');
    expect(await tracker.dismissRun('missing')).toEqual({ status: 'not_found' });
    expect(fetch.mock.calls.some(call => call[1]?.method === 'POST')).toBe(false);
    expect(await tracker.dismissRun('run')).toMatchObject({ status: 'saved', value: { workStatus: 'failed' } });
    const post = fetch.mock.calls.find(call => call[1]?.method === 'POST')!;
    expect(post[0]).toBe('/api/runs/run/dismiss');
    expect(JSON.parse(String(post[1]?.body))).toEqual({ expected_revision: 7, request_id: expect.any(String) });
    expect((await tracker.listRuns())[0]!.workStatus).toBe('failed');
    stop();
  });
  it('posts mark-done with the run revision and skips a missing run', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (path, init) => {
      if (String(path).endsWith('/missing')) return json({ error: { message: 'Not found' } }, 404);
      if (init?.method === 'POST') return json({ id: 'run', revision: 8, workStatus: 'completed' });
      return json({ id: 'run', revision: 7 });
    });
    const { tracker } = createHttpSources({ fetch });
    expect(await tracker.markRunDone('missing')).toEqual({ status: 'not_found' });
    expect(fetch.mock.calls.some(call => call[1]?.method === 'POST')).toBe(false);
    expect(await tracker.markRunDone('run')).toMatchObject({ status: 'saved', value: { workStatus: 'completed' } });
    const post = fetch.mock.calls.find(call => call[1]?.method === 'POST')!;
    expect(post[0]).toBe('/api/runs/run/mark-done');
    const body = JSON.parse(String(post[1]?.body)) as { expected_revision: number; request_id: string };
    expect(body.expected_revision).toBe(7);
    expect(body.request_id).toEqual(expect.any(String));
  });
  it('invalidates cached next steps on conflict so conflict reconciliation reads the current revision', async () => {
    let revision = 1;
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (_path, init) => {
      if (init?.method === 'POST') { revision = 2; return json({ error: { details: { current: { id: 's', revision } } } }, 409); }
      return json({ steps: [{ id: 's', projectId: 'p', revision }], waitingNote: null });
    });
    const { tracker } = createHttpSources({ fetch }); const stop = tracker.subscribe(() => {});
    expect((await tracker.listNextSteps('p')).steps[0]!.revision).toBe(1);
    expect(await tracker.setNextStepDone('s', true, 1)).toMatchObject({ status: 'conflict', current: { revision: 2 } });
    expect((await tracker.listNextSteps('p')).steps[0]!.revision).toBe(2); stop();
  });
  it('returns token conflicts with the current metadata for rotate and revoke', async () => {
    const current = { id: 't', revision: 3, label: 'Concurrent token' };
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (_path, init) => init?.method === 'POST' ? json({ error: { details: { current } } }, 409) : json([{ id: 't', revision: 2 }]));
    const { tracker } = createHttpSources({ fetch });
    expect(await tracker.rotateToken('t')).toEqual({ status: 'conflict', current });
    expect(await tracker.revokeToken('t')).toEqual({ status: 'conflict', current });
  });
  it('returns detached current values for direct reads without a mounted query', async () => {
    let name = 'First'; const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => json({ items: [{ id: 'p', name, tags: [] }], nextCursor: null }));
    const { tracker } = createHttpSources({ fetch });
    const first = await tracker.listProjects(); first[0]!.tags.push('caller-edit'); name = 'Second';
    expect(await tracker.listProjects()).toEqual([{ id: 'p', name: 'Second', tags: [] }]); expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('keeps private-note reads, writes and conflicts in their separate endpoint', async () => {
    const note = { projectId: 'p', text: 'private', revision: 2, updatedAt: null };
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(json(note)).mockResolvedValueOnce(json({ error: { details: { current: note } } }, 409));
    const { privateNotes } = createHttpSources({ fetch });
    expect(await privateNotes.get('p')).toEqual(note); expect(await privateNotes.save('p', 'draft', 1)).toEqual({ status: 'conflict', current: note });
    expect(fetch.mock.calls.every(call => call[0] === '/api/projects/p/private-note')).toBe(true);
  });
});
describe('query-aware visible polling', () => {
  function visibility() {
    let state = 'visible'; const listeners = new Set<() => void>();
    return { get visibilityState() { return state; }, addEventListener(_type: string, fn: () => void) { listeners.add(fn); }, removeEventListener(_type: string, fn: () => void) { listeners.delete(fn); }, set(next: string) { state = next; listeners.forEach(fn => fn()); }, listeners } satisfies Visibility & { set(next: string): void; listeners: Set<() => void> };
  }
  it('invalidates only changed data, shares each paged read, pauses hidden, refreshes on return and releases every timer', async () => {
    vi.useFakeTimers(); const document = visibility(); let version = 1;
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => json({ items: [{ id: 'p', revision: version }], nextCursor: null }));
    const { tracker } = createHttpSources({ fetch, visibility: document }); const listener = vi.fn();
    const stop = tracker.subscribe(listener); const read = () => tracker.listProjects(); const unwatch = tracker.observe!(read); const unwatch2 = tracker.observe!(() => tracker.listProjects());
    await read(); await vi.advanceTimersByTimeAsync(7000); expect(fetch).toHaveBeenCalledTimes(2); expect(listener).not.toHaveBeenCalled();
    version++; await vi.advanceTimersByTimeAsync(7000); expect(listener).toHaveBeenCalledTimes(1); expect(tracker.getSnapshot()).toBe(1);
    await read(); expect(fetch).toHaveBeenCalledTimes(3); // Re-render consumes the polled value, no second request.
    document.set('hidden'); await vi.advanceTimersByTimeAsync(21000); expect(fetch).toHaveBeenCalledTimes(3);
    document.set('visible'); await vi.advanceTimersByTimeAsync(0); expect(fetch).toHaveBeenCalledTimes(4);
    unwatch(); unwatch2(); await vi.advanceTimersByTimeAsync(7000); expect(fetch).toHaveBeenCalledTimes(4);
    stop(); expect(vi.getTimerCount()).toBe(0); expect(document.listeners.size).toBe(0);
  });
  it('retains a shared callback until its last query registration unmounts', async () => {
    vi.useFakeTimers(); const document = visibility(); const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => json({ items: [], nextCursor: null }));
    const { tracker } = createHttpSources({ fetch, visibility: document }); const stop = tracker.subscribe(() => {}); const read = () => tracker.listProjects();
    const first = tracker.observe!(read); const second = tracker.observe!(read); await read(); first();
    await vi.advanceTimersByTimeAsync(7000); expect(fetch).toHaveBeenCalledTimes(2);
    second(); stop(); expect(vi.getTimerCount()).toBe(0);
  });
  it('never overlaps a slow poll, and immediately invalidates after its own mutation', async () => {
    vi.useFakeTimers(); const visible = visibility(); const observable = createObservable(visible); let release: (() => void) | undefined;
    const read = vi.fn(async () => { await new Promise<void>(resolve => { release = resolve; }); return 1; });
    const stop = observable.subscribe(() => {}); const unwatch = observable.observe(read); release!(); await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(7000); expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(21000); expect(read).toHaveBeenCalledTimes(2);
    release!(); await vi.advanceTimersByTimeAsync(0); unwatch(); stop(); expect(vi.getTimerCount()).toBe(0);
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => json({ id: 'p' })); const { tracker } = createHttpSources({ fetch });
    const listener = vi.fn(); const off = tracker.subscribe(listener); await tracker.createProject(input); expect(listener).toHaveBeenCalledTimes(1); off();
  });
});

it('sends Completed through closeRun with the current revision and returns finished/completed', async () => {
  const closed = { id: 'run-completed', revision: 8, executionState: 'finished', workStatus: 'completed' };
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(json({ id: closed.id, revision: 7, executionState: 'running' })).mockResolvedValueOnce(json(closed));
  const sources = createHttpSources({ fetch });
  expect(await sources.tracker.closeRun(closed.id, 'completed', 'Verified success')).toEqual({ status: 'saved', value: closed });
  expect(fetch.mock.calls[1]![0]).toBe('/api/runs/run-completed/close');
  expect(fetch.mock.calls[1]![1]?.method).toBe('POST');
  expect(JSON.parse(String(fetch.mock.calls[1]![1]?.body))).toEqual({ outcome: 'completed', reason: 'Verified success', expected_revision: 7, request_id: expect.any(String) });
});
