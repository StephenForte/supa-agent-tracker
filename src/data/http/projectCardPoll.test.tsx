import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DataProvider } from '../hooks';
import { NextStepsPreview } from '../../features/next-steps/NextStepsPreview';
import { PrivateNotePreview } from '../../features/private-notes/PrivateNotePreview';
import { createHttpSources } from './createHttpSources';

afterEach(() => { cleanup(); vi.useRealTimers(); });

it.each([
  { name: 'retains data when the shared re-read succeeds', failures: 1 },
  { name: 'shows an error on every preview and supports individual Retry when the re-read fails', failures: 2 },
])('$name after a failed poll', async ({ failures }) => {
  vi.useFakeTimers();
  const ids = ['a', 'b', 'c'];
  const stepUrl = '/api/next-steps?project_ids=a,b,c';
  const noteUrl = '/api/private-notes?project_ids=a,b,c';
  const pendingFailures = new Map<string, number>();
  const reads: string[] = [];
  function note(projectId: string) {
    return { projectId, text: 'Note ' + projectId, revision: 1, updatedAt: null };
  }
  const steps = { steps: [], waitingNote: null };
  const sources = createHttpSources({ fetch: async input => {
    const url = String(input);
    if (/^\/api\/(agents|runs)\?/.test(url)) return Response.json({ ownerId: 'owner', token: '1', items: [], changes: [], nextCursor: null });
    reads.push(url);
    const remaining = pendingFailures.get(url) ?? 0;
    if (remaining) {
      pendingFailures.set(url, remaining - 1);
      return Response.json({}, { status: 503 });
    }
    if (url === stepUrl) return Response.json({ items: ids.map(projectId => ({ ...steps, projectId })) });
    if (url === noteUrl) return Response.json({ items: ids.map(note) });
    if (url === '/api/projects/a/next-steps') return Response.json(steps);
    if (url === '/api/projects/a/private-note') return Response.json(note('a'));
    throw new Error('Unexpected URL ' + url);
  } });
  render(<DataProvider sources={sources}>{ids.map(id => <article key={id} aria-label={id}>
    <NextStepsPreview projectId={id} /><PrivateNotePreview projectId={id} />
  </article>)}</DataProvider>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(reads.sort()).toEqual([stepUrl, noteUrl]);
  expect(screen.getAllByText('No open steps')).toHaveLength(3);
  for (const id of ids) expect(screen.getByText('Note ' + id)).toBeVisible();

  reads.length = 0;
  pendingFailures.set(stepUrl, failures);
  pendingFailures.set(noteUrl, failures);
  await act(async () => { await vi.advanceTimersByTimeAsync(7000); });
  expect(reads.sort()).toEqual([stepUrl, stepUrl, noteUrl, noteUrl]);
  if (failures === 1) {
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
    expect(screen.getAllByText('No open steps')).toHaveLength(3);
    for (const id of ids) expect(screen.getByText('Note ' + id)).toBeVisible();
    return;
  }
  expect(screen.getAllByRole('alert')).toHaveLength(6);
  const card = within(screen.getByRole('article', { name: 'a' }));
  reads.length = 0;
  for (const button of card.getAllByRole('button', { name: 'Try again' })) {
    await act(async () => { fireEvent.click(button); });
  }
  expect(reads.sort()).toEqual(['/api/projects/a/next-steps', '/api/projects/a/private-note']);
  expect(card.getByText('No open steps')).toBeVisible();
  expect(card.getByText('Note a')).toBeVisible();
  expect(screen.getAllByRole('alert')).toHaveLength(4);
});
