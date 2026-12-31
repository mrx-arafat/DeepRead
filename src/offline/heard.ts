// Whether DeepRead answers, as the requests of this page find out. The browser only knows if there is a network.
let last = -Infinity;
const waiting = new Set<() => void>();

/** DeepRead has answered something. */
export function heard(): void {
  last = performance.now();
  const told = [...waiting];
  waiting.clear();
  for (const tell of told) tell();
}

/** Nothing has come from DeepRead since `moment` (performance.now()): not one slow request, but all of them. */
export const silentSince = (moment: number): boolean => last < moment;

/** Runs `tell` the next time DeepRead answers anything. Returns what ends the wait. */
export function onceHeard(tell: () => void): () => void {
  waiting.add(tell);
  return () => void waiting.delete(tell);
}
