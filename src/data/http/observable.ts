/** Query lifetimes are separate from the external-store subscription. Never retain a screen's read after it unmounts. */
export interface Visibility { readonly visibilityState: string; addEventListener(type: 'visibilitychange', listener: () => void): void; removeEventListener(type: 'visibilitychange', listener: () => void): void }
export function createObservable(visibility: Visibility | undefined = (globalThis as { document?: Visibility }).document) {
  const focus = (globalThis as { window?: { addEventListener(type: 'focus', listener: () => void): void; removeEventListener(type: 'focus', listener: () => void): void } }).window;
  let revision = 0; let timer: ReturnType<typeof setTimeout> | undefined; let polling = false; let refreshing = false; let refreshPending = false; let generation = 0;
  const listeners = new Set<() => void>();
  const queries = new Map<() => Promise<unknown>, { value?: string; references: number }>();
  // Event-driven reads survive ordinary data polling and writes.
  const unpolled = new Set<string>();
  const cache = new Map<string, { promise: Promise<unknown>; settled: boolean }>();
  function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const existing = cache.get(key);
    if (existing) return existing.promise as Promise<T>;
    const entry = { promise: load(), settled: false };
    cache.set(key, entry);
    return entry.promise.then(value => {
      entry.settled = true;
      return value;
    }, error => {
      if (cache.get(key) === entry) cache.delete(key);
      throw error;
    });
  }
  const visible = () => !visibility || visibility.visibilityState === 'visible';
  const notify = () => { revision++; listeners.forEach(listener => listener()); };
  const clearPolled = () => { for (const key of cache.keys()) if (!unpolled.has(key)) cache.delete(key); };
  function schedule() { if (listeners.size && visible() && timer === undefined) timer = setTimeout(() => { timer = undefined; void poll(); }, 7000); }
  async function poll(refresh = false) {
    if (!listeners.size || !visible()) return;
    if (polling) {
      // Tab return can emit visibility and focus together. Keep the first
      // refresh's in-flight cache; queue a return only behind an ordinary poll.
      if (refresh && !refreshing) refreshPending = true;
      return;
    }
    polling = true; refreshing = refresh;
    const epoch = generation;
    if (refresh) cache.clear(); else clearPolled();
    let changed = false;
    await Promise.all([...queries].map(async ([read, state]) => {
      let value: string;
      try { value = JSON.stringify(await read()); } catch (error) { value = `error:${error instanceof Error ? error.message : 'Request failed'}`; }
      if (queries.get(read) !== state || epoch !== generation) return;
      if (value !== state.value) changed = true;
      state.value = value;
    }));
    polling = false; refreshing = false;
    if (epoch === generation && listeners.size && visible() && changed) notify();
    if (refreshPending) { refreshPending = false; void poll(true); } else schedule();
  }
  function visibilityChanged() {
    clearTimeout(timer); timer = undefined;
    if (visible()) void poll(true);
  }
  return {
    clearPolled,
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (listeners.size === 1) { visibility?.addEventListener('visibilitychange', visibilityChanged); focus?.addEventListener('focus', visibilityChanged); schedule(); }
      return () => { listeners.delete(listener); if (!listeners.size) { generation++; clearTimeout(timer); timer = undefined; visibility?.removeEventListener('visibilitychange', visibilityChanged); focus?.removeEventListener('focus', visibilityChanged); cache.clear(); } };
    },
    getSnapshot: () => revision,
    observe(read: () => Promise<unknown>) {
      const existing = queries.get(read);
      const state = existing ?? { references: 0, value: undefined as string | undefined };
      state.references++; queries.set(read, state);
      if (!existing) void read().then(value => { if (queries.get(read) === state && state.value === undefined) state.value = JSON.stringify(value); }, () => {});
      return () => { if (--state.references === 0 && queries.get(read) === state) queries.delete(read); };
    },
    read<T>(key: string, load: () => Promise<T>, poll = true): Promise<T> {
      if (!poll) unpolled.add(key);
      if (!listeners.size) return load().then(value => structuredClone(value));
      return cached(key, load).then(value => structuredClone(value));
    },
    async readList<T extends { projectId: string }>(key: string, load: () => Promise<T[]>, projectId?: string): Promise<T[]> {
      // A standalone full read refreshes; project views share its snapshot. Subscribed
      // readers refresh together when the poll, tab return or a write clears this key.
      if (!listeners.size && !projectId && cache.get(key)?.settled) cache.delete(key);
      const all = await cached(key, load);
      return structuredClone(projectId ? all.filter(row => row.projectId === projectId) : all);
    },
    invalidate(key: string) { cache.delete(key); },
    changed() {
      generation++; const epoch = generation; clearPolled(); notify();
      // The same refetch is shared with React; establish the new comparison baseline after our own write.
      for (const [read, state] of queries) void read().then(value => {
        if (generation === epoch && queries.get(read) === state) state.value = JSON.stringify(value);
      }, () => {});
    },
  };
}
