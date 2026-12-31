/** A reason a source gives for not handing something over, already in words for the reader. */
export class SourceSays extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceSays";
  }
}

/** A library that wants a sign-in and did not take the one it was given, or was given none. */
export class SignInRefused extends Error {
  /** The setting that holds its sign-in. */
  readonly setting: string;
  constructor(message: string, setting: string) {
    super(message);
    this.name = "SignInRefused";
    this.setting = setting;
  }
}

/**
 * Remembers what a slow source answered. A kept answer is given at once, however old; one older than `freshMs` is asked
 * for again behind it, so the next reader gets the new one. Two readers asking the same thing share one request, and a
 * failure is never kept.
 */
export function keep<T>(max: number, freshMs: number): (key: string, ask: () => Promise<T>) => Promise<T> {
  const kept = new Map<string, { at: number; answer: T }>();
  const asking = new Map<string, Promise<T>>();
  return async (key, ask) => {
    const again = (): Promise<T> => {
      const already = asking.get(key);
      if (already) return already;
      const asked = ask()
        .then((answer) => {
          kept.delete(key);
          if (kept.size >= max) kept.delete(kept.keys().next().value as string);
          kept.set(key, { at: Date.now(), answer });
          return answer;
        })
        .finally(() => asking.delete(key));
      asking.set(key, asked);
      return asked;
    };
    const had = kept.get(key);
    if (!had) return await again();
    if (Date.now() - had.at > freshMs) again().catch((error: unknown) => console.warn(`could not refresh ${key}:`, error));
    return had.answer;
  };
}
