import { createElement, startTransition, useState, type ComponentType } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { beginPageImport, PageFrame, pageChunk, type PageSpec } from './pageChunk';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

function spec<P extends object>(key: string, load: PageSpec<P>['load'], pageProps?: P): { spec: PageSpec<P>; pageProps?: P } {
  return { spec: { key, load }, pageProps };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function SlowSibling() {
  // Give the scheduler time to yield after PageFrame has rendered.
  const started = performance.now();
  while (performance.now() - started < 4) {
    // Simulate expensive sibling rendering.
  }
  return null;
}

describe('page frame', () => {
  it('commits a chunk that is already loaded without ever showing the status line', async () => {
    const ready = spec('frame-ready', async () => ({ default: () => <h1>Ready</h1> }));
    await beginPageImport(ready.spec).promise;
    const seen: string[] = [];
    const observer = new MutationObserver(() => {
      if (document.body.textContent?.includes('Loading page…')) seen.push('status');
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    render(createElement(PageFrame, ready));
    expect(screen.getByRole('heading', { name: 'Ready' })).toBeVisible();
    expect(screen.queryByText('Loading page…')).not.toBeInTheDocument();
    await new Promise(resolve => setTimeout(resolve, 20));
    observer.disconnect();
    expect(seen).toEqual([]);
  });

  it('shows the status line while the chunk never resolves', async () => {
    const reload = vi.spyOn(pageChunk, 'reload').mockImplementation(() => {});
    render(createElement(PageFrame, spec('frame-pending', () => new Promise<{ default: ComponentType }>(() => {}))));
    expect(screen.getByText('Loading page…')).toHaveAttribute('role', 'status');
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(screen.getByText('Loading page…')).toBeVisible();
    expect(reload).not.toHaveBeenCalled();
  });

  it('shows the page when the chunk resolves between render and commit', async () => {
    const chunk = deferred<{ default: ComponentType }>();
    const pending = spec('frame-transition', () => chunk.promise);
    const entry = beginPageImport(pending.spec);
    const rendered = deferred<void>();
    const heading = 'Loaded during transition';

    function RenderMarker() {
      rendered.resolve();
      return null;
    }

    function App() {
      const [navigated, setNavigated] = useState(false);
      if (!navigated) {
        return <button onClick={() => startTransition(() => setNavigated(true))}>Open page</button>;
      }
      return <>
        <PageFrame {...pending} />
        <RenderMarker />
        {Array.from({ length: 60 }, (_, index) => <SlowSibling key={index} />)}
      </>;
    }

    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    // act flushes transition work without yielding.
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false);
    try {
      flushSync(() => root.render(<App />));
      screen.getByRole('button', { name: 'Open page' }).click();
      await rendered.promise;
      expect(entry.module).toBeNull();
      expect(container).toHaveTextContent('Open page');

      chunk.resolve({ default: () => <h1>{heading}</h1> });
      await entry.promise;
      expect(container).toHaveTextContent('Open page');
      expect(await screen.findByRole('heading', { name: heading }, { timeout: 1500 })).toBeVisible();
    } finally {
      root.unmount();
      container.remove();
      vi.unstubAllGlobals();
    }
  });

  it('reloads a rejected chunk once and then shows the prompt', async () => {
    const reload = vi.spyOn(pageChunk, 'reload').mockImplementation(() => {});
    const rejected = spec('frame-rejected', (): Promise<{ default: ComponentType }> => Promise.reject(new Error('missing chunk')));
    render(createElement(PageFrame, rejected));
    expect(await screen.findByRole('alert')).toHaveTextContent('This page failed to load. Reload to continue.');
    expect(screen.queryByText('Loading page…')).not.toBeInTheDocument();
    expect(reload).toHaveBeenCalledTimes(1);

    cleanup();
    render(createElement(PageFrame, rejected));
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
