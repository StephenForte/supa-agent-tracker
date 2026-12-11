import { createElement, useCallback, useSyncExternalStore, type ComponentType } from 'react';
import { Button } from '../components/ui/Button';

/** Survives one document reload so a missing chunk cannot reload forever. */
export const PAGE_CHUNK_RELOAD_KEY = 'supa-agent-tracker:page-chunk-reload';

export const pageChunk = {
  reload(): void {
    window.location.reload();
  },
};

function clearReloadFlag(): void {
  try { sessionStorage.removeItem(PAGE_CHUNK_RELOAD_KEY); } catch { /* storage unavailable */ }
}

/** True only the first time a failure can be recorded. */
function recordFirstReload(): boolean {
  try {
    if (sessionStorage.getItem(PAGE_CHUNK_RELOAD_KEY) === '1') return false;
    sessionStorage.setItem(PAGE_CHUNK_RELOAD_KEY, '1');
    return sessionStorage.getItem(PAGE_CHUNK_RELOAD_KEY) === '1';
  } catch {
    return false;
  }
}

function ChunkReloadPrompt() {
  return <div role="alert" className="error-state"><p>This page failed to load. Reload to continue.</p><Button onClick={() => pageChunk.reload()}>Reload</Button></div>;
}

function currentLocation(): string {
  return `${window.location.pathname}${window.location.search}`;
}

/** One automatic reload after a failed page import, then a visible prompt. */
export async function importPage<P extends object>(load: () => Promise<{ default: ComponentType<P> }>): Promise<{ default: ComponentType<P> }> {
  const here = currentLocation();
  try {
    const module = await load();
    clearReloadFlag();
    return module;
  } catch {
    // A late failure must not reload a route the user has already left.
    if (currentLocation() === here && recordFirstReload()) {
      try { pageChunk.reload(); } catch { /* the prompt stays on screen */ }
    }
    return { default: ChunkReloadPrompt as unknown as ComponentType<P> };
  }
}

export type PageSpec<P extends object = object> = { key: string; load: () => Promise<{ default: ComponentType<P> }> };

type PageModule<P extends object> = { default: ComponentType<P> };
type PageEntry<P extends object> = { module: PageModule<P> | null; promise: Promise<PageModule<P>> };

const entries = new Map<string, PageEntry<object>>();

/** Starts the import immediately. A second call for the same key reuses the in-flight promise. */
export function beginPageImport<P extends object>(spec: PageSpec<P>): PageEntry<P> {
  const existing = entries.get(spec.key) as PageEntry<P> | undefined;
  if (existing) return existing;
  const entry: PageEntry<P> = { module: null, promise: undefined as unknown as Promise<PageModule<P>> };
  entry.promise = importPage(spec.load).then(module => {
    entry.module = module;
    return module;
  });
  entries.set(spec.key, entry as PageEntry<object>);
  return entry;
}

/**
 * Renders the page as soon as its import resolves. A Suspense fallback would
 * commit first, and react-dom then holds the resolved page for up to 300ms.
 */
export function PageFrame<P extends object>({ spec, pageProps }: { spec: PageSpec<P>; pageProps?: P }) {
  const entry = beginPageImport(spec);
  const subscribe = useCallback((notify: () => void) => {
    if (entry.module) return () => {};
    let live = true;
    void entry.promise.then(() => { if (live) notify(); });
    return () => { live = false; };
  }, [entry]);
  const loaded = useSyncExternalStore(subscribe, () => entry.module);
  if (!loaded) return <p role="status">Loading page…</p>;
  return createElement(loaded.default, pageProps);
}
