// How many uploads are taken in at once. Each one holds its PDF in memory while it arrives (up to 300 MB) and then starts
// a parser and a cover drawer of its own, so a few at once from one reader could take the whole server's memory. The
// rest wait their turn, unread (the connection holds their bytes back, not this process), for a while; then, or when too
// many are already waiting, they are told DeepRead is busy and to try again.

export type ParseGate = {
  /** Waits for a turn: resolves with the function that gives it back, or null when DeepRead is too busy to take it. */
  enter(): Promise<(() => void) | null>;
};

export type ParseGateOptions = {
  /** Uploads taken in at once. */
  slots: number;
  /** Uploads that may wait for a turn; more than that are told at once that DeepRead is busy. */
  maxWaiting: number;
  /** How long an upload waits for a turn before it is told DeepRead is busy. */
  waitMs: number;
};

/** One at a time: a long book's parse takes a minute, and memory, not speed, is what a small server runs out of. */
export const PARSE_GATE: ParseGateOptions = { slots: 1, maxWaiting: 4, waitMs: 120_000 };

export function createParseGate({ slots, maxWaiting, waitMs }: ParseGateOptions = PARSE_GATE): ParseGate {
  let busy = 0;
  const waiting: Array<() => void> = [];

  const turn = (): (() => void) => {
    let given = false;
    return () => {
      if (given) return;
      given = true;
      const next = waiting.shift();
      // Handed straight to the next upload, so one arriving meanwhile cannot take it first.
      if (next) next();
      else busy--;
    };
  };

  return {
    enter() {
      if (busy < slots) {
        busy++;
        return Promise.resolve(turn());
      }
      if (waiting.length >= maxWaiting) return Promise.resolve(null);
      return new Promise((resolve) => {
        const wake = () => {
          clearTimeout(timer);
          resolve(turn());
        };
        const timer = setTimeout(() => {
          const at = waiting.indexOf(wake);
          if (at !== -1) waiting.splice(at, 1);
          resolve(null);
        }, waitMs);
        waiting.push(wake);
      });
    },
  };
}

/** How long the cover drawer may keep a turn after the parse is done: it takes seconds, so a minute means it has hung. */
export const COVER_GRACE_MS = 60_000;

/**
 * Gives a turn back once `work` is done, or after `graceMs` if it never is: work that hangs must not hold every other
 * upload back for good (before the gate only the one request that hung was stuck).
 */
export function releaseWhenDone(work: Promise<unknown>, release: () => void, graceMs = COVER_GRACE_MS): void {
  const timer = setTimeout(release, graceMs);
  timer.unref();
  const done = (): void => {
    clearTimeout(timer);
    release();
  };
  void work.then(done, done);
}
