import { afterEach, expect, it, vi } from 'vitest';
import { createHttpSources } from './createHttpSources';
import { HttpError } from './client';

afterEach(() => { vi.useRealTimers(); });

function fixture() {
  let fail = false;
  let revision = 1;
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input), 'http://test');
    if (init?.method !== 'GET') revision++;
    const item = (id: string) => url.pathname.includes('private-note')
      ? { projectId: id, text: id, revision, updatedAt: null }
      : { steps: [{ id: 'step-' + id, revision }], waitingNote: null };
    const ids = url.searchParams.get('project_ids');
    if (ids && fail) return Response.json({}, { status: 503 });
    return Response.json(ids ? { items: ids.split(',').filter(id => id !== 'missing').map(id => ({ projectId: id, ...item(id) })) }
      : item(url.pathname.split('/')[3]!));
  });
  return { ...createHttpSources({ fetch }), fetch, fail: () => { fail = true; } };
}

it.each([2, 100, 101])('batches %i mounted cards on load and every poll', async count => {
  vi.useFakeTimers();
  const { tracker, privateNotes, fetch } = fixture();
  const ids = Array.from({ length: count }, (_, i) => String(i));
  const cleanup = [tracker.subscribe(() => {}), privateNotes.subscribe(() => {})];
  const expected: string[] = [];
  for (const [resource, read, source] of [
    ['next-steps', tracker.listNextSteps, tracker], ['private-notes', privateNotes.get, privateNotes],
  ] as const) {
    for (const id of ids) cleanup.push(source.observe!(() => read(id)));
    for (let i = 0; i < count; i += 100) expected.push(`/api/${resource}?project_ids=${ids.slice(i, i + 100).join(',')}`);
  }
  try {
    for (const ms of [0, 7000, 7000]) {
      await vi.advanceTimersByTimeAsync(ms);
      expect(fetch.mock.calls.map(([url]) => String(url)).sort()).toEqual([...expected].sort());
      fetch.mockClear();
    }
  } finally { cleanup.forEach(stop => stop()); }
});

it('fans out errors, retries individual cards and rejects missing items as 404', async () => {
  const { tracker, privateNotes, fail, fetch } = fixture();
  for (const read of [tracker.listNextSteps, privateNotes.get]) {
    const [found, missing] = await Promise.allSettled([read('a'), read('missing')]);
    expect(found.status).toBe('fulfilled');
    expect(missing).toMatchObject({ status: 'rejected', reason: { status: 404 } });
  }
  fail();
  for (const [read, detail] of [[tracker.listNextSteps, 'next-steps'], [privateNotes.get, 'private-note']] as const) {
    const errors = await Promise.all([read('a'), read('b')].map(p => p.catch((error: unknown) => error)));
    expect(errors[0]).toBeInstanceOf(HttpError);
    expect(errors[0]).toMatchObject({ status: 503 });
    expect(errors[1]).toBe(errors[0]);
    fetch.mockClear();
    await read('a');
    expect(fetch.mock.calls.map(([path]) => path)).toEqual([`/api/projects/a/${detail}`]);
  }
});

it('refreshes the project after completing a batched step or saving a batched note', async () => {
  const { tracker, privateNotes } = fixture();
  const stops = [tracker.subscribe(() => {}), privateNotes.subscribe(() => {})];
  try {
    const [bundle] = await Promise.all(['a', 'b'].map(tracker.listNextSteps));
    const [note] = await Promise.all(['a', 'b'].map(privateNotes.get));
    expect((await tracker.setNextStepDone(bundle!.steps[0]!.id, true, 1)).status).toBe('saved');
    expect((await tracker.listNextSteps('a')).steps[0]!.revision).toBe(2);
    expect((await privateNotes.save('a', 'updated', note!.revision)).status).toBe('saved');
    expect((await privateNotes.get('a')).revision).toBe(3);
  } finally { stops.forEach(stop => stop()); }
});
