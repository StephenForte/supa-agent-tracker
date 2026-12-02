import { afterEach, expect, it, vi } from 'vitest';
import { createHttpSources } from './createHttpSources.js';

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const page = (ownerId: string, items: unknown[], nextCursor: string | null = null) => json({ ownerId, items, token: '1', nextCursor });
const idle = (ownerId: string) => json({ ownerId, token: '1', changes: [] });

afterEach(() => vi.useRealTimers());

it('makes two idle list requests per cycle, including focus and refresh after a write', async () => {
  vi.useFakeTimers();
  const paths: string[] = [];
  let records = 0;
  const { tracker } = createHttpSources({ fetch: async input => {
    const url = new URL(String(input), 'http://test');
    paths.push(url.search);
    if (url.pathname === '/api/projects') return json({ id: 'project' });
    if (url.searchParams.get('changed_since') === '1') return idle('a');
    if (url.searchParams.get('changed_since') !== 'start') throw Error('Unexpected list URL');
    if (url.pathname === '/api/agents') { records++; return page('a', [{ id: 'agent' }]); }
    const offset = Number(url.searchParams.get('cursor'));
    const items = Array.from({ length: 100 }, (_, i) => ({ id: String(offset + i), revision: 1 }));
    records += items.length;
    return page('a', items, offset < 900 ? String(offset + 100) : null);
  } });
  const stop = tracker.subscribe(() => {});
  const read = () => Promise.all([tracker.listRuns(), tracker.listAgents()]);
  const unwatch = tracker.observe!(read);
  try {
    expect((await read())[0]).toHaveLength(1000);
    expect(paths).toHaveLength(11);
    expect(records).toBe(1001);
    for (let cycle = 0; cycle < 3; cycle++) {
      paths.length = 0;
      await vi.advanceTimersByTimeAsync(7000);
      expect(paths).toEqual(['?changed_since=1', '?changed_since=1']);
      expect(records).toBe(1001);
    }
    paths.length = 0;
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(paths).toEqual(['?changed_since=1', '?changed_since=1']);
    paths.length = 0;
    await tracker.createProject({} as never);
    await read();
    expect(paths).toEqual(['', '?changed_since=1', '?changed_since=1']);
    expect(records).toBe(1001);
  } finally { unwatch(); stop(); }
});

it('discards both lists and rejects an outstanding page after sign-out, sign-in or expiry', async () => {
  let owner = 'a';
  let release: ((value: Response) => void) | undefined;
  let delay = false;
  const paths: string[] = [];
  const { tracker } = createHttpSources({ fetch: async input => {
    const url = new URL(String(input), 'http://test');
    paths.push(url.pathname + url.search);
    if (url.pathname === '/api/auth/sign-out') { owner = ''; return json({}); }
    if (url.pathname === '/api/auth/sign-in/email') { owner = 'b'; return json({}); }
    if (url.pathname === '/api/auth/get-session') return json(owner ? { user: { id: owner } } : null);
    if (url.pathname === '/api/account') return json({}, 401);
    if (!owner) return json({}, 401);
    if (delay && url.pathname === '/api/runs') return new Promise<Response>(resolve => { release = resolve; });
    if (url.searchParams.get('changed_since') === '1') return idle(owner);
    return page(owner, [{ id: owner + url.pathname, revision: 1 }]);
  } });
  expect((await tracker.listRuns())[0]?.id).toBe('a/api/runs');
  expect((await tracker.listAgents())[0]?.id).toBe('a/api/agents');
  delay = true;
  const old = expect(tracker.listRuns()).rejects.toThrow('session has expired');
  await vi.waitFor(() => expect(release).toBeDefined());
  await tracker.auth!.submit('sign-out');
  await expect(tracker.listAgents()).rejects.toThrow('session has expired');
  await tracker.auth!.submit('sign-in/email');
  delay = false;
  const lists = async () => (await Promise.all([tracker.listRuns(), tracker.listAgents()])).flat().map(row => row.id);
  expect(await lists()).toEqual(['b/api/runs', 'b/api/agents']);
  release!(idle('a'));
  await old;
  expect(await lists()).toEqual(['b/api/runs', 'b/api/agents']);
  owner = 'c';
  await expect(tracker.getAccount()).rejects.toThrow('session has expired');
  paths.length = 0;
  expect(await lists()).toEqual(['c/api/runs', 'c/api/agents']);
  expect(paths.filter(path => path.includes('changed_since=start'))).toHaveLength(2);
});
