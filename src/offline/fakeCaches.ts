const pathOf = (request: string | { url: string }): string => (typeof request === "string" ? request : new URL(request.url).pathname);

/** Cache Storage as far as bookStore.ts and public/sw.js use it. */
export function fakeCaches() {
  const all = new Map<string, Map<string, Response>>();
  const storage = {
    open: async (name: string) => {
      const entries = all.get(name) ?? new Map<string, Response>();
      all.set(name, entries);
      return {
        match: async (request: string | { url: string }) => entries.get(pathOf(request))?.clone(),
        put: async (request: string | { url: string }, response: Response) => void entries.set(pathOf(request), response),
        keys: async () => [...entries.keys()].map((path) => ({ url: `http://deepread${path}`, path })),
        delete: async (request: string | { path: string }) => entries.delete(typeof request === "string" ? request : request.path),
      };
    },
    match: async (path: string, { cacheName }: { cacheName: string }) => all.get(cacheName)?.get(path)?.clone(),
    keys: async () => [...all.keys()],
    delete: async (name: string) => all.delete(name),
  };
  return { all, storage: storage as unknown as CacheStorage };
}
