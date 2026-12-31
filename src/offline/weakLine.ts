// A line can be so weak that nothing fails and nothing comes: on a train, or while DeepRead starts again after an update.
// What is kept on this device is then shown after a few seconds. The request goes on, and its answer is still used.
import { isStoredCopy } from "./bookStore.ts";

/** How long an answer is waited for when what was asked for is kept here (public/sw.js waits as long for a picture). */
const PATIENCE_MS = 6000;
/** The same once a request has run out of it, until one is answered in time: opening a book is four requests in a row. */
const LESS_PATIENCE_MS = 1000;
let slow = false;

const late = new WeakMap<object, Promise<object>>();

/** What DeepRead says after all, when `copy` was shown for want of an answer; rejects when it never does. */
export const lateAnswer = <T extends object>(copy: T): Promise<T> | undefined => late.get(copy) as Promise<T> | undefined;

/**
 * `answer`, or `copy` when that is not here in time. With nothing kept there is nothing to show, and it waits as ever.
 * `working`: DeepRead may be busy making this answer, so its time says nothing about the line.
 */
export async function orKept<T extends object>(answer: Promise<T>, copy: () => Promise<T | null | undefined>, working = false): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let over = false;
  const inTime = setTimeout(() => (over = true), PATIENCE_MS);
  const kept = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      void copy().then((found) => {
        if (!found || timer === undefined) return;
        if (!working) slow = true;
        const after = answer.then((value) => {
          if (isStoredCopy(value)) throw new Error("DeepRead was not reached.");
          return value;
        });
        // Nobody need ask for it.
        after.catch(() => {});
        late.set(found, after);
        resolve(found);
      });
    }, slow ? LESS_PATIENCE_MS : PATIENCE_MS);
  });
  const settled = answer.finally(() => {
    clearTimeout(timer);
    clearTimeout(inTime);
    timer = undefined;
    if (!over && !working) slow = false;
  });
  return Promise.race([settled, kept]);
}
