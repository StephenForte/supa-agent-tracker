import { HttpError, segment, type HttpClient } from './client.js';

/** Group only pending reads. The observable owns result caching and invalidation. */
export function projectReader<T>(client: HttpClient, batchPath: string, singlePath: string) {
  type Pending = { id: string; resolve(value: T): void; reject(error: unknown): void };
  let pending: Pending[] = [];

  async function load(ids: string[], readers: Pending[], single: boolean) {
    try {
      if (single) {
        const item = await client.request<T>(`/api/projects/${segment(ids[0]!)}/${singlePath}`);
        for (const reader of readers) reader.resolve(item);
        return;
      }
      const { items } = await client.request<{ items: (T & { projectId: string })[] }>(
        `${batchPath}?project_ids=${ids.map(segment).join(',')}`);
      const byId = new Map(items.map(item => [item.projectId, item]));
      for (const reader of readers) {
        const item = byId.get(reader.id);
        if (item) reader.resolve(item);
        else reader.reject(new HttpError(404, 'Not found'));
      }
    } catch (error) {
      for (const reader of readers) reader.reject(error);
    }
  }

  function flush() {
    const groups = new Map<string, Pending[]>();
    for (const reader of pending) {
      const group = groups.get(reader.id);
      if (group) group.push(reader);
      else groups.set(reader.id, [reader]);
    }
    pending = [];
    const ids = [...groups.keys()];
    for (let start = 0; start < ids.length; start += 100) {
      const chunk = ids.slice(start, start + 100);
      void load(chunk, chunk.flatMap(id => groups.get(id)!), ids.length === 1);
    }
  }
  return (id: string) => new Promise<T>((resolve, reject) => {
    if (!pending.length) queueMicrotask(flush);
    pending.push({ id, resolve, reject });
  });
}
