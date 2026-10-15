import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Reuse simultaneous reads and a small set of recent clips within each instance.
export function audioLoader(root: string) {
  const cache = new Map<string, Promise<Uint8Array>>();
  return (path: string) => {
    let pending = cache.get(path);
    if (!pending) {
      pending = readFile(join(root, path.replace(/^\//, "")));
      cache.set(path, pending);
      if (cache.size > 8) cache.delete(cache.keys().next().value!);
      pending.catch(() => { if (cache.get(path) === pending) cache.delete(path); });
    }
    return pending;
  };
}
