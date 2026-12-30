import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dayAfter } from "../shared/readingDays.ts";
import type { ReadingDay, ReadingRecord } from "../shared/readingDays.ts";
import type { AppEnv } from "./app-env.ts";
import { createApp } from "./app.ts";
import { createLibrary } from "./library.ts";
import { createProfiles } from "./profiles.ts";
import { sessionKey } from "./session-token.ts";
import { loadSessionSecret } from "./sessions.ts";
import { createLocalStore } from "./storage.ts";

const TODAY = new Date().toISOString().slice(0, 10);
const row = (device: string, read: number, extra: Partial<ReadingDay> = {}): ReadingDay => ({ day: TODAY, device, read, listened: 0, words: read * 3, ...extra });

const PASSKEY = "a long admin passkey for tests, ".repeat(3);

const unused = async (): Promise<never> => {
  throw new Error("not asked for here");
};
const parts = {
  parsePdf: unused,
  renderCover: unused,
  quickTranslate: unused,
  llm: { streamText: unused, model: () => "none", status: unused, ensureStatus: unused, statusFor: unused, for: unused, answerer: () => null, choose: unused, close() {} } as never,
};

describe("the days a reader read on", () => {
  let dataDir: string;
  let app: Hono<AppEnv>;
  /** DeepRead starting (again) on the same data folder. */
  const start = (): void => {
    app = createApp({ ...parts, library: createLibrary(dataDir) });
  };
  const record = async (): Promise<ReadingRecord> => (await (await app.request("/api/reading")).json()) as ReadingRecord;
  const ask = (method: string, path: string, body?: unknown) =>
    app.request(`/api/reading${path}`, { method, headers: { "content-type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
  const send = async (clears: number, ...days: ReadingDay[]) => (await ask("PUT", "/days", { clears, days })).json();
  const file = () => join(dataDir, "reading.json");

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "deepread-reading-"));
    start();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dataDir, { recursive: true, force: true });
  });

  it("should keep each device's own total for a day, once, however often and in whatever order it is sent", async () => {
    expect(await record()).toEqual({ on: true, clears: 0, days: [] });
    await send(0, row("phone-aaaa", 600));
    await send(0, row("laptop-bbbb", 300));
    await send(0, row("phone-aaaa", 900));
    expect(await send(0, row("phone-aaaa", 600))).toEqual({ on: true, clears: 0 });
    start();
    expect((await record()).days).toEqual([row("phone-aaaa", 900), row("laptop-bbbb", 300)]);
  });

  it("should take nothing counted before it was cleared, nor while it is off", async () => {
    await send(0, row("phone-aaaa", 600));
    expect(await (await ask("DELETE", "")).json()).toEqual({ on: true, clears: 1, days: [] });
    // A phone that was offline when the laptop cleared it.
    expect(await send(0, row("phone-aaaa", 900))).toEqual({ on: true, clears: 1 });
    expect((await record()).days).toEqual([]);

    await send(1, row("phone-aaaa", 60));
    expect(await (await ask("PUT", "/on", { on: false })).json()).toEqual({ on: false, clears: 1, days: [row("phone-aaaa", 60)] });
    expect(await send(1, row("phone-aaaa", 120))).toEqual({ on: false, clears: 1 });
    start();
    expect(await record()).toEqual({ on: false, clears: 1, days: [row("phone-aaaa", 60)] });
  });

  it("should let days go after 400, and take none that has not come yet anywhere", async () => {
    const [last, gone, ahead, never] = [-400, -401, 1, 3].map((away) => dayAfter(TODAY, away));
    await send(0, ...[last, gone, ahead, never].map((day) => row("phone-aaaa", 60, { day })));
    expect((await record()).days.map(({ day }) => day)).toEqual([last, ahead]);
  });

  it("should refuse what is not a day's reading, and never write over a file it could not read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const day of [row("phone-aaaa", -1), row("phone-aaaa", 1.5), row("phone-aaaa", 86_401), row("../x", 60), row("phone-aaaa", 60, { day: "2026-02-31" }), { ...row("phone-aaaa", 60), book: "walden" }]) {
      expect((await ask("PUT", "/days", { clears: 0, days: [day] })).status).toBe(400);
    }
    expect((await ask("PUT", "/on", { on: "no" })).status).toBe(400);
    await writeFile(file(), "{");
    expect((await app.request("/api/reading")).status).toBe(500);
    expect((await ask("PUT", "/days", { clears: 0, days: [row("phone-aaaa", 60)] })).status).toBe(500);
    expect(await readFile(file(), "utf8")).toBe("{");
  });

  it("should show and change nothing while the admin reads as someone", async () => {
    const profiles = createProfiles({ store: createLocalStore(dataDir), dataDir, limit: null, adminPasskey: PASSKEY, adminName: "Arafat" });
    app = createApp({ ...parts, accounts: { profiles, sessionKey: sessionKey(await loadSessionSecret(dataDir), PASSKEY) } });
    const as = async (cookie: string, method: string, path: string, body?: unknown) => {
      const answer = await app.request(path, { method, headers: { cookie, "content-type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
      return { status: answer.status, cookie: (answer.headers.get("set-cookie") ?? "").split(";")[0]!, body: (await answer.json()) as Record<string, unknown> };
    };
    const [listed] = (await (await app.request("/api/profiles")).json()) as { id: string }[];
    const admin = (await as("", "POST", "/api/session", { profileId: listed!.id, code: PASSKEY })).cookie;
    const { id } = (await as(admin, "POST", "/api/admin/profiles", { name: "Mina", code: "246810", preset: "cat-rose" })).body as { id: string };
    const mina = (await as("", "POST", "/api/session", { profileId: id, code: "246810" })).cookie;
    const day = { clears: 0, days: [row("phone-aaaa", 60)] };
    expect((await as(mina, "PUT", "/api/reading/days", day)).status).toBe(200);

    const viewing = (await as(admin, "POST", `/api/admin/impersonate/${id}`)).cookie;
    for (const [method, path, body] of [["GET", ""], ["PUT", "/days", day], ["PUT", "/on", { on: false }], ["DELETE", ""]] as const) {
      expect(await as(viewing, method, `/api/reading${path}`, body)).toMatchObject({ status: 403, body: { error: "reading_private" } });
    }
    expect((await as(admin, "GET", "/api/reading")).body.days).toEqual([]);
    expect((await as(mina, "GET", "/api/reading")).body).toEqual({ on: true, clears: 0, days: [row("phone-aaaa", 60)] });
    await profiles.flush();
  });
});
