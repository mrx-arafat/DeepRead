// The reader's speed practice, kept on this device for this reader: each run (how many words, how long, and how many of
// the questions after it were answered right), the reader's own speed, and the speed to try next.

import { useSyncExternalStore } from "react";
import { currentReader } from "../../library/shelfCache.ts";
import { PACE } from "./pace.ts";

export type SpeedRun = {
  /** When the run ended (ms since 1970). It also names the run: the answers given after it are put on it by this. */
  at: number;
  bookId: string;
  /** "measure" is the reader's own reading, timed and not paced. */
  mode: "measure" | "pacer" | "flash";
  words: number;
  /** How long the reading took. */
  ms: number;
  /** Words a minute, worked out from the two above. */
  wpm: number;
  /** How many of the `asked` questions after the run were answered right. Both are absent until they were answered. */
  right?: number;
  asked?: number;
};

const MAX_RUNS = 60;
/** A shorter run is too short to mean anything. */
const MIN_WORDS = 50;
/** Nobody reads every word faster than this: a "measure" run above it was not read, and is not the reader's own speed. */
export const MAX_OWN_SPEED = 900;
/** How many scored runs the next speed goes by. */
const LAST_FEW = 3;

const NONE: readonly SpeedRun[] = Object.freeze([]);
const isMode = (value: unknown): value is SpeedRun["mode"] => value === "measure" || value === "pacer" || value === "flash";
const isScore = (right: number, asked: number): boolean => Number.isSafeInteger(right) && Number.isSafeInteger(asked) && asked > 0 && right >= 0 && right <= asked;

/**
 * A run with its speed worked out, or null for anything that is not one: a run too short to mean anything, and whatever
 * else storage may hold (an older shape, a value changed by hand). A score that cannot be is left off, and the run kept.
 */
function toRun(value: unknown): SpeedRun | null {
  if (typeof value !== "object" || value === null) return null;
  const { at, bookId, mode, words, ms, right, asked } = value as { [key in keyof SpeedRun]?: unknown };
  if (typeof at !== "number" || !Number.isFinite(at) || typeof bookId !== "string" || bookId === "" || !isMode(mode)) return null;
  if (typeof words !== "number" || !(words >= MIN_WORDS) || typeof ms !== "number" || !(ms > 0)) return null;
  const wpm = Math.round((words * 60_000) / ms);
  if (!Number.isFinite(wpm) || wpm < 1) return null;
  const scored = typeof right === "number" && typeof asked === "number" && isScore(right, asked);
  return { at, bookId, mode, words, ms, wpm, ...(scored && { right, asked }) };
}

const storageKey = (): string => `deepread.speed:${currentReader() ?? ""}`;
const watchers = new Set<() => void>();
// Storage may be blocked, full or private: the runs are then kept here for as long as the page lives.
const memory = new Map<string, readonly SpeedRun[]>();
// The list last read from storage. The same stored text gives the same list, so a component can read it as it draws.
let seen: { key: string; raw: string | null; runs: readonly SpeedRun[] } | null = null;

function parse(raw: string | null): readonly SpeedRun[] {
  let value: unknown = null;
  try {
    value = JSON.parse(raw ?? "null");
  } catch {
    // Not ours, or cut short: there are no runs in it.
  }
  const runs = Array.isArray(value) ? value.flatMap((one) => toRun(one) ?? []).slice(-MAX_RUNS) : [];
  // Never changed in place: a list sorted by whoever drew it would no longer be newest last.
  return runs.length > 0 ? Object.freeze(runs) : NONE;
}

/** Every run kept for this reader, newest last. The same list until one is kept or scored. */
export function speedRuns(): readonly SpeedRun[] {
  const key = storageKey();
  const held = memory.get(key);
  if (held) return held;
  let raw: string | null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return NONE;
  }
  if (seen?.key !== key || seen.raw !== raw) seen = { key, raw, runs: parse(raw) };
  return seen.runs;
}

function write(runs: readonly SpeedRun[]): void {
  const key = storageKey();
  try {
    localStorage.setItem(key, JSON.stringify(runs));
    memory.delete(key);
  } catch {
    memory.set(key, Object.freeze(runs));
  }
  for (const watcher of watchers) watcher();
}

/**
 * Keeps a run, the oldest making room past 60. Null, and nothing kept, under 50 words: too short to mean anything.
 * A "measure" run faster than MAX_OWN_SPEED is given back and not kept: the card says it was too quick to measure.
 */
export function saveRun(run: Omit<SpeedRun, "wpm">): SpeedRun | null {
  const kept = toRun(run);
  if (!kept) return null;
  if (kept.mode === "measure" && kept.wpm > MAX_OWN_SPEED) return kept;
  // A run kept twice (the same `at`) is one run.
  write([...speedRuns().filter((one) => one.at !== kept.at), kept].slice(-MAX_RUNS));
  return kept;
}

/** Puts the answers on the run that ended at `at`: `right` of the `asked` questions. */
export function scoreRun(at: number, right: number, asked: number): void {
  const runs = speedRuns();
  if (!isScore(right, asked) || !runs.some((run) => run.at === at)) return;
  write(runs.map((run) => (run.at === at ? { ...run, right, asked } : run)));
}

/** The reader's own speed: the middle one of their last three timed readings, so that one odd reading does not move it. */
export function ownSpeed(runs: readonly SpeedRun[]): number | null {
  const speeds = runs.filter((run) => run.mode === "measure").slice(-3).map((run) => run.wpm).sort((a, b) => a - b);
  if (speeds.length === 0) return null;
  const middle = speeds.length >> 1;
  return speeds.length % 2 === 1 ? speeds[middle]! : Math.round((speeds[middle - 1]! + speeds[middle]!) / 2);
}

/** The nearest speed the reader can set. */
export const onPace = (wpm: number): number => Math.min(PACE.max, Math.max(PACE.min, Math.round(wpm / PACE.step) * PACE.step));

/**
 * The speed to try next, from the answers of the last three scored runs taken together: 80% right or more is about 10%
 * faster than the latest of them, under 60% about 10% slower, and between the two its speed. Before any run is scored it
 * is the reader's own speed plus about 15%. Null with neither.
 */
export function suggestedSpeed(runs: readonly SpeedRun[]): number | null {
  const scored = runs.filter((run) => (run.asked ?? 0) > 0);
  const latest = scored.at(-1);
  if (!latest) {
    const own = ownSpeed(runs);
    return own === null ? null : onPace((own * 115) / 100);
  }
  let right = 0;
  let asked = 0;
  for (const run of scored.slice(-LAST_FEW)) {
    right += run.right ?? 0;
    asked += run.asked ?? 0;
  }
  // In whole numbers, so that 4 of 5 is 80% and 3 of 5 is 60% exactly.
  const percent = right * 5 >= asked * 4 ? 110 : right * 5 < asked * 3 ? 90 : 100;
  return onPace((latest.wpm * percent) / 100);
}

function subscribe(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}

/** The runs, drawn again when one is kept or scored. */
export function useSpeedRuns(): readonly SpeedRun[] {
  return useSyncExternalStore(subscribe, speedRuns);
}
