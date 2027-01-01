// Whether a reader can speak instead of typing here, and in which languages: asked of the server once, when this code
// loads, and remembered on the device, so that a box knows at once whether it has a microphone button and never makes
// room for one later. Also kept here: the language spoken last, and whether the reader has been told where the voice goes.
import { useSyncExternalStore } from "react";
import type { HearLang } from "../../shared/hear.ts";
import { api } from "../api.ts";
import { isHearLang, listenIn } from "./languages.ts";
import { canRecord } from "./microphone.ts";

const KEY = "deepread.hear";
/** An answer older than this is asked for again when the page comes back into view. */
const STALE_MS = 5 * 60_000;

type Kept = { languages: HearLang[]; lang: HearLang | null; told: boolean };

export type HearOffering = {
  /** The languages the reader can speak in now. None: no microphone button. */
  languages: readonly HearLang[];
  /** The one to listen in. Null only when there is none. */
  lang: HearLang | null;
  /** The reader has been told that the voice becomes words on DeepRead's server and is not kept. */
  told: boolean;
};

function read(): Kept {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Kept> | null;
    return {
      languages: Array.isArray(kept?.languages) ? kept.languages.filter(isHearLang) : [],
      lang: isHearLang(kept?.lang) ? kept.lang : null,
      told: kept?.told === true,
    };
  } catch {
    // Storage blocked: the server is asked on every visit, and the first box may miss its button until the answer is in.
    return { languages: [], lang: null, told: false };
  }
}

let kept: Kept = typeof localStorage === "undefined" ? { languages: [], lang: null, told: false } : read();
let online = typeof navigator === "undefined" || navigator.onLine !== false;
let askedAt = 0;
const NOTHING: HearOffering = { languages: [], lang: null, told: true };
let offering: HearOffering = NOTHING;
const listeners = new Set<() => void>();

function tell(): void {
  const languages = canRecord && online ? kept.languages : [];
  offering = { languages, lang: listenIn(languages, kept.lang), told: kept.told };
  for (const listener of listeners) listener();
}

function keep(patch: Partial<Kept>): void {
  kept = { ...kept, ...patch };
  tell();
  try {
    localStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    // Private mode or full storage: it holds for this visit.
  }
}

/** Asks the server again. An ask that fails changes nothing: what was known stays until the server says otherwise. */
export function askHearOffer(): void {
  if (!canRecord) return;
  askedAt = Date.now();
  api.hearOffer().then(
    ({ languages }) => keep({ languages: Array.isArray(languages) ? languages.filter(isHearLang) : [] }),
    () => {
      askedAt = 0;
    },
  );
}

/** The reader picked the language they speak. */
export function setHearLang(lang: HearLang): void {
  if (kept.lang !== lang) keep({ lang });
}

/** The reader has seen where their voice goes. */
export function markHearTold(): void {
  if (!kept.told) keep({ told: true });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** What is offered now. It changes when the server answers, and when the device goes offline or comes back. */
export function useHearOffer(): HearOffering {
  return useSyncExternalStore(subscribe, () => offering, () => NOTHING);
}

if (typeof window !== "undefined") {
  tell();
  askHearOffer();
  const network = (): void => {
    online = navigator.onLine !== false;
    tell();
    if (online) askHearOffer();
  };
  window.addEventListener("online", network);
  window.addEventListener("offline", network);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - askedAt > STALE_MS) askHearOffer();
  });
}
