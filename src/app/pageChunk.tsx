import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';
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

export function lazyPage<P extends object>(load: () => Promise<{ default: ComponentType<P> }>) {
  return lazy(() => importPage(load));
}

export function PageChunk({ children }: { children: ReactNode }) {
  return <Suspense fallback={<p role="status">Loading page…</p>}>{children}</Suspense>;
}
