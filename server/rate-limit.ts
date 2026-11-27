// A plain sliding-window limit: at most `limit` uses by one key in any `windowMs`, for each window given. Kept in memory
// only: a restart forgets it, which costs nothing worse than one more window's worth.

export type RateLimit = {
  /** Counts a use by `key` and says whether it is allowed. A refused use is not counted. */
  take(key: string, now: number): boolean;
};

export type RateWindow = { limit: number; windowMs: number };

export function createRateLimit(windows: RateWindow[]): RateLimit {
  const longest = Math.max(...windows.map((window) => window.windowMs));
  // Each key's uses inside the longest window, the oldest first.
  const uses = new Map<string, number[]>();
  return {
    take(key, now) {
      const kept = (uses.get(key) ?? []).filter((at) => at > now - longest);
      const allowed = windows.every(({ limit, windowMs }) => kept.filter((at) => at > now - windowMs).length < limit);
      if (allowed) kept.push(now);
      uses.set(key, kept);
      // Keys whose uses have all passed out of the window go, so the map holds only those using it lately.
      for (const [other, times] of uses) if ((times.at(-1) ?? 0) <= now - longest) uses.delete(other);
      return allowed;
    },
  };
}
