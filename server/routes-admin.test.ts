// What the admin's routes refuse and what they leave alone: a non-admin changes nothing, viewing as someone else stays
// the admin's own sign-in, and a removed profile takes its shares with it. The happy paths are in profiles-app.test.ts.
// Real routes, sessions and disk storage in a temp dir, with the PDF parser and the model replaced by fakes.
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AdminProfile, AdminShare, ApiError, BookSummary, ParsedBook, PublicProfile, Session, SessionInfo } from "../shared/types.ts";
import type { Ai } from "./ai.ts";
import type { AppEnv } from "./app-env.ts";
import { createApp } from "./app.ts";
import type { ParsePdf } from "./deps.ts";
import { createProfiles } from "./profiles.ts";
import type { Profiles } from "./profiles.ts";
import { sessionKey } from "./session-token.ts";
import { loadSessionSecret } from "./sessions.ts";
import { createLocalStore } from "./storage.ts";

const PASSKEY = "a long admin passkey for tests, ".repeat(3);

const pdfBytes = (title: string): string =>
  `%PDF-1.4\n${JSON.stringify({
    title,
    author: null,
    pageCount: 1,
    warnings: [],
    chapters: [{ id: "c1", title: "One", startPage: 1, endPage: 1, blocks: [{ id: "c1-b0", type: "paragraph", text: `${title} text.`, page: 1 }] }],
  } satisfies ParsedBook)}\n`;
const fakeParsePdf: ParsePdf = async (path) => JSON.parse((await readFile(path, "utf8")).split("\n")[1] ?? "") as ParsedBook;
const fakeLlm: Ai = {
  streamText: () =>
    (async function* () {
      yield "An answer.";
    })(),
  model: () => "fake-model",
  status: async () => ({ active: null, providers: [] }),
  ensureStatus: async () => {},
  statusFor: async () => ({ active: null, providers: [] }),
  for: () => fakeLlm,
  answerer: () => null,
  translators: () => [],
  translator: () => null,
  choose: async () => ({ active: null, providers: [] }),
  close() {},
};

const cookieFrom = (response: Response): string => (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

describe("the admin's routes", () => {
  let dataDir: string;
  let app: Hono<AppEnv>;
  let profiles: Profiles;
  let admin: string;
  let adminCookie: string;

  const call = (method: string, path: string, cookie = "", body?: unknown) =>
    app.request(path, {
      method,
      headers: { ...(cookie && { cookie }), ...(body === undefined || body instanceof FormData ? {} : { "content-type": "application/json" }) },
      body: body === undefined || body instanceof FormData ? body : JSON.stringify(body),
    });
  const json = async <T>(response: Response | Promise<Response>): Promise<T> => (await (await response).json()) as T;

  async function signIn(profileId: string, code: string): Promise<string> {
    const response = await call("POST", "/api/session", "", { profileId, code });
    expect(response.status).toBe(200);
    return cookieFrom(response);
  }
  async function addProfile(name: string, code: string): Promise<{ profile: AdminProfile; cookie: string }> {
    const response = await call("POST", "/api/admin/profiles", adminCookie, { name, code, preset: "cat-rose" });
    expect(response.status).toBe(201);
    const profile = await json<AdminProfile>(response);
    return { profile, cookie: await signIn(profile.id, code) };
  }
  async function upload(cookie: string, title: string): Promise<string> {
    const form = new FormData();
    form.set("file", new File([pdfBytes(title)], `${title}.pdf`, { type: "application/pdf" }));
    const response = await call("POST", "/api/books", cookie, form);
    expect(response.status).toBe(201);
    return (await json<BookSummary>(response)).id;
  }
  const titles = async (cookie: string) => (await json<BookSummary[]>(call("GET", "/api/books", cookie))).map((book) => book.title);
  const names = async () => (await json<PublicProfile[]>(call("GET", "/api/profiles"))).map((profile) => profile.name);

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "deepread-admin-"));
    profiles = createProfiles({ store: createLocalStore(dataDir), dataDir, limit: null, adminPasskey: PASSKEY, adminName: "Arafat" });
    const key = sessionKey(await loadSessionSecret(dataDir), PASSKEY);
    app = createApp({
      accounts: { profiles, sessionKey: key },
      parsePdf: fakeParsePdf,
      renderCover: async () => null,
      llm: fakeLlm,
      quickTranslate: async (text) => text,
    });
    admin = (await json<PublicProfile[]>(call("GET", "/api/profiles")))[0]!.id;
    adminCookie = await signIn(admin, PASSKEY);
  });

  afterEach(async () => {
    await profiles.flush();
    await rm(dataDir, { recursive: true, force: true });
  });

  it("should refuse a non-admin on every route that changes another profile, and change nothing", async () => {
    const mina = await addProfile("Mina", "246810");
    const zed = await addProfile("Zed", "135790");
    await upload(zed.cookie, "Zed Reads");
    await upload(mina.cookie, "Mina Reads");
    const zedBook = (await json<BookSummary[]>(call("GET", "/api/books", zed.cookie)))[0]!.id;
    expect((await call("PUT", `/api/books/${zedBook}/shares/${mina.profile.id}`, zed.cookie)).status).toBe(204);

    const form = new FormData();
    form.set("file", new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], "me.png"));
    const attempts: Array<[string, string, unknown?]> = [
      ["DELETE", `/api/admin/profiles/${zed.profile.id}`],
      ["PATCH", `/api/admin/profiles/${zed.profile.id}`, { code: "000000", name: "Hacked" }],
      ["POST", `/api/admin/profiles/${zed.profile.id}/sign-out`],
      ["PUT", `/api/admin/profiles/${zed.profile.id}/photo`, form],
      ["DELETE", `/api/admin/profiles/${zed.profile.id}/photo`],
      ["POST", `/api/admin/impersonate/${zed.profile.id}`],
      ["DELETE", "/api/admin/impersonate"],
      ["DELETE", `/api/admin/shares/${zed.profile.id}/${zedBook}/${mina.profile.id}`],
      ["GET", "/api/admin/shares"],
      ["POST", `/api/admin/ai-requests/${zed.profile.id}/claude/approve`],
      ["PUT", `/api/admin/profiles/${mina.profile.id}/services/main`],
      ["DELETE", `/api/admin/profiles/${zed.profile.id}/services/main`],
    ];
    for (const [method, path, body] of attempts) {
      const response = await call(method, path, mina.cookie, body);
      expect([method, path, response.status, response.headers.get("set-cookie")]).toEqual([method, path, 403, null]);
      expect(await response.json()).toEqual({ error: "admin_only", message: "Only the admin can do that." });
    }

    // Zed is as he was: still there, still signed in with the same code, books and share intact.
    expect(await names()).toEqual(["Arafat", "Mina", "Zed"]);
    expect(await titles(zed.cookie)).toEqual(["Zed Reads"]);
    await signIn(zed.profile.id, "135790");
    expect((await json<AdminShare[]>(call("GET", "/api/admin/shares", adminCookie))).map((share) => [share.owner.name, share.recipient.name])).toEqual([["Zed", "Mina"]]);
    expect(await json<SessionInfo>(call("GET", "/api/session", mina.cookie))).toMatchObject({ session: { profile: { id: mina.profile.id }, admin: false, impersonatedBy: null } });
    expect((await json<AdminProfile[]>(call("GET", "/api/admin/profiles", adminCookie))).find((one) => one.id === zed.profile.id)?.avatar.photo).toBeNull();
  });

  it("should send nobody who is not signed in anywhere near the admin's routes, and change nothing", async () => {
    const mina = await addProfile("Mina", "246810");
    for (const [method, path] of [
      ["DELETE", `/api/admin/profiles/${mina.profile.id}`],
      ["POST", `/api/admin/profiles/${mina.profile.id}/sign-out`],
      ["POST", `/api/admin/impersonate/${mina.profile.id}`],
      ["DELETE", "/api/admin/impersonate"],
    ] as const) {
      const response = await call(method, path);
      expect([method, path, response.status, response.headers.get("set-cookie")]).toEqual([method, path, 401, null]);
    }
    expect(await names()).toEqual(["Arafat", "Mina"]);
    expect((await call("GET", "/api/books", mina.cookie)).status).toBe(200);
  });

  it("should keep the admin as the one viewing, however many profiles they switch between, and end with their own sign-in", async () => {
    const first = await call("POST", "/api/session", "", { profileId: admin, code: PASSKEY });
    const own = await json<Session>(first);
    const mina = await addProfile("Mina", "246810");
    const zed = await addProfile("Zed", "135790");

    const asMina = await call("POST", `/api/admin/impersonate/${mina.profile.id}`, cookieFrom(first));
    // Switching from inside a view of Mina: Zed is viewed by the admin, not by Mina, and the sign-in does not get longer.
    const asZed = await call("POST", `/api/admin/impersonate/${zed.profile.id}`, cookieFrom(asMina));
    expect(asZed.status).toBe(200);
    expect(await json<Session>(asZed)).toMatchObject({ profile: { id: zed.profile.id }, admin: true, impersonatedBy: own.profile, expiresAt: own.expiresAt });

    // One step back is all the way back, and asking again changes nothing.
    const back = await call("DELETE", "/api/admin/impersonate", cookieFrom(asZed));
    expect(await json<Session>(back)).toEqual(own);
    expect(await json<Session>(call("DELETE", "/api/admin/impersonate", cookieFrom(back)))).toEqual(own);

    // Not a profile at all: no session is started.
    for (const id of ["nobody-123456", "..", "ARAFAT", "x".repeat(300), `${mina.profile.id}--x`]) {
      const response = await call("POST", `/api/admin/impersonate/${encodeURIComponent(id)}`, cookieFrom(asZed));
      expect([id.slice(0, 20), response.status, response.headers.get("set-cookie")]).toEqual([id.slice(0, 20), 404, null]);
    }
  });

  it("should take a removed profile's shares and what its readers kept of its books with it, and leave the others' books alone", async () => {
    const mina = await addProfile("Mina", "246810");
    const zed = await addProfile("Zed", "135790");
    const minaBook = await upload(mina.cookie, "Mina Reads");
    await upload(zed.cookie, "Zed Reads");
    await call("PUT", `/api/books/${minaBook}/shares/${zed.profile.id}`, mina.cookie);
    const shared = (await json<BookSummary[]>(call("GET", "/api/books", zed.cookie))).find((book) => book.sharedBy)!;
    expect((await call("PUT", `/api/books/${shared.id}/progress`, zed.cookie, { chapterId: "c1", blockId: "c1-b0", offset: 2 })).status).toBe(200);

    expect((await call("DELETE", `/api/admin/profiles/${mina.profile.id}`, adminCookie)).status).toBe(204);

    expect(await titles(zed.cookie)).toEqual(["Zed Reads"]);
    expect((await call("GET", `/api/books/${shared.id}`, zed.cookie)).status).toBe(404);
    expect(await json<AdminShare[]>(call("GET", "/api/admin/shares", adminCookie))).toEqual([]);
    expect(await profiles.shares.list()).toEqual([]);
    expect(await profiles.shares.list().then(() => createLocalStore(dataDir).list(`profiles/${zed.profile.id}/shared/`))).toEqual([]);
    // A new Mina is a new profile: nothing of the old one's books is hers.
    const again = await addProfile("Mina", "246810");
    expect(again.profile.id).not.toBe(mina.profile.id);
    expect(await titles(again.cookie)).toEqual([]);
  });

  it("should answer a removal of something that is not a profile, or a share that is not there, with a 404 and change nothing", async () => {
    const mina = await addProfile("Mina", "246810");
    const book = await upload(mina.cookie, "Mina Reads");
    await call("PUT", `/api/books/${book}/shares/${admin}`, mina.cookie);

    for (const id of ["..", "ARAFAT", "nobody-123456", "x".repeat(300)]) {
      const response = await call("DELETE", `/api/admin/profiles/${encodeURIComponent(id)}`, adminCookie);
      expect([id.slice(0, 20), response.status]).toEqual([id.slice(0, 20), 404]);
    }
    for (const path of [
      `/api/admin/shares/${mina.profile.id}/${book}/nobody-123456`,
      `/api/admin/shares/${admin}/${book}/${mina.profile.id}`,
      `/api/admin/shares/${mina.profile.id}/no-such-book/${admin}`,
      `/api/admin/shares/${mina.profile.id}/${encodeURIComponent("../x")}/${admin}`,
    ]) {
      const response = await call("DELETE", path, adminCookie);
      expect([path, response.status, ((await response.json()) as ApiError).error]).toEqual([path, 404, "share_not_found"]);
    }
    expect(await names()).toEqual(["Arafat", "Mina"]);
    expect((await json<AdminShare[]>(call("GET", "/api/admin/shares", adminCookie))).map((share) => [share.owner.name, share.recipient.name])).toEqual([["Mina", "Arafat"]]);
  });

  it("should turn away a profile body that is too large or not an object, and a photo request without a picture, creating nothing", async () => {
    const mina = await addProfile("Mina", "246810");

    const tooLarge = await call("POST", "/api/admin/profiles", adminCookie, { name: "Big", code: "246810", preset: "cat-rose", pad: "x".repeat(20 * 1024) });
    expect([tooLarge.status, ((await tooLarge.json()) as ApiError).error]).toEqual([400, "invalid_request"]);
    for (const body of [["Rafi"], "Rafi", null, 7]) {
      const response = await call("POST", "/api/admin/profiles", adminCookie, body);
      expect([JSON.stringify(body), response.status]).toEqual([JSON.stringify(body), 400]);
    }
    const notJson = await app.request("/api/admin/profiles", { method: "POST", headers: { cookie: adminCookie, "content-type": "application/json" }, body: "{ nope" });
    expect(notJson.status).toBe(400);
    expect((await call("PATCH", `/api/admin/profiles/${mina.profile.id}`, adminCookie, ["name"])).status).toBe(400);
    expect(await names()).toEqual(["Arafat", "Mina"]);

    const noFile = await call("PUT", `/api/admin/profiles/${mina.profile.id}/photo`, adminCookie, new FormData());
    expect([noFile.status, ((await noFile.json()) as ApiError).error]).toEqual([400, "missing_file"]);
    const noProfile = new FormData();
    noProfile.set("file", new File(["x"], "me.png"));
    expect((await call("PUT", "/api/admin/profiles/nobody-123456/photo", adminCookie, noProfile)).status).toBe(404);
  });
});
