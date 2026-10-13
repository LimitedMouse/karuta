import type { RoomDocument, RoomStore } from "./service";

// For the local test server only. Production always uses CloudBase transactions.
export function memoryStore(): RoomStore {
  const docs = new Map<string, RoomDocument>();
  const queues = new Map<string, Promise<unknown>>();
  return {
    async transaction(code, fn) {
      const previous = queues.get(code) ?? Promise.resolve();
      const next = previous.catch(() => {}).then(async () => {
        const operation = await fn(structuredClone(docs.get(code)));
        if (operation.doc) docs.set(code, structuredClone(operation.doc));
        return operation.result;
      });
      queues.set(code, next);
      try { return await next; }
      finally { if (queues.get(code) === next) queues.delete(code); }
    },
    async get(code) { return structuredClone(docs.get(code)); },
  };
}
