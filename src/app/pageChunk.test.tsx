import { createElement, type ComponentType } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { importPage, PAGE_CHUNK_RELOAD_KEY, pageChunk } from './pageChunk';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

describe('page chunk recovery', () => {
  it('reloads a rejected import once and then shows the prompt', async () => {
    const reload = vi.spyOn(pageChunk, 'reload').mockImplementation(() => {});
    const load = (): Promise<{ default: ComponentType }> => Promise.reject(new Error('missing chunk'));
    const user = userEvent.setup();

    const first = await importPage(load);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(PAGE_CHUNK_RELOAD_KEY)).toBe('1');

    const second = await importPage(load);
    expect(reload).toHaveBeenCalledTimes(1);

    render(createElement(first.default));
    expect(screen.getByRole('alert')).toHaveTextContent('This page failed to load. Reload to continue.');
    await user.click(screen.getByRole('button', { name: 'Reload' }));
    expect(reload).toHaveBeenCalledTimes(2);

    await importPage(load);
    expect(reload).toHaveBeenCalledTimes(2);
    expect(second.default).toBe(first.default);
  });

  it('does not reload when the route changed before the import failed', async () => {
    const reload = vi.spyOn(pageChunk, 'reload').mockImplementation(() => {});
    window.history.pushState({}, '', '/projects');
    try {
      let rejectLoad: (error: Error) => void = () => {};
      const pending = importPage(() => new Promise<{ default: ComponentType }>((_resolve, reject) => { rejectLoad = reject; }));
      window.history.pushState({}, '', '/agents');
      rejectLoad(new Error('missing chunk'));
      const result = await pending;
      expect(reload).not.toHaveBeenCalled();
      expect(sessionStorage.getItem(PAGE_CHUNK_RELOAD_KEY)).toBeNull();
      render(createElement(result.default));
      expect(screen.getByRole('button', { name: 'Reload' })).toBeVisible();
    } finally {
      window.history.pushState({}, '', '/');
    }
  });

  it('shows the prompt without reloading when the flag cannot be stored', async () => {
    const reload = vi.spyOn(pageChunk, 'reload').mockImplementation(() => {});
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    const result = await importPage((): Promise<{ default: ComponentType }> => Promise.reject(new Error('missing chunk')));
    expect(reload).not.toHaveBeenCalled();
    render(createElement(result.default));
    expect(screen.getByRole('button', { name: 'Reload' })).toBeVisible();
  });

  it('clears the reload flag after a chunk loads', async () => {
    sessionStorage.setItem(PAGE_CHUNK_RELOAD_KEY, '1');
    const result = await importPage(async () => ({ default: () => <h1>Ready</h1> }));
    expect(sessionStorage.getItem(PAGE_CHUNK_RELOAD_KEY)).toBeNull();
    render(createElement(result.default));
    expect(screen.getByRole('heading', { name: 'Ready' })).toBeVisible();
  });
});
