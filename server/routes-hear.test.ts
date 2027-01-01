// Functional test of speaking instead of typing over HTTP: the real routes, with the hearing box replaced by a fake.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HearLang } from "../shared/hear.ts";
import type { ApiError } from "../shared/types.ts";
import type { Ai } from "./ai.ts";
import type { AppEnv } from "./app-env.ts";
import { createApp } from "./app.ts";
import { HearBusy, HearUnavailable } from "./hear.ts";
import type { Hear } from "./hear.ts";
import { createLibrary } from "./library.ts";
import { createProfiles } from "./profiles.ts";
import { hearRoutes, HEAR_LIMITS } from "./routes-hear.ts";
import { sessionKey } from "./session-token.ts";
import { loadSessionSecret } from "./sessions.ts";
import { createLocalStore } from "./storage.ts";

/** A second of sound. */
const second = (): Uint8Array<ArrayBuffer> => new Uint8Array(32_000);

describe("speaking instead of typing", () => {
  let dataDir: string;
  /** What the hearing box is asked, and the signal that says when to stop waiting for it. */
  let asked: Array<{ lang: HearLang; bytes: number; signal: AbortSignal }>;
  let languages: HearLang[];
  /** What the box does with a phrase: its words unless the test says otherwise. */
  let answer: (signal: AbortSignal) => Promise<string>;
  const box: Hear = {
    languages: () => languages,
    phrase: (lang, sound, signal) => (asked.push({ lang, bytes: sound.length, signal }), answer(signal)),
    close: () => {},
  };
  /** A box that never answers, until whoever waits for it stops. */
  const silent = (signal: AbortSignal): Promise<string> => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason as Error)));
  const shared = { parsePdf: async () => ({ title: "", author: "", pageCount: 0, warnings: [], chapters: [] }), renderCover: async () => null, llm: {} as Ai, quickTranslate: async (text: string) => text };
  const appWith = (hear: Hear | undefined): Hono<AppEnv> => createApp({ ...shared, library: createLibrary(dataDir), hear });
  const say = (on: Hono<AppEnv>, lang: string, body: Uint8Array<ArrayBuffer> = second(), more: { cookie?: string; signal?: AbortSignal } = {}) =>
    on.request(`/api/hear?lang=${lang}`, { method: "POST", headers: { "content-type": "application/octet-stream", ...(more.cookie && { cookie: more.cookie }) }, body, signal: more.signal });
  const errorOf = async (response: Response | Promise<Response>): Promise<[number, string]> => {
    const settled = await response;
    return [settled.status, ((await settled.json()) as ApiError).error];
  };

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "deepread-hear-test-"));
    asked = [];
    languages = ["en", "bn"];
    answer = async () => "Why does he go to the woods?";
  });
  afterEach(() => rm(dataDir, { recursive: true, force: true, maxRetries: 5 }));

  it("should say which languages this server understands, afresh each time, and none without a hearing box", async () => {
    const app = appWith(box);
    const offer = await app.request("/api/hear");
    expect(await offer.json()).toEqual({ languages: ["en", "bn"] });
    expect(offer.headers.get("cache-control")).toBe("no-store");
    // The box went: the very next answer says so.
    languages = [];
    expect(await (await app.request("/api/hear")).json()).toEqual({ languages: [] });

    const without = appWith(undefined);
    expect(await (await without.request("/api/hear")).json()).toEqual({ languages: [] });
    expect(await errorOf(say(without, "en"))).toEqual([404, "hear_off"]);
  });

  it("should turn one phrase in an offered language into words, and refuse anything else before the box is asked", async () => {
    const app = appWith(box);
    const heard = await say(app, "bn");
    expect(heard.status).toBe(200);
    expect(await heard.json()).toEqual({ text: "Why does he go to the woods?" });
    // The longest phrase, 15 s, is still one.
    expect((await say(app, "en", new Uint8Array(480_000))).status).toBe(200);
    expect(asked.map(({ lang, bytes }) => ({ lang, bytes }))).toEqual([{ lang: "bn", bytes: 32_000 }, { lang: "en", bytes: 480_000 }]);

    asked = [];
    expect(await errorOf(say(app, "en", new Uint8Array(480_002)))).toEqual([413, "hear_too_long"]);
    // Shorter than a word, and half a sample.
    expect(await errorOf(say(app, "en", new Uint8Array(9_598)))).toEqual([400, "invalid_request"]);
    expect(await errorOf(say(app, "en", new Uint8Array(32_001)))).toEqual([400, "invalid_request"]);
    // A language of DeepRead's that this box has no model for, and no language at all.
    expect(await errorOf(say(app, "fr"))).toEqual([400, "hear_lang"]);
    expect(await errorOf(app.request("/api/hear", { method: "POST", body: second() }))).toEqual([400, "hear_lang"]);
    // While the box is away no language is the wrong one: it is the box that is missing.
    languages = [];
    expect(await errorOf(say(app, "en"))).toEqual([503, "hear_unavailable"]);
    expect(asked).toEqual([]);
  });

  it("should tell a busy box from a failed one and a late one, and stop waiting when the reader leaves", async () => {
    // Half a second for an answer here, where a reader has 20.
    const routes = hearRoutes({ hear: box, answerMs: 500 });

    answer = async () => Promise.reject(new HearBusy("it is busy"));
    const busy = await routes.request("/hear?lang=en", { method: "POST", body: second() });
    expect(await errorOf(busy)).toEqual([503, "hear_busy"]);
    expect(busy.headers.get("retry-after")).toBe("2");
    answer = async () => Promise.reject(new HearUnavailable("it answered 500"));
    expect(await errorOf(routes.request("/hear?lang=en", { method: "POST", body: second() }))).toEqual([503, "hear_unavailable"]);

    // No answer in time: the reader is told, and the box that it need not go on.
    answer = silent;
    expect(await errorOf(routes.request("/hear?lang=en", { method: "POST", body: second() }))).toEqual([503, "hear_late"]);
    expect(asked.at(-1)?.signal.aborted).toBe(true);

    // The reader cancels, or closes the page: nobody is answered, and the box is told at once, long before the 20 s are over.
    const reader = new AbortController();
    const left = say(appWith(box), "en", second(), { signal: reader.signal });
    const before = asked.length;
    await expect.poll(() => asked.length).toBe(before + 1);
    reader.abort();
    expect((await left).status).toBe(499);
    expect(asked.at(-1)?.signal.aborted).toBe(true);
  });

  it("should take speech only from a signed-in reader where there are profiles, and count each reader's phrases apart", async () => {
    const passkey = "a long admin passkey for tests, ".repeat(3);
    const profiles = createProfiles({ store: createLocalStore(dataDir), dataDir, limit: null, adminPasskey: passkey, adminName: "Arafat" });
    const app = createApp({ ...shared, accounts: { profiles, sessionKey: sessionKey(await loadSessionSecret(dataDir), passkey) }, hear: box });
    const json = (path: string, body: unknown, cookie = "") => app.request(path, { method: "POST", headers: { "content-type": "application/json", ...(cookie && { cookie }) }, body: JSON.stringify(body) });
    const signIn = async (profileId: string, code: string) => ((await json("/api/session", { profileId, code })).headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const admin = ((await (await app.request("/api/profiles")).json()) as Array<{ id: string }>)[0]!.id;
    const adminCookie = await signIn(admin, passkey);
    const mina = ((await (await json("/api/admin/profiles", { name: "Mina", code: "246810", preset: "cat-rose" }, adminCookie)).json()) as { id: string }).id;
    const minaCookie = await signIn(mina, "246810");

    // Nobody signed in: neither what is offered nor a phrase.
    expect(await errorOf(app.request("/api/hear"))).toEqual([401, "sign_in_required"]);
    expect(await errorOf(say(app, "en"))).toEqual([401, "sign_in_required"]);
    expect(asked).toEqual([]);

    // As many as a minute allows, which is twice what a fast speaker says; the next is refused and not sent to the box.
    const minute = HEAR_LIMITS[0]!.limit;
    for (let at = 0; at < minute; at++) expect((await say(app, "en", second(), { cookie: minaCookie })).status).toBe(200);
    const refused = await say(app, "en", second(), { cookie: minaCookie });
    expect(await errorOf(refused)).toEqual([429, "hear_over_limit"]);
    expect(refused.headers.get("retry-after")).toBe("60");
    expect(asked).toHaveLength(minute);
    // Another reader has a minute of their own.
    expect((await say(app, "en", second(), { cookie: adminCookie })).status).toBe(200);
    await profiles.flush();
  });
});
