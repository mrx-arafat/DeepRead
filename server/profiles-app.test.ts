// Functional test of DeepRead with profiles (ADMIN_PASSKEY set): real routes, real disk storage in a temp dir, real
// session cookies, with the PDF parser, the cover renderer, the model and the translator replaced by fakes.
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatBytes } from "../shared/bytes.ts";
import type {
  AdminProfile,
  AdminShare,
  AiRequest,
  AiStatus,
  ApiError,
  BookDetail,
  BookShare,
  BookSummary,
  Connection,
  Friend,
  KeptWord,
  Note,
  OpenRouterAdminView,
  ParsedBook,
  PublicProfile,
  Session,
  SessionInfo,
  SharingOverview,
  StorageView,
} from "../shared/types.ts";
import type { Ai } from "./ai.ts";
import type { AppEnv } from "./app-env.ts";
import { createApp } from "./app.ts";
import { hashCode } from "./codes.ts";
import type { AppDeps, ParsePdf } from "./deps.ts";
import { createEncryptedStore, encryptInPlace, startsSealed } from "./encrypted-store.ts";
import { createAi } from "./ai.ts";
import { createLibrary } from "./library.ts";
import { createOpenRouter } from "./openrouter.ts";
import type { OpenRouter } from "./openrouter.ts";
import { createProfiles } from "./profiles.ts";
import type { Profiles } from "./profiles.ts";
import { sessionKey } from "./session-token.ts";
import { loadSessionSecret } from "./sessions.ts";
import { createLocalStore } from "./storage.ts";
import type { ObjectStore } from "./storage.ts";

// Longer than any profile code may be: the admin types the whole passkey to sign in.
const PASSKEY = "a long admin passkey for tests, ".repeat(3);
// Lets requests that came through the tunnel (they carry cf-connecting-ip) past the access guard.
const REMOTE_KEY = "a remote key for tests";

const book = (title: string): ParsedBook => ({
  title,
  author: null,
  pageCount: 1,
  warnings: [],
  chapters: [{ id: "c1", title: "One", startPage: 1, endPage: 1, blocks: [{ id: "c1-b0", type: "paragraph", text: `${title} text.`, page: 1 }] }],
});

// The fake parser reads the uploaded file from disk, so these bytes stand in for a real PDF; `padding` makes it bigger.
const pdfBytes = (title: string, padding = 0) => `%PDF-1.4\n${JSON.stringify(book(title))}\n${"x".repeat(padding)}`;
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

/** `store`, noting each read, size and listing it is asked for in `calls` ("read profiles.json"). */
const counted = (store: ObjectStore, calls: string[]): ObjectStore => ({
  ...store,
  read: (key) => (calls.push(`read ${key}`), store.read(key)),
  size: (key) => (calls.push(`size ${key}`), store.size(key)),
  list: (prefix) => (calls.push(`list ${prefix}`), store.list(prefix)),
});

/** The session cookie a response sets, as a Cookie header sends it back ("" when it sets none). */
const cookieFrom = (response: Response): string => (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

async function png(width: number, height: number): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = createCanvas(width, height);
  const context = canvas.getContext("2d");
  context.fillStyle = "#c0392b";
  context.fillRect(0, 0, width, height);
  return new Uint8Array(await canvas.encode("png"));
}

describe("DeepRead with profiles", () => {
  let dataDir: string;
  let app: Hono<AppEnv>;
  let admin: string;
  // Every DeepRead started on this data folder: signing in saves the locks without waiting, so each is flushed before the folder goes.
  const started: Profiles[] = [];
  const flushed = (): Promise<unknown> => Promise.all(started.map((profiles) => profiles.flush()));

  /** DeepRead starting (again) on the same data folder: profiles.json, the books and the session secret carry over. */
  async function start({
    limit = null,
    parsePdf = fakeParsePdf,
    ai = { llm: fakeLlm },
    store = createLocalStore(dataDir),
    features = {},
  }: {
    limit?: number | null; parsePdf?: ParsePdf; ai?: { llm: Ai; openrouter?: OpenRouter }; store?: ObjectStore;
    features?: Pick<AppDeps, "translation" | "handoff" | "voice" | "pdfReview">;
  } = {}): Promise<void> {
    const profiles = createProfiles({ store, dataDir, limit, adminPasskey: PASSKEY, adminName: "Arafat" });
    started.push(profiles);
    const key = sessionKey(await loadSessionSecret(dataDir), PASSKEY);
    app = createApp({
      accounts: { profiles, sessionKey: key },
      parsePdf,
      renderCover: async () => null,
      llm: ai.llm,
      openrouter: ai.openrouter,
      quickTranslate: async (text) => text,
      remoteKey: REMOTE_KEY,
      ...features,
    });
  }

  /** DeepRead without profiles on the same data folder: the one library at books/, no sign-in. */
  const singleMode = () =>
    createApp({ library: createLibrary(dataDir), parsePdf: fakeParsePdf, renderCover: async () => null, llm: fakeLlm, quickTranslate: async (text) => text });
  async function uploadSingle(single: Hono<AppEnv>, title: string): Promise<string> {
    const form = new FormData();
    form.set("file", new File([pdfBytes(title)], `${title}.pdf`));
    const response = await single.request("/api/books", { method: "POST", body: form });
    expect(response.status).toBe(201);
    return (await json<BookSummary>(response)).id;
  }

  const call = (method: string, path: string, cookie = "", body?: unknown, headers: Record<string, string> = {}) =>
    app.request(path, {
      method,
      headers: { ...(cookie && { cookie }), ...(body === undefined || body instanceof FormData ? {} : { "content-type": "application/json" }), ...headers },
      body: body === undefined || body instanceof FormData ? body : JSON.stringify(body),
    });
  const json = async <T>(response: Response | Promise<Response>): Promise<T> => (await (await response).json()) as T;

  async function signIn(profileId: string, code: string): Promise<string> {
    const response = await call("POST", "/api/session", "", { profileId, code });
    expect(response.status).toBe(200);
    return cookieFrom(response);
  }
  async function addProfile(adminCookie: string, name: string, code: string): Promise<AdminProfile> {
    const response = await call("POST", "/api/admin/profiles", adminCookie, { name, code, preset: "cat-rose" });
    expect(response.status).toBe(201);
    return json<AdminProfile>(response);
  }
  const uploadOf = (cookie: string, title: string, padding = 0) => {
    const form = new FormData();
    form.set("file", new File([pdfBytes(title, padding)], `${title}.pdf`, { type: "application/pdf" }));
    return call("POST", "/api/books", cookie, form);
  };
  async function upload(cookie: string, title: string, padding = 0): Promise<string> {
    const response = await uploadOf(cookie, title, padding);
    expect(response.status).toBe(201);
    return (await json<BookSummary>(response)).id;
  }
  const titles = async (cookie: string) => (await json<BookSummary[]>(call("GET", "/api/books", cookie))).map((b) => b.title);

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "deepread-profiles-"));
    await start();
    admin = (await json<PublicProfile[]>(call("GET", "/api/profiles")))[0]!.id;
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await flushed();
    started.length = 0;
    await rm(dataDir, { recursive: true, force: true });
  });

  it("should show the profiles but no books when nobody is signed in", async () => {
    expect(await json<PublicProfile[]>(call("GET", "/api/profiles"))).toEqual([
      { id: admin, name: "Arafat", avatar: { preset: "smile-blue", photo: null }, admin: true, badge: "Admin" },
    ]);
    expect(admin).toMatch(/^arafat-[0-9a-f]{6}$/);
    expect(await json<SessionInfo>(call("GET", "/api/session"))).toEqual({ mode: "profiles", session: null });
    expect((await call("GET", "/api/health")).status).toBe(200);

    for (const path of ["/api/books", "/api/storage", "/api/translate?q=hi&lang=bn", "/api/ai/providers", "/api/admin/profiles"]) {
      const response = await call("GET", path);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "sign_in_required", message: "Choose your profile to keep reading." });
    }
    // A cookie that was never signed is nobody's.
    expect((await call("GET", "/api/books", "deepread_session=eyJwcm9maWxlSWQiOiJ4In0.forged")).status).toBe(401);
  });

  it("should sign in with the right code, and lock out only the client that sent five wrong ones", async () => {
    const adminCookie = await signIn(admin, PASSKEY);
    const mina = await addProfile(adminCookie, "Mina", "246810");
    // `from`: through the tunnel, where each request carries the address Cloudflare saw. Without it: this computer.
    const tryCode = (profileId: string, code: string, from?: string) =>
      call("POST", "/api/session", from ? `deepread_key=${REMOTE_KEY}` : "", { profileId, code }, from ? { "cf-connecting-ip": from } : {});

    expect((await tryCode("nobody-123456", "246810")).status).toBe(404);
    expect((await call("POST", "/api/session", "", { profileId: mina.id })).status).toBe(400);

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-10-06T10:00:00Z"));
    for (let attempt = 1; attempt <= 5; attempt++) {
      const wrong = await tryCode(mina.id, "111111");
      expect(wrong.status).toBe(401);
      expect(await wrong.json()).toEqual({ error: "wrong_code", message: "That code is not right." });
    }
    // Closed on this computer now, even to the right code; not from Mina's phone, and not for other profiles.
    const locked = await tryCode(mina.id, "246810");
    expect(locked.status).toBe(429);
    expect(await json<ApiError>(locked)).toEqual({ error: "too_many_tries", message: "Too many wrong codes. Try again in 5 minutes." });
    expect((await tryCode(mina.id, "246810", "198.51.100.4")).status).toBe(200);
    expect((await tryCode(admin, PASSKEY)).status).toBe(200);

    // A guesser on the internet locks only their own address out of the admin's profile, never the admin.
    for (let attempt = 1; attempt <= 5; attempt++) expect((await tryCode(admin, "a guess", "203.0.113.7")).status).toBe(401);
    expect((await tryCode(admin, PASSKEY, "203.0.113.7")).status).toBe(429);
    expect((await tryCode(admin, PASSKEY)).status).toBe(200);
    expect((await tryCode(admin, PASSKEY, "198.51.100.4")).status).toBe(200);

    vi.setSystemTime(Date.parse("2026-10-06T10:05:00Z"));
    const signedIn = await call("POST", "/api/session", "", { profileId: mina.id, code: "246810" });
    expect(signedIn.status).toBe(200);
    const setCookie = signedIn.headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(/^deepread_session=[^;]+; Max-Age=2592000; Path=\/; HttpOnly; SameSite=Lax$/);
    const session = await json<Session>(signedIn);
    expect(session).toEqual({
      profile: { id: mina.id, name: "Mina", avatar: { preset: "cat-rose", photo: null }, admin: false, badge: null },
      admin: false,
      impersonatedBy: null,
      expiresAt: "2026-11-05T10:05:00.000Z",
    });
    const cookie = cookieFrom(signedIn);
    expect(await json<SessionInfo>(call("GET", "/api/session", cookie))).toEqual({ mode: "profiles", session });
    expect((await call("GET", "/api/books", cookie)).status).toBe(200);

    // The right code cleared the count: four more wrong ones do not close it again.
    for (let attempt = 1; attempt <= 4; attempt++) await call("POST", "/api/session", "", { profileId: mina.id, code: "1111" });
    expect((await call("POST", "/api/session", "", { profileId: mina.id, code: "246810" })).status).toBe(200);

    // Fixed at sign-in, not renewed by use: 30 days later it has ended.
    vi.setSystemTime(Date.parse("2026-11-05T10:05:00Z"));
    expect((await call("GET", "/api/books", cookie)).status).toBe(401);
    vi.useRealTimers();

    // Over https (here a proxy that says so) the cookie is Secure; signing out clears it.
    const secure = await call("POST", "/api/session", "", { profileId: mina.id, code: "246810" }, { "x-forwarded-proto": "https" });
    expect(secure.headers.get("set-cookie")).toMatch(/; Secure/);
    const signedOut = await call("DELETE", "/api/session", cookieFrom(secure));
    expect(signedOut.status).toBe(204);
    expect(signedOut.headers.get("set-cookie")).toMatch(/^deepread_session=; Max-Age=0;/);
  });

  it("should save the locks so a restart keeps them until they end, and drop them with a right code or with the profile", async () => {
    const adminCookie = await signIn(admin, PASSKEY);
    const mina = await addProfile(adminCookie, "Mina", "246810");
    const tryCode = (code: string) => call("POST", "/api/session", "", { profileId: mina.id, code });
    const locksFile = join(dataDir, "locks.json");

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-10-06T10:00:00Z"));
    // The right code as the fifth try locks the client in the same moment, and signs in: no lock is left behind in the file.
    for (let attempt = 1; attempt <= 4; attempt++) expect((await tryCode("111111")).status).toBe(401);
    expect((await tryCode("246810")).status).toBe(200);
    await flushed();
    expect(await readFile(locksFile, "utf8")).not.toContain(mina.id);

    for (let attempt = 1; attempt <= 5; attempt++) expect((await tryCode("111111")).status).toBe(401);
    await flushed();

    // DeepRead stopped and started again, such as a crash someone caused to get fresh tries: the lock is still there, even for the right code.
    await start();
    vi.setSystemTime(Date.parse("2026-10-06T10:04:00Z"));
    const locked = await tryCode("246810");
    expect(locked.status).toBe(429);
    expect(await json<ApiError>(locked)).toEqual({ error: "too_many_tries", message: "Too many wrong codes. Try again in 1 minute." });

    // Once it has ended the right code signs in, and clears the count of locks too: the next lock is 5 minutes again, not 10.
    vi.setSystemTime(Date.parse("2026-10-06T10:05:00Z"));
    expect((await tryCode("246810")).status).toBe(200);
    await flushed();
    expect(await readFile(locksFile, "utf8")).not.toContain(mina.id);
    for (let attempt = 1; attempt <= 5; attempt++) expect((await tryCode("111111")).status).toBe(401);
    expect(await json<ApiError>(tryCode("246810"))).toEqual({ error: "too_many_tries", message: "Too many wrong codes. Try again in 5 minutes." });
    await flushed();
    // The file holds when the lock ends as a point in time, so it is right whenever DeepRead starts again; and only its owner reads it.
    expect(await readFile(locksFile, "utf8")).toContain(String(Date.parse("2026-10-06T10:10:00Z")));
    expect((await stat(locksFile)).mode & 0o777).toBe(0o600);

    // The profile's locks leave the file with it.
    vi.useRealTimers();
    expect((await call("DELETE", `/api/admin/profiles/${mina.id}`, adminCookie)).status).toBe(204);
    await flushed();
    expect(await readFile(locksFile, "utf8")).not.toContain(mina.id);
  });

  it("should count wrong codes from one IPv6 /64 together, so another address inside it gives no fresh tries", async () => {
    const from = (address: string, code: string) =>
      call("POST", "/api/session", `deepread_key=${REMOTE_KEY}`, { profileId: admin, code }, { "cf-connecting-ip": address });
    for (let attempt = 1; attempt <= 5; attempt++) expect((await from(`2001:db8:0:1::${attempt}`, "a guess")).status).toBe(401);
    expect((await from("2001:db8:0:1:ffff:eeee:dddd:cccc", PASSKEY)).status).toBe(429);
    // Another /64 is another client; the first one written another way is still the guesser.
    expect((await from("2001:db8:0:2::1", PASSKEY)).status).toBe(200);
    expect((await from("2001:0DB8:0000:0001::9", PASSKEY)).status).toBe(429);
  });

  it("should cap wrong codes from all addresses together, so making up a new cf-connecting-ip for each guess gets nowhere", async () => {
    const adminCookie = await signIn(admin, PASSKEY);
    const mina = await addProfile(adminCookie, "Mina", "246810");
    // Behind a proxy that is not Cloudflare's, the client sets cf-connecting-ip itself.
    const from = (address: string, code: string, profileId = mina.id) =>
      call("POST", "/api/session", `deepread_key=${REMOTE_KEY}`, { profileId, code }, { "cf-connecting-ip": address });

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-10-06T10:00:00Z"));
    for (let attempt = 1; attempt <= 10; attempt++) expect((await from(`203.0.113.${attempt}`, "111111")).status).toBe(401);
    // Ten made-up addresses have closed Mina's profile to every address, even with the right code, for a minute; never the admin's.
    const closed = await from("198.51.100.4", "246810");
    expect(closed.status).toBe(429);
    expect(await json<ApiError>(closed)).toEqual({ error: "too_many_tries", message: "Too many wrong codes. Try again in 1 minute." });
    expect((await from("203.0.113.50", PASSKEY, admin)).status).toBe(200);
    // A restart keeps it.
    await flushed();
    await start();
    expect((await from("198.51.100.4", "246810")).status).toBe(429);

    // Bounded: once the minute is up the reader signs in, and that forgets the count.
    vi.setSystemTime(Date.parse("2026-10-06T10:01:00Z"));
    expect((await from("198.51.100.4", "246810")).status).toBe(200);
    for (let attempt = 1; attempt <= 9; attempt++) expect((await from(`203.0.113.${attempt}`, "111111")).status).toBe(401);
    expect((await from("198.51.100.4", "246810")).status).toBe(200);

    // This computer (no cf-connecting-ip) is no made-up address: the admin there gets in while the profile is closed to the rest.
    for (let attempt = 1; attempt <= 10; attempt++) expect((await from(`203.0.113.${attempt}`, "a guess", admin)).status).toBe(401);
    expect((await from("198.51.100.4", PASSKEY, admin)).status).toBe(429);
    expect((await call("POST", "/api/session", "", { profileId: admin, code: PASSKEY })).status).toBe(200);
  });

  it("should encrypt profiles.json at the first start with a key, and from then on refuse a plaintext one put in its place", async () => {
    const KEY = Buffer.alloc(32, 9);
    const raw = createLocalStore(dataDir);
    const marker = join(dataDir, "profiles-encrypted");
    const adminCookie = await signIn(admin, PASSKEY);
    const mina = await addProfile(adminCookie, "Mina", "246810");
    // An install from before encryption: profiles.json and a book are plaintext.
    await upload(adminCookie, "Old Book");
    expect(startsSealed((await raw.read("profiles.json"))!)).toBe(false);

    // The key is set and DeepRead starts again: profiles.json is encrypted and marked so on this computer; the old book still reads.
    await start({ store: createEncryptedStore(raw, KEY) });
    expect((await call("GET", "/api/profiles")).status).toBe(200);
    expect(startsSealed((await raw.read("profiles.json"))!)).toBe(true);
    expect(await readFile(marker, "utf8")).toMatch(/^profiles\.json is encrypted since /);
    expect((await stat(marker)).mode & 0o777).toBe(0o600);
    expect(await titles(await signIn(admin, PASSKEY))).toEqual(["Old Book"]);
    // pnpm storage:encrypt still finishes the rest, profiles.json being encrypted already.
    expect((await encryptInPlace(raw, KEY, { tempDir: await mkdtemp(join(dataDir, "encrypting-")) })).skipped).toBeGreaterThan(0);
    await start({ store: createEncryptedStore(raw, KEY) });
    expect(await titles(await signIn(mina.id, "246810"))).toEqual([]);

    // Someone who can write to the store puts in a plaintext profiles.json with a code they know: DeepRead will not open it.
    const forged = { id: mina.id, name: "Mina", admin: false, preset: "cat-rose", photo: null, codeHash: await hashCode("000000"), sessionVersion: 1, createdAt: "2026-01-01T00:00:00.000Z" };
    await raw.write("profiles.json", JSON.stringify({ profiles: [forged] }));
    const restarted = createProfiles({ store: createEncryptedStore(raw, KEY), dataDir, limit: null, adminPasskey: PASSKEY, adminName: "Arafat" });
    await expect(restarted.open()).rejects.toThrow(/profiles\.json is not encrypted.*delete .*profiles-encrypted/);
    await expect(restarted.signIn(mina.id, "000000", "203.0.113.7")).rejects.toThrow(/profiles\.json is not encrypted/);

    // The owner who put back a plaintext copy on purpose removes the marker: it is read once, and encrypted again.
    await rm(marker);
    await start({ store: createEncryptedStore(raw, KEY) });
    expect((await json<PublicProfile[]>(call("GET", "/api/profiles"))).map((profile) => profile.id)).toContain(mina.id);
    expect(startsSealed((await raw.read("profiles.json"))!)).toBe(true);
    expect(await readFile(marker, "utf8")).toMatch(/encrypted since/);
  });

  it("should open with no locks when locks.json is damaged, say so when it cannot be read, and sign in", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const damaged of ["{ not json", JSON.stringify({ profiles: { [admin]: { local: "locked" }, nobody: [1, 2] } }), "[]"]) {
      await writeFile(join(dataDir, "locks.json"), damaged);
      await start();
      expect((await call("GET", "/api/profiles")).status).toBe(200);
      expect(await signIn(admin, PASSKEY)).not.toBe("");
    }
    // Only the first is not JSON at all; the others are read and found to hold no usable lock.
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("should keep each profile's books to itself while counting everyone's against the shared limit", async () => {
    const adminCookie = await signIn(admin, PASSKEY);
    const mina = await addProfile(adminCookie, "Mina", "246810");
    const rafi = await addProfile(adminCookie, "Rafi", "135790");
    const minaCookie = await signIn(mina.id, "246810");
    const rafiCookie = await signIn(rafi.id, "135790");

    const minaBook = await upload(minaCookie, "Mina Reads");
    // A much bigger book than Mina's, so it alone decides whether her next one fits.
    const rafiBook = await upload(rafiCookie, "Rafi Reads", 20_000);
    expect(await titles(minaCookie)).toEqual(["Mina Reads"]);
    expect(await titles(rafiCookie)).toEqual(["Rafi Reads"]);
    expect(await titles(adminCookie)).toEqual([]);
    for (const path of [`/api/books/${rafiBook}`, `/api/books/${rafiBook}/pdf`, `/api/books/${rafiBook}/chapters/c1`]) {
      expect((await call("GET", path, minaCookie)).status).toBe(404);
    }
    expect((await call("DELETE", `/api/books/${rafiBook}`, minaCookie)).status).toBe(404);
    expect(await titles(rafiCookie)).toEqual(["Rafi Reads"]);
    expect(await readdir(join(dataDir, "profiles", mina.id, "books"))).toEqual([minaBook]);

    const minaUsage = await json<StorageView>(call("GET", "/api/storage", minaCookie));
    const rafiUsage = await json<StorageView>(call("GET", "/api/storage", rafiCookie));
    expect(minaUsage.used).toBeGreaterThan(pdfBytes("Mina Reads").length);
    // A reader is told their own books, never the sum of everyone's.
    expect(minaUsage).not.toHaveProperty("total");
    expect(rafiUsage).not.toHaveProperty("total");
    const board = await json<AdminProfile[]>(call("GET", "/api/admin/profiles", adminCookie));
    expect(board.map((p) => [p.name, p.bookCount, p.used])).toEqual([
      ["Arafat", 0, 0],
      ["Mina", 1, minaUsage.used],
      ["Rafi", 1, rafiUsage.used],
    ]);

    // Room for Mina's next book (about the size of her first) on her own, but not once Rafi's books count too.
    expect(rafiUsage.used).toBeGreaterThan(minaUsage.used * 2);
    const limit = minaUsage.used * 3;
    await start({ limit });
    const full = await uploadOf(minaCookie, "Mina Again");
    expect(full.status).toBe(507);
    const { message } = await json<ApiError>(full);
    expect(message).toMatch(/^There is no room for it: the space everyone shares is full \(your books take .+\), and this one needs /);
    // Not what the others keep: Rafi's books are not Mina's business.
    expect(message).not.toContain(formatBytes(minaUsage.used + rafiUsage.used));
    expect(await json<StorageView>(call("GET", "/api/storage", minaCookie))).toEqual({ ...minaUsage, limit });
  });

  it("should count everyone's books against the shared limit from one listing, kept true by every change under profiles/", async () => {
    const calls: string[] = [];
    await start({ limit: 10_000_000, store: counted(createLocalStore(dataDir), calls) });
    const profiles = started.at(-1)!;
    const adminCookie = await signIn(admin, PASSKEY);
    const mina = await addProfile(adminCookie, "Mina", "246810");
    const rafi = await addProfile(adminCookie, "Rafi", "135790");
    const minaCookie = await signIn(mina.id, "246810");
    const rafiCookie = await signIn(rafi.id, "135790");
    // What the store holds under profiles/ right now, and what the shared limit counts.
    const listed = async () => (await createLocalStore(dataDir).list("profiles/")).reduce((sum, object) => sum + object.size, 0);
    const total = async () => (await profiles.library(mina.id).usage()).total;
    expect(await total()).toBe(await listed());
    const stillTrue = async () => {
      calls.length = 0;
      expect(await total()).toBe(await listed());
      expect(calls).not.toContain("list profiles/");
    };

    // A library's book, a reader's own place in a book shared with her, a photo, and a profile removed with all it kept.
    const bookId = await upload(rafiCookie, "Rafi Reads");
    await stillTrue();
    expect((await call("PUT", `/api/books/${bookId}/shares/${mina.id}`, rafiCookie)).status).toBe(204);
    const sharedId = (await json<BookSummary[]>(call("GET", "/api/books", minaCookie)))[0]!.id;
    expect((await call("PUT", `/api/books/${sharedId}/progress`, minaCookie, { chapterId: "c1", blockId: "c1-b0", offset: 4 })).status).toBe(200);
    await stillTrue();
    const form = new FormData();
    form.set("file", new File([await png(64, 64)], "me.png"));
    expect((await call("PUT", `/api/admin/profiles/${mina.id}/photo`, adminCookie, form)).status).toBe(200);
    await stillTrue();
    expect((await call("DELETE", `/api/admin/profiles/${rafi.id}`, adminCookie)).status).toBe(204);
    await stillTrue();
  });

  it("should keep the admin's dashboard to the admin", async () => {
    const adminCookie = await signIn(admin, PASSKEY);
    const mina = await addProfile(adminCookie, "Mina", "246810");
    const minaCookie = await signIn(mina.id, "246810");
    const requests: Array<[string, string, unknown?]> = [
      ["GET", "/api/admin/profiles"],
      ["POST", "/api/admin/profiles", { name: "Sneaky", code: "0000", preset: "owl-violet" }],
      ["PATCH", `/api/admin/profiles/${admin}`, { name: "Not the admin" }],
      ["DELETE", `/api/admin/profiles/${admin}`],
      ["POST", `/api/admin/profiles/${admin}/sign-out`],
      ["POST", `/api/admin/impersonate/${admin}`],
      // Which AI helpers a profile may use is the admin's to decide.
      ["PATCH", `/api/admin/profiles/${admin}`, { ai: ["claude"] }],
    ];
    for (const [method, path, body] of requests) {
      const response = await call(method, path, minaCookie, body);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "admin_only", message: "Only the admin can do that." });
    }
    expect((await json<PublicProfile[]>(call("GET", "/api/profiles"))).map((p) => p.name)).toEqual(["Arafat", "Mina"]);
    expect((await call("GET", "/api/ai/providers", minaCookie)).status).toBe(200);
  });

  it("should let the admin add, rename and re-code a profile, and a new code sign that profile out", async () => {
    const adminCookie = await signIn(admin, PASSKEY);
    const added = await call("POST", "/api/admin/profiles", adminCookie, { name: "  Mina  ", code: "246810", preset: "cat-rose" });
    expect(added.status).toBe(201);
    const mina = await json<AdminProfile>(added);
    expect(mina).toEqual({
      id: expect.stringMatching(/^mina-[0-9a-f]{6}$/),
      name: "Mina",
      avatar: { preset: "cat-rose", photo: null },
      admin: false,
      badge: null,
      ai: [],
      aiServices: [],
      aiTranslation: false,
      aiChoice: null,
      aiRequested: [],
      createdAt: expect.any(String),
      bookCount: 0,
      used: 0,
    });
    const refused: Array<[unknown, string]> = [
      [{ name: "MINA", code: "135790", preset: "cat-rose" }, "name_taken"],
      [{ name: "", code: "135790", preset: "cat-rose" }, "invalid_name"],
      [{ name: "x".repeat(41), code: "135790", preset: "cat-rose" }, "invalid_name"],
      [{ name: "Rafi", code: "13579", preset: "cat-rose" }, "invalid_code"],
      [{ name: "Rafi", code: "135790", preset: "dragon" }, "invalid_preset"],
    ];
    for (const [body, error] of refused) {
      const response = await call("POST", "/api/admin/profiles", adminCookie, body);
      expect([response.status, ((await response.json()) as ApiError).error]).toEqual([400, error]);
    }

    const before = await signIn(mina.id, "246810");
    const renamed = await call("PATCH", `/api/admin/profiles/${mina.id}`, adminCookie, { name: "Mina R", preset: "owl-violet" });
    expect(await json<AdminProfile>(renamed)).toMatchObject({ id: mina.id, name: "Mina R", avatar: { preset: "owl-violet" } });
    expect((await call("GET", "/api/books", before)).status).toBe(200);

    expect((await call("PATCH", `/api/admin/profiles/${mina.id}`, adminCookie, { code: "135790" })).status).toBe(200);
    expect((await call("GET", "/api/books", before)).status).toBe(401);
    expect((await call("POST", "/api/session", "", { profileId: mina.id, code: "246810" })).status).toBe(401);
    await signIn(mina.id, "135790");

    const adminCode = await call("PATCH", `/api/admin/profiles/${admin}`, adminCookie, { code: "a new passkey" });
    expect(adminCode.status).toBe(400);
    expect(await json<ApiError>(adminCode)).toMatchObject({ error: "admin_code", message: expect.stringContaining("ADMIN_PASSKEY") });
    expect((await call("PATCH", `/api/admin/profiles/${mina.id}`, adminCookie, { name: "arafat" })).status).toBe(400);
    expect((await call("PATCH", `/api/admin/profiles/${mina.id}`, adminCookie, {})).status).toBe(400);
    expect((await call("PATCH", "/api/admin/profiles/nobody-123456", adminCookie, { name: "Ghost" })).status).toBe(404);
  });

  it("should let the admin give any profile a badge, the admin's own included, and fall back to Admin when the admin's is cleared", async () => {
    const adminCookie = await signIn(admin, PASSKEY);
    const mina = await addProfile(adminCookie, "Mina", "246810");
    const badges = async () => Object.fromEntries((await json<PublicProfile[]>(call("GET", "/api/profiles"))).map((p) => [p.name, p.badge]));
    expect(await badges()).toEqual({ Arafat: "Admin", Mina: null });

    expect(await json<AdminProfile>(call("PATCH", `/api/admin/profiles/${mina.id}`, adminCookie, { badge: "  Editor " }))).toMatchObject({ badge: "Editor" });
    expect(await json<AdminProfile>(call("PATCH", `/api/admin/profiles/${admin}`, adminCookie, { badge: "Owner" }))).toMatchObject({ badge: "Owner", admin: true });
    expect(await badges()).toEqual({ Arafat: "Owner", Mina: "Editor" });

    // A badge is set on its own: nothing else about the profile moves, and nobody is signed out.
    const minaCookie = await signIn(mina.id, "246810");
    await call("PATCH", `/api/admin/profiles/${mina.id}`, adminCookie, { badge: "Kid" });
    expect((await call("GET", "/api/books", minaCookie)).status).toBe(200);

    await call("PATCH", `/api/admin/profiles/${mina.id}`, adminCookie, { badge: "" });
    await call("PATCH", `/api/admin/profiles/${admin}`, adminCookie, { badge: "" });
    expect(await badges()).toEqual({ Arafat: "Admin", Mina: null });

    const tooLong = await call("PATCH", `/api/admin/profiles/${mina.id}`, adminCookie, { badge: "x".repeat(21) });
    expect(tooLong.status).toBe(400);
    expect(await json<ApiError>(tooLong)).toMatchObject({ error: "invalid_badge" });
    expect((await call("PATCH", `/api/admin/profiles/${mina.id}`, adminCookie, { badge: 7 })).status).toBe(400);

    const added = await json<AdminProfile>(call("POST", "/api/admin/profiles", adminCookie, { name: "Zed", code: "246810", preset: "owl-violet", badge: "Guest" }));
    expect(added.badge).toBe("Guest");

    // Only the admin hands them out.
    expect((await call("PATCH", `/api/admin/profiles/${mina.id}`, minaCookie, { badge: "Boss" })).status).toBe(403);
  });

  it("should take a batch's upload for the reader the session names, signed in or read as", async () => {
    const adminCookie = await signIn(admin, PASSKEY);
    const mina = await addProfile(adminCookie, "Mina", "246810");
    const viewing = cookieFrom(await call("POST", `/api/admin/impersonate/${mina.id}`, adminCookie));
    for (const [at, cookie] of [await signIn(mina.id, "246810"), viewing].entries()) {
      // The id the browser sends is the one /api/session gives it.
      const info = await json<SessionInfo>(call("GET", "/api/session", cookie));
      const reader = info.mode === "profiles" ? info.session!.profile.id : "single";
      const form = new FormData();
      form.set("file", new File([pdfBytes(`Batch ${at}`)], `batch-${at}.pdf`, { type: "application/pdf" }));
      expect((await call("POST", "/api/books", cookie, form, { "x-deepread-reader": reader })).status).toBe(201);
    }
    expect((await call("POST", "/api/books", adminCookie, undefined, { "x-deepread-reader": mina.id })).status).toBe(409);
  });

  it("should refuse every address to a page opened for someone else, and change nothing for whoever is signed in now", async () => {
    const adminCookie = await signIn(admin, PASSKEY);
    const [ann, ben] = [await addProfile(adminCookie, "Ann", "246810"), await addProfile(adminCookie, "Ben", "135790")];
    // Another tab signed Ben in, so Ann's page sends his cookie. Both have the book, under the same id.
    const cookie = await signIn(ben.id, "135790");
    const id = await upload(await signIn(ann.id, "246810"), "Walden");
    expect(await upload(cookie, "Walden")).toBe(id);
    const place = { chapterId: "c1", blockId: "c1-b0", offset: 3 };
    const note = { id: "n1", chapterId: "c1", blockId: "c1-b0", quote: "Walden", mode: "word", lang: "bn" };
    const before = await (await call("GET", `/api/books/${id}`, cookie)).text();
    // With every feature on, so that every address is there. None is reached, so they need not work.
    const unused = {} as never;
    await flushed();
    await start({ ai: { llm: fakeLlm, openrouter: unused }, features: { translation: unused, handoff: unused, voice: unused, pdfReview: { jobs: unused, settings: unused } } });
    const addresses = new Set(app.routes.filter(({ method }) => method !== "ALL").map(({ method, path }) => `${method} ${path}`));
    const answered: string[] = [];
    for (const address of addresses) {
      const [method, path] = address.split(" ") as [string, string];
      const answer = await call(method, path.replace(":id", id).replace(/:[^/]+/g, "n1"), cookie, undefined, { "x-deepread-reader": ann.id });
      const refused = answer.status === 409 && (await json<ApiError>(answer)).message === "Someone else is signed in now. Switch back to your profile and try again.";
      if (!refused) answered.push(address);
    }
    // Only what says who is signed in, or changes it. An address added anywhere else has to be refused.
    expect(answered.sort()).toEqual([
      "DELETE /api/session", "GET /api/health", "GET /api/profiles", "GET /api/profiles/:id/avatar", "GET /api/session", "POST /api/session",
    ]);

    await flushed();
    await start();
    expect(await (await call("GET", `/api/books/${id}`, cookie)).text()).toBe(before);
    expect(await json<Note[]>(call("GET", `/api/books/${id}/notes`, cookie))).toEqual([]);

    // Ben's own page is served, and so is one from before pages named their reader.
    for (const headers of [{ "x-deepread-reader": ben.id }, undefined]) {
      expect((await call("PUT", `/api/books/${id}/progress`, cookie, place, headers)).status).toBe(200);
      expect((await call("PUT", `/api/books/${id}/notes/n1`, cookie, { note, before: null }, headers)).status).toBe(204);
    }
  });

  it("should let the admin sign a profile out everywhere, but not the admin's own profile", async () => {
    const adminCookie = await signIn(admin, PASSKEY);
    const mina = await addProfile(adminCookie, "Mina", "246810");
    const minaCookie = await signIn(mina.id, "246810");
    const viewingCookie = cookieFrom(await call("POST", `/api/admin/impersonate/${mina.id}`, adminCookie));

    const signedOut = await call("POST", `/api/admin/profiles/${mina.id}/sign-out`, adminCookie);
    expect(signedOut.status).toBe(204);
    expect((await call("GET", "/api/books", minaCookie)).status).toBe(401);
    // The admin viewing as Mina signed in as the admin, so that session stands; her code still opens a new one.
    expect((await call("GET", "/api/books", viewingCookie)).status).toBe(200);
    expect((await call("GET", "/api/books", await signIn(mina.id, "246810"))).status).toBe(200);

    const own = await call("POST", `/api/admin/profiles/${admin}/sign-out`, adminCookie);
    expect(own.status).toBe(400);
    expect(await json<ApiError>(own)).toMatchObject({ error: "admin_profile", message: expect.stringContaining("ADMIN_PASSKEY") });
    expect((await call("GET", "/api/books", adminCookie)).status).toBe(200);
    expect((await call("POST", "/api/admin/profiles/nobody-123456/sign-out", adminCookie)).status).toBe(404);
  });

  it("should keep a profile's photo as a small square and show it to the picker", async () => {
    const adminCookie = await signIn(admin, PASSKEY);
    const mina = await addProfile(adminCookie, "Mina", "246810");
    const photoForm = (bytes: Uint8Array<ArrayBuffer> | string, name = "me.png") => {
      const form = new FormData();
      form.set("file", new File([bytes], name));
      return form;
    };

    const uploaded = await call("PUT", `/api/admin/profiles/${mina.id}/photo`, adminCookie, photoForm(await png(300, 200)));
    expect(uploaded.status).toBe(200);
    const photo = (await json<AdminProfile>(uploaded)).avatar.photo;
    expect(photo).toMatch(/^[0-9a-f]+$/);
    expect((await json<PublicProfile[]>(call("GET", "/api/profiles"))).find((p) => p.id === mina.id)?.avatar).toEqual({ preset: "cat-rose", photo });

    // The picker shows it before anyone signs in.
    const served = await call("GET", `/api/profiles/${mina.id}/avatar?v=${photo}`);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/webp");
    expect(served.headers.get("cache-control")).toBe("private, max-age=86400");
    const image = await loadImage(Buffer.from(await served.arrayBuffer()));
    expect([image.width, image.height]).toEqual([256, 256]);

    const again = await json<AdminProfile>(call("PUT", `/api/admin/profiles/${mina.id}/photo`, adminCookie, photoForm(await png(64, 64))));
    expect(again.avatar.photo).not.toBe(photo);

    const notImages: Array<[Uint8Array<ArrayBuffer> | string, number, string]> = [
      ["just some text", 415, "not_image"],
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]), 415, "not_image"],
      [new Uint8Array(5 * 1024 * 1024 + 1), 413, "too_large"],
    ];
    for (const [bytes, status, error] of notImages) {
      const response = await call("PUT", `/api/admin/profiles/${mina.id}/photo`, adminCookie, photoForm(bytes));
      expect([response.status, ((await response.json()) as ApiError).error]).toEqual([status, error]);
    }

    const removed = await call("DELETE", `/api/admin/profiles/${mina.id}/photo`, adminCookie);
    expect((await json<AdminProfile>(removed)).avatar.photo).toBeNull();
    expect((await call("GET", `/api/profiles/${mina.id}/avatar`)).status).toBe(404);
    expect(await readdir(join(dataDir, "profiles", mina.id)).catch(() => [])).not.toContain("avatar.webp");
  });

  it("should let the admin read as another profile and come back", async () => {
    const adminSignIn = await call("POST", "/api/session", "", { profileId: admin, code: PASSKEY });
    const adminCookie = cookieFrom(adminSignIn);
    const adminSession = await json<Session>(adminSignIn);
    const mina = await addProfile(adminCookie, "Mina", "246810");
    await upload(await signIn(mina.id, "246810"), "Mina Reads");
    await upload(adminCookie, "Admin Reads");

    const viewing = await call("POST", `/api/admin/impersonate/${mina.id}`, adminCookie);
    expect(viewing.status).toBe(200);
    const asMina = await json<Session>(viewing);
    expect(asMina).toEqual({
      profile: { id: mina.id, name: "Mina", avatar: { preset: "cat-rose", photo: null }, admin: false, badge: null },
      admin: true,
      impersonatedBy: adminSession.profile,
      expiresAt: adminSession.expiresAt,
    });
    const viewingCookie = cookieFrom(viewing);
    expect(await titles(viewingCookie)).toEqual(["Mina Reads"]);
    expect(await json<SessionInfo>(call("GET", "/api/session", viewingCookie))).toEqual({ mode: "profiles", session: asMina });
    expect((await call("GET", "/api/admin/profiles", viewingCookie)).status).toBe(200);

    const back = await call("DELETE", "/api/admin/impersonate", viewingCookie);
    expect(await json<Session>(back)).toEqual(adminSession);
    expect(await titles(cookieFrom(back))).toEqual(["Admin Reads"]);
    expect((await call("POST", "/api/admin/impersonate/nobody-123456", adminCookie)).status).toBe(404);
  });

  it("should remove a profile with its books and end its sessions", async () => {
    const adminCookie = await signIn(admin, PASSKEY);
    const mina = await addProfile(adminCookie, "Mina", "246810");
    const minaCookie = await signIn(mina.id, "246810");
    await upload(minaCookie, "Mina Reads");
    const viewingCookie = cookieFrom(await call("POST", `/api/admin/impersonate/${mina.id}`, adminCookie));

    const removed = await call("DELETE", `/api/admin/profiles/${mina.id}`, viewingCookie);
    expect(removed.status).toBe(204);
    expect((await call("GET", "/api/books", minaCookie)).status).toBe(401);
    expect((await call("POST", "/api/session", "", { profileId: mina.id, code: "246810" })).status).toBe(404);
    expect((await json<PublicProfile[]>(call("GET", "/api/profiles"))).map((p) => p.id)).toEqual([admin]);
    expect(await readdir(join(dataDir, "profiles"))).not.toContain(mina.id);
    // The admin was reading as Mina: they are back as themselves, not signed out.
    expect(await json<SessionInfo>(call("GET", "/api/session", cookieFrom(removed)))).toMatchObject({
      session: { profile: { id: admin }, impersonatedBy: null },
    });

    const adminDelete = await call("DELETE", `/api/admin/profiles/${admin}`, adminCookie);
    expect([adminDelete.status, ((await adminDelete.json()) as ApiError).error]).toEqual([400, "admin_profile"]);
    expect((await call("DELETE", `/api/admin/profiles/${mina.id}`, adminCookie)).status).toBe(404);
  });

  it("should move the books from before profiles into the admin's profile, once", async () => {
    // The same data folder in single mode first: one library at books/, no sign-in.
    await rm(dataDir, { recursive: true, force: true });
    const single = singleMode();
    expect(await json<SessionInfo>(single.request("/api/session"))).toEqual({ mode: "single" });
    expect(await json<PublicProfile[]>(single.request("/api/profiles"))).toEqual([]);
    const before = await uploadSingle(single, "Kept From Before");
    const pinned = await json<{ pinnedAt: string }>(single.request(`/api/books/${before}/pin`, { method: "PUT" }));
    const kept: KeptWord = { id: "w1", word: "so", native: "তাই", lang: "bn", line: "It was so.", lineOffset: 7, bookId: before, bookTitle: "Kept From Before", chapterId: "c1", chapterTitle: "One", blockId: "c1-b0", offset: 7, keptAt: "2026-12-27T10:00:00.000Z" };
    expect((await single.request("/api/words/w1", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(kept) })).status).toBe(204);
    const passage = { bookId: before, bookTitle: "Kept From Before", chapterId: "c1", chapterTitle: "One", blockId: "c1-b0" };
    const pair: Connection = { id: "k1", ends: [{ ...passage, offset: 0, quote: "It" }, { ...passage, offset: 7, quote: "so" }], madeAt: "2026-12-27T10:00:00.000Z" };
    expect((await single.request("/api/connections/k1", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(pair) })).status).toBe(204);

    await start();
    const owner = (await json<PublicProfile[]>(call("GET", "/api/profiles")))[0]!;
    const adminCookie = await signIn(owner.id, PASSKEY);
    expect(await titles(adminCookie)).toEqual(["Kept From Before"]);
    // The pin goes with the book: the admin's shelf still has it at the top.
    expect((await json<BookSummary[]>(call("GET", "/api/books", adminCookie)))[0]?.pinnedAt).toBe(pinned.pinnedAt);
    await expect(readdir(dataDir)).resolves.not.toContain("pins.json");
    // So do the words and the connections, which are the admin's alone: another reader starts with none.
    expect(await json<KeptWord[]>(call("GET", "/api/words", adminCookie))).toEqual([kept]);
    expect(await json<Connection[]>(call("GET", "/api/connections", adminCookie))).toEqual([pair]);
    for (const file of ["words.json", "connections.json"]) await expect(readdir(dataDir)).resolves.not.toContain(file);
    const mina = await addProfile(adminCookie, "Mina", "246810");
    expect(await json<KeptWord[]>(call("GET", "/api/words", await signIn(mina.id, "246810")))).toEqual([]);
    expect(await readdir(join(dataDir, "books"))).toEqual([]);
    expect(await readdir(join(dataDir, "profiles", owner.id, "books"))).toEqual([before]);

    // Starting again moves nothing twice and keeps the same admin.
    await start();
    expect((await json<PublicProfile[]>(call("GET", "/api/profiles"))).map((p) => p.id)).toEqual([owner.id, mina.id]);
    expect(await titles(adminCookie)).toEqual(["Kept From Before"]);

    // A word outlives the book it came from.
    expect((await call("DELETE", `/api/books/${before}`, adminCookie)).status).toBe(204);
    expect(await titles(adminCookie)).toEqual([]);
    expect(await json<KeptWord[]>(call("GET", "/api/words", adminCookie))).toEqual([kept]);
  });

  it("should leave a book from before profiles where it is when the admin's profile already has one with its id", async () => {
    await rm(dataDir, { recursive: true, force: true });
    const kept = await uploadSingle(singleMode(), "Kept From Before");
    await start();
    const owner = (await json<PublicProfile[]>(call("GET", "/api/profiles")))[0]!;

    // Back without profiles for a while: the same PDF again, with a reading place of its own this time, and a new book.
    const single = singleMode();
    expect(await uploadSingle(single, "Kept From Before")).toBe(kept);
    const place = { chapterId: "c1", blockId: "c1-b0" };
    const saved = await single.request(`/api/books/${kept}/progress`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(place) });
    expect(saved.status).toBe(200);
    const fresh = await uploadSingle(single, "New Since");

    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await start();
    await call("GET", "/api/profiles");
    expect(log.mock.calls.map(([line]) => line)).toEqual([
      `Moved 1 book from before profiles into Arafat's profile: ${fresh}.`,
      `Kept 1 book from before profiles in books/, because Arafat's profile already has a book with the same id: ${kept}.`,
    ]);
    // Removing it would have lost the reading place saved in it.
    expect(await readdir(join(dataDir, "books"))).toEqual([kept]);
    const rootMeta = JSON.parse(await readFile(join(dataDir, "books", kept, "meta.json"), "utf8")) as BookSummary;
    expect(rootMeta.progress).toMatchObject(place);
    expect((await titles(await signIn(owner.id, PASSKEY))).sort()).toEqual(["Kept From Before", "New Since"]);
  });

  it("should stop an upload under way when its profile is removed, so nothing of it is written back", async () => {
    let parseStarted!: () => void;
    let finishParse!: () => void;
    const started = new Promise<void>((resolve) => (parseStarted = resolve));
    const parsing = new Promise<void>((resolve) => (finishParse = resolve));
    await start({
      parsePdf: async (path) => {
        parseStarted();
        await parsing;
        return fakeParsePdf(path);
      },
    });
    const adminCookie = await signIn(admin, PASSKEY);
    const mina = await addProfile(adminCookie, "Mina", "246810");
    const uploading = uploadOf(await signIn(mina.id, "246810"), "Mina Reads");

    // Removed while her book is still being read; the upload already holds her library.
    await started;
    expect((await call("DELETE", `/api/admin/profiles/${mina.id}`, adminCookie)).status).toBe(204);
    finishParse();
    const response = await uploading;
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "sign_in_required", message: "Choose your profile to keep reading." });
    expect(await readdir(join(dataDir, "profiles")).catch(() => [])).not.toContain(mina.id);
    expect((await json<StorageView>(call("GET", "/api/storage", adminCookie))).used).toBe(0);
  });
  describe("sharing a book", () => {
    const note = (id: string): Note => ({ id, chapterId: "c1", blockId: "c1-b0", quote: "text", mode: "simple", lang: "bn" });
    const share = (cookie: string, bookId: string, profileId: string) => call("PUT", `/api/books/${bookId}/shares/${profileId}`, cookie);
    const unshare = (cookie: string, bookId: string, profileId: string) => call("DELETE", `/api/books/${bookId}/shares/${profileId}`, cookie);
    const shelf = (cookie: string) => json<BookSummary[]>(call("GET", "/api/books", cookie));

    it("should put a shared book on the other reader's shelf, read with their own place and notes, until it is unshared", async () => {
      const adminCookie = await signIn(admin, PASSKEY);
      const mina = await addProfile(adminCookie, "Mina", "246810");
      const minaCookie = await signIn(mina.id, "246810");
      const bookId = await upload(adminCookie, "No Longer Human");

      expect((await share(adminCookie, bookId, mina.id)).status).toBe(204);
      const [shared, ...rest] = await shelf(minaCookie);
      expect(rest).toEqual([]);
      expect(shared).toMatchObject({ title: "No Longer Human", progress: null, sharedBy: { id: admin, name: "Arafat" } });
      // Its own id on her shelf: the same book id may well be one of her own books.
      expect(shared!.id).not.toBe(bookId);
      const id = shared!.id;

      expect(shared!.readingStatus).toBe("reading");
      expect((await call("PUT", `/api/books/${id}/reading-status`, minaCookie, { status: "finished" })).status).toBe(200);
      expect((await shelf(minaCookie))[0]?.readingStatus).toBe("finished");
      expect((await shelf(adminCookie))[0]?.readingStatus).toBe("reading");
      expect((await call("PUT", `/api/books/${id}/reading-status`, adminCookie, { status: "reading" })).status).toBe(404);
      expect(await stat(join(dataDir, "profiles", admin, "shared", id, "reading-status.json")).catch(() => null)).toBeNull();

      expect(await json<BookDetail>(call("GET", `/api/books/${id}`, minaCookie))).toMatchObject({ title: "No Longer Human", sharedBy: { name: "Arafat" } });
      expect((await call("GET", `/api/books/${id}/chapters/c1`, minaCookie)).status).toBe(200);
      // She reads it here; the owner's PDF file stays with the owner.
      expect((await call("GET", `/api/books/${id}/pdf`, minaCookie)).status).toBe(403);

      // Her place and her notes are hers: the owner's copy of the book is not touched.
      expect((await call("PUT", `/api/books/${id}/progress`, minaCookie, { chapterId: "c1", blockId: "c1-b0", offset: 4 })).status).toBe(200);
      expect((await call("PUT", `/api/books/${id}/notes/n1`, minaCookie, { note: note("n1"), before: null })).status).toBe(204);
      expect((await shelf(minaCookie))[0]?.progress).toMatchObject({ chapterId: "c1", blockId: "c1-b0", offset: 4 });
      expect((await shelf(minaCookie))[0]?.readingStatus).toBe("finished");
      expect(await json<Note[]>(call("GET", `/api/books/${id}/notes`, minaCookie))).toEqual([note("n1")]);
      expect((await shelf(adminCookie))[0]?.progress).toBeNull();
      expect(await json<Note[]>(call("GET", `/api/books/${bookId}/notes`, adminCookie))).toEqual([]);

      // Read only: she can neither change the book nor pass it on.
      const rename = await call("PATCH", `/api/books/${id}`, minaCookie, { title: "Mine now" });
      expect(rename.status).toBe(403);
      expect(await json<ApiError>(rename)).toMatchObject({ error: "shared_read_only", message: expect.stringContaining("Arafat") });
      expect((await share(minaCookie, id, admin)).status).toBe(403);

      expect(await json<BookShare[]>(call("GET", `/api/books/${bookId}/shares`, adminCookie))).toEqual([
        { profile: expect.objectContaining({ id: mina.id, name: "Mina" }), sharedAt: expect.any(String) },
      ]);

      expect((await unshare(adminCookie, bookId, mina.id)).status).toBe(204);
      expect(await shelf(minaCookie)).toEqual([]);
      expect((await call("GET", `/api/books/${id}`, minaCookie)).status).toBe(404);
      expect((await call("GET", `/api/books/${id}/chapters/c1`, minaCookie)).status).toBe(404);

      // Shared again, she finds her place and her notes where she left them.
      await share(adminCookie, bookId, mina.id);
      expect((await shelf(minaCookie))[0]?.progress).toMatchObject({ blockId: "c1-b0", offset: 4 });
      expect((await shelf(minaCookie))[0]?.readingStatus).toBe("finished");
      expect(await json<Note[]>(call("GET", `/api/books/${id}/notes`, minaCookie))).toEqual([note("n1")]);
    });

    it("should let the reader take a shared book off their shelf, and share only one's own books with someone else who exists", async () => {
      const adminCookie = await signIn(admin, PASSKEY);
      const mina = await addProfile(adminCookie, "Mina", "246810");
      const zed = await addProfile(adminCookie, "Zed", "135790");
      const minaCookie = await signIn(mina.id, "246810");
      const zedCookie = await signIn(zed.id, "135790");
      const bookId = await upload(adminCookie, "No Longer Human");
      await share(adminCookie, bookId, mina.id);
      const id = (await shelf(minaCookie))[0]!.id;

      // Shared with Mina, not with Zed: to him the book is not there.
      expect((await call("GET", `/api/books/${id}`, zedCookie)).status).toBe(404);
      expect((await call("GET", `/api/books/${id}/pdf`, zedCookie)).status).toBe(404);
      expect((await share(minaCookie, bookId, zed.id)).status).toBe(404);

      const self = await share(adminCookie, bookId, admin);
      expect(self.status).toBe(400);
      expect(await json<ApiError>(self)).toMatchObject({ error: "invalid_recipient" });
      expect((await share(adminCookie, bookId, "nobody-123456")).status).toBe(404);
      expect((await share(adminCookie, "no-such-book-12345678", zed.id)).status).toBe(404);

      expect((await call("DELETE", `/api/books/${id}`, minaCookie)).status).toBe(204);
      expect(await shelf(minaCookie)).toEqual([]);
      expect(await titles(adminCookie)).toEqual(["No Longer Human"]);
      expect(await json<BookShare[]>(call("GET", `/api/books/${bookId}/shares`, adminCookie))).toEqual([]);
    });

    it("should explain a passage of a shared book, keeping the answers with the reader who asked", async () => {
      const adminCookie = await signIn(admin, PASSKEY);
      const mina = await addProfile(adminCookie, "Mina", "246810");
      const minaCookie = await signIn(mina.id, "246810");
      const bookId = await upload(adminCookie, "No Longer Human");
      await share(adminCookie, bookId, mina.id);
      const id = (await shelf(minaCookie))[0]!.id;
      const ask = (cookie: string, book: string) =>
        call("POST", "/api/ai/explain", cookie, { bookId: book, chapterId: "c1", blockId: "c1-b0", selection: "text", mode: "word", lang: "bn" });

      const first = await ask(minaCookie, id);
      expect(first.status).toBe(200);
      expect(await first.text()).toContain("An answer.");
      expect(await (await ask(minaCookie, id)).text()).toContain('"cached":true');
      // The owner's own copy of the book has not been asked about: her answers are hers.
      expect(await (await ask(adminCookie, bookId)).text()).toContain('"cached":false');

      await unshare(adminCookie, bookId, mina.id);
      expect((await ask(minaCookie, id)).status).toBe(404);
    });

    it("should end a book's shares when its owner removes it, so adding the same PDF again shares nothing", async () => {
      const adminCookie = await signIn(admin, PASSKEY);
      const mina = await addProfile(adminCookie, "Mina", "246810");
      const minaCookie = await signIn(mina.id, "246810");
      const bookId = await upload(adminCookie, "No Longer Human");
      await share(adminCookie, bookId, mina.id);

      expect((await call("DELETE", `/api/books/${bookId}`, adminCookie)).status).toBe(204);
      expect(await shelf(minaCookie)).toEqual([]);
      expect(await upload(adminCookie, "No Longer Human")).toBe(bookId);
      expect(await shelf(minaCookie)).toEqual([]);

      // A removed profile takes its shares with it, both ways.
      await share(adminCookie, bookId, mina.id);
      expect((await call("DELETE", `/api/admin/profiles/${mina.id}`, adminCookie)).status).toBe(204);
      expect(await json<BookShare[]>(call("GET", `/api/books/${bookId}/shares`, adminCookie))).toEqual([]);
    });

    it("should show a shelf again without asking the store, with the owner's changes and the reader's own place", async () => {
      const calls: string[] = [];
      await start({ store: counted(createLocalStore(dataDir), calls) });
      const adminCookie = await signIn(admin, PASSKEY);
      const mina = await addProfile(adminCookie, "Mina", "246810");
      const minaCookie = await signIn(mina.id, "246810");
      await upload(minaCookie, "Mina's Book");
      const bookId = await upload(adminCookie, "No Longer Human");
      await share(adminCookie, bookId, mina.id);
      const places = async () => (await shelf(minaCookie)).map((book) => [book.title, book.progress?.blockId ?? null]);
      expect(await places()).toEqual([["No Longer Human", null], ["Mina's Book", null]]);
      const id = (await shelf(minaCookie))[0]!.id;

      calls.length = 0;
      expect(await places()).toEqual([["No Longer Human", null], ["Mina's Book", null]]);
      expect(await json<BookDetail>(call("GET", `/api/books/${id}`, minaCookie))).toMatchObject({ title: "No Longer Human" });
      expect(calls).toEqual([]);

      expect((await call("PUT", `/api/books/${id}/progress`, minaCookie, { chapterId: "c1", blockId: "c1-b0" })).status).toBe(200);
      expect((await call("PATCH", `/api/books/${bookId}`, adminCookie, { title: "Ningen Shikkaku" })).status).toBe(200);
      expect(await places()).toEqual([["Ningen Shikkaku", "c1-b0"], ["Mina's Book", null]]);

      // Removed by its owner and shared again, it comes back without the place she had in it.
      expect((await call("DELETE", `/api/books/${bookId}`, adminCookie)).status).toBe(204);
      expect(await upload(adminCookie, "No Longer Human")).toBe(bookId);
      await share(adminCookie, bookId, mina.id);
      expect(await places()).toEqual([["No Longer Human", null], ["Mina's Book", null]]);

      // Started again, her shelf reads her place just before she saves one, and gets its answer only after the save.
      let answered = () => {};
      let release = () => {};
      const readBeforeSave = new Promise<void>((resolve) => (answered = resolve));
      const saved = new Promise<void>((resolve) => (release = resolve));
      let holding = true;
      const local = createLocalStore(dataDir);
      await start({
        store: {
          ...local,
          read: async (key) => {
            const data = await local.read(key);
            if (holding && key.endsWith("/progress.json")) {
              holding = false;
              answered();
              await saved;
            }
            return data;
          },
        },
      });
      const listing = places();
      await readBeforeSave;
      expect((await call("PUT", `/api/books/${id}/progress`, minaCookie, { chapterId: "c1", blockId: "c1-b0" })).status).toBe(200);
      release();
      expect(await listing).toEqual([["No Longer Human", null], ["Mina's Book", null]]);
      expect(await places()).toEqual([["No Longer Human", "c1-b0"], ["Mina's Book", null]]);
    });

    it("should list what each reader shares and is shared, and show the admin every share with a way to stop it", async () => {
      const adminCookie = await signIn(admin, PASSKEY);
      const mina = await addProfile(adminCookie, "Mina", "246810");
      const minaCookie = await signIn(mina.id, "246810");
      const hers = await upload(minaCookie, "Mina's Book");
      const mine = await upload(adminCookie, "No Longer Human");
      await share(minaCookie, hers, admin);
      await share(adminCookie, mine, mina.id);

      const overview = await json<SharingOverview>(call("GET", "/api/shares", minaCookie));
      expect(overview.given).toEqual([{ bookId: hers, title: "Mina's Book", author: null, hasCover: false, with: [{ profile: expect.objectContaining({ name: "Arafat" }), sharedAt: expect.any(String) }] }]);
      expect(overview.received).toEqual([
        {
          bookId: expect.any(String),
          title: "No Longer Human",
          author: null,
          hasCover: false,
          from: expect.objectContaining({ name: "Arafat" }),
          sharedAt: expect.any(String),
        },
      ]);

      const all = await json<AdminShare[]>(call("GET", "/api/admin/shares", adminCookie));
      expect(all.map((one) => [one.owner.name, one.title, one.recipient.name]).sort()).toEqual([
        ["Arafat", "No Longer Human", "Mina"],
        ["Mina", "Mina's Book", "Arafat"],
      ]);
      expect((await call("GET", "/api/admin/shares", minaCookie)).status).toBe(403);

      expect((await call("DELETE", `/api/admin/shares/${mina.id}/${hers}/${admin}`, adminCookie)).status).toBe(204);
      expect((await shelf(adminCookie)).map((b) => b.title)).toEqual(["No Longer Human"]);
      expect((await call("DELETE", `/api/admin/shares/${mina.id}/${hers}/${admin}`, adminCookie)).status).toBe(404);
    });

    it("should tell the owner and the reader when the owner's cover changed, so neither keeps the old one for a day", async () => {
      const adminCookie = await signIn(admin, PASSKEY);
      const mina = await addProfile(adminCookie, "Mina", "246810");
      const minaCookie = await signIn(mina.id, "246810");
      const bookId = await upload(adminCookie, "No Longer Human");
      await share(adminCookie, bookId, mina.id);
      const before = await json<SharingOverview>(call("GET", "/api/shares", adminCookie));
      expect(before.given[0]).not.toHaveProperty("coverAt");

      const form = new FormData();
      form.set("file", new File([await png(600, 900)], "cover.png", { type: "image/png" }));
      expect((await call("PUT", `/api/books/${bookId}/cover`, adminCookie, form)).status).toBe(200);

      const given = (await json<SharingOverview>(call("GET", "/api/shares", adminCookie))).given[0];
      const received = (await json<SharingOverview>(call("GET", "/api/shares", minaCookie))).received[0];
      expect(given?.coverAt).toEqual(expect.any(String));
      expect(received?.coverAt).toBe(given?.coverAt);
      expect([given?.hasCover, received?.hasCover]).toEqual([true, true]);
    });

    describe("friends' highlights", () => {
      const highlight = (id: string, quote: string, offset: number): Note => ({ id, chapterId: "c1", blockId: "c1-b0", quote, lang: "bn", mode: "highlight", color: "pink", offset });
      const keep = async (cookie: string, bookId: string, kept: Note) =>
        expect((await call("PUT", `/api/books/${bookId}/notes/${kept.id}`, cookie, { note: kept, before: null })).status).toBe(204);
      const ask = (cookie: string, bookId: string, headers?: Record<string, string>) => call("GET", `/api/books/${bookId}/friends`, cookie, undefined, headers);
      const choose = (cookie: string, bookId: string, friendId: string, choice: unknown) => call("PUT", `/api/books/${bookId}/friends/${friendId}`, cookie, choice);
      async function chosen(cookie: string, bookId: string, friendId: string, choice: { showing?: boolean; looking?: boolean }): Promise<Friend> {
        const response = await choose(cookie, bookId, friendId, choice);
        expect(response.status).toBe(200);
        return json<Friend>(response);
      }
      const friendsOf = async (cookie: string, bookId: string): Promise<Friend[]> => {
        const response = await ask(cookie, bookId);
        expect(response.status).toBe(200);
        return json<Friend[]>(response);
      };
      const HUMAN = { chapterId: "c1", blockId: "c1-b0", start: 10, end: 15, text: "Human" };

      /** The admin shares a book with Mina, who highlights "Human" in it; nobody has said yes to anything. */
      async function shareWithMina() {
        const adminCookie = await signIn(admin, PASSKEY);
        const mina = await addProfile(adminCookie, "Mina", "246810");
        const minaCookie = await signIn(mina.id, "246810");
        const bookId = await upload(adminCookie, "No Longer Human");
        await share(adminCookie, bookId, mina.id);
        const id = (await shelf(minaCookie))[0]!.id;
        await keep(minaCookie, id, highlight("h1", "Human", 10));
        return { adminCookie, mina, minaCookie, bookId, id };
      }

      it("should show them only while the one says yes and the other wants to see them, and to nobody else who is signed in", async () => {
        const { adminCookie, mina, minaCookie, bookId, id } = await shareWithMina();
        const nothing = { showing: false, looking: false, shown: false, marks: [] };
        expect(await friendsOf(adminCookie, bookId)).toEqual([{ profile: expect.objectContaining({ id: mina.id, name: "Mina" }), ...nothing }]);
        expect(await friendsOf(minaCookie, id)).toEqual([{ profile: expect.objectContaining({ id: admin, name: "Arafat" }), ...nothing }]);

        // Wanting to see them is not enough, and neither is the yes alone.
        expect(await chosen(adminCookie, bookId, mina.id, { looking: true })).toMatchObject({ looking: true, shown: false, marks: [] });
        expect(await chosen(minaCookie, id, admin, { showing: true })).toMatchObject({ showing: true, looking: false, shown: false, marks: [] });
        const seen = await ask(adminCookie, bookId);
        expect(await json<Friend[]>(seen)).toMatchObject([{ showing: false, looking: true, shown: true, marks: [HUMAN] }]);
        expect(seen.headers.get("cache-control")).toBe("no-store");
        // She sees nothing of the owner's: that takes the owner's own yes.
        expect(await chosen(minaCookie, id, admin, { looking: true })).toMatchObject({ shown: false, marks: [] });

        expect((await ask("", bookId)).status).toBe(401);
        expect((await ask(adminCookie, bookId, { "x-deepread-reader": mina.id })).status).toBe(409);

        await chosen(minaCookie, id, admin, { showing: false });
        expect(await friendsOf(adminCookie, bookId)).toMatchObject([{ looking: true, shown: false, marks: [] }]);
      });

      it("should refuse the admin who reads as someone, to look as well as to say yes for them, and only there", async () => {
        const { adminCookie, mina, minaCookie, id } = await shareWithMina();
        await chosen(minaCookie, id, admin, { looking: true });
        const asMina = cookieFrom(await call("POST", `/api/admin/impersonate/${mina.id}`, adminCookie));
        for (const refused of [await ask(asMina, id), await choose(asMina, id, admin, { showing: true })]) {
          expect(refused.status).toBe(403);
          expect(await json<ApiError>(refused)).toMatchObject({ error: "highlights_private" });
        }
        expect(await friendsOf(minaCookie, id)).toMatchObject([{ showing: false }]);
        for (const path of [`/api/books/${id}/notes`, "/api/words", "/api/shares"]) expect((await call("GET", path, asMina)).status).toBe(200);
      });

      it("should be between the owner and each friend alone, never between two friends or with someone the book is not shared with", async () => {
        const { adminCookie, mina, minaCookie, bookId, id } = await shareWithMina();
        const tara = await addProfile(adminCookie, "Tara", "135791");
        const taraCookie = await signIn(tara.id, "135791");
        expect((await choose(adminCookie, bookId, tara.id, { showing: true })).status).toBe(404);
        expect((await ask(taraCookie, id)).status).toBe(404);

        await share(adminCookie, bookId, tara.id);
        await chosen(taraCookie, id, admin, { showing: true });
        await chosen(minaCookie, id, admin, { looking: true });
        // Mina is not told that Tara reads it too, and an id she guessed is answered like one that does not exist.
        expect((await friendsOf(minaCookie, id)).map(({ profile }) => profile.id)).toEqual([admin]);
        const [guessed, unknown] = [await choose(minaCookie, id, tara.id, { looking: true }), await choose(minaCookie, id, "nobody-123456", { looking: true })];
        expect([guessed.status, unknown.status]).toEqual([404, 404]);
        expect(await guessed.text()).toBe(await unknown.text());

        const alone = await upload(adminCookie, "Not Shared");
        expect(await friendsOf(adminCookie, alone)).toEqual([]);
      });

      it("should take a yes from the reader alone, for themself alone", async () => {
        const { adminCookie, mina, minaCookie, bookId, id } = await shareWithMina();
        await chosen(adminCookie, bookId, mina.id, { looking: true, showing: true });
        expect(await friendsOf(minaCookie, id)).toMatchObject([{ showing: false, looking: false, shown: true, marks: [] }]);
        for (const body of [{ showing: true, profileId: mina.id }, { shown: true }, { showing: "yes" }, {}]) {
          expect((await choose(adminCookie, bookId, mina.id, body)).status).toBe(400);
        }
        expect(await friendsOf(adminCookie, bookId)).toMatchObject([{ shown: false, marks: [] }]);
      });

      it("should end the yes with the share, so that Undo brings back the book and not the yes, and take nothing damaged for a yes", async () => {
        const { adminCookie, mina, minaCookie, bookId, id } = await shareWithMina();
        await chosen(adminCookie, bookId, mina.id, { looking: true });
        await chosen(minaCookie, id, admin, { showing: true });
        const { sharedAt } = (await json<BookShare[]>(call("GET", `/api/books/${bookId}/shares`, adminCookie)))[0]!;
        await unshare(adminCookie, bookId, mina.id);
        expect(await friendsOf(adminCookie, bookId)).toEqual([]);
        expect((await ask(minaCookie, id)).status).toBe(404);
        expect((await choose(minaCookie, id, admin, { showing: true })).status).toBe(404);

        await share(adminCookie, bookId, mina.id);
        expect((await json<BookShare[]>(call("GET", `/api/books/${bookId}/shares`, adminCookie)))[0]!.sharedAt).toBe(sharedAt);
        expect(await friendsOf(adminCookie, bookId)).toMatchObject([{ showing: false, looking: false, shown: false, marks: [] }]);

        await chosen(adminCookie, bookId, mina.id, { looking: true });
        const file = join(dataDir, "shares.json");
        const { shares } = JSON.parse(await readFile(file, "utf8")) as { shares: object[] };
        await writeFile(file, JSON.stringify({ shares: shares.map((each) => ({ ...each, showing: mina.id })) }));
        await start();
        expect(await friendsOf(adminCookie, bookId)).toMatchObject([{ looking: true, shown: false, marks: [] }]);
        expect((await shelf(minaCookie)).map((each) => each.id)).toEqual([id]);
      });

      it("should send nothing when the yes is taken back while the highlights are being read", async () => {
        const { adminCookie, mina, minaCookie, bookId, id } = await shareWithMina();
        await chosen(adminCookie, bookId, mina.id, { looking: true });
        await chosen(minaCookie, id, admin, { showing: true });
        const store = createLocalStore(dataDir);
        let takenBack = 0;
        await start({
          store: {
            ...store,
            async read(key) {
              const data = await store.read(key);
              if (key === `profiles/${mina.id}/shared/${id}/notes.json` && takenBack === 0) {
                takenBack = 1;
                takenBack = (await choose(minaCookie, id, admin, { showing: false })).status;
              }
              return data;
            },
          },
        });
        expect(await friendsOf(adminCookie, bookId)).toMatchObject([{ shown: false, marks: [] }]);
        expect(takenBack).toBe(200);
      });

      it("should send highlights only, as the book's own words, and nothing else a note says", async () => {
        const { adminCookie, mina, minaCookie, bookId, id } = await shareWithMina();
        await keep(minaCookie, id, highlight("h2", "text.\nmy private thought", 16));
        await keep(minaCookie, id, highlight("h3", "words that are not in the book", 0));
        await keep(minaCookie, id, highlight("h4", "Longer", 9));
        await keep(minaCookie, id, { ...note("n1"), quote: "No" } as Note);
        await keep(minaCookie, id, { id: "r1", chapterId: "c1", blockId: "c1-b0", quote: "Human", lang: "bn", mode: "reflection", offset: 10, text: "my private thought" });
        await keep(minaCookie, id, { id: "b1", chapterId: "c1", blockId: "c1-b0", quote: "Longer", lang: "bn", mode: "bookmark", offset: 3 });
        await chosen(adminCookie, bookId, mina.id, { looking: true });
        await chosen(minaCookie, id, admin, { showing: true });
        const body = await (await ask(adminCookie, bookId)).text();
        expect((JSON.parse(body) as Friend[])[0]!.marks).toEqual([HUMAN, { ...HUMAN, start: 16, end: 21, text: "text." }]);
        for (const kept of ["private", "not in the book", "pink", "h1"]) expect(body).not.toContain(kept);
      });

      it("should say nothing of a yes where the shares are listed, to the owner, the friend or the admin", async () => {
        const { adminCookie, mina, minaCookie, bookId, id } = await shareWithMina();
        await chosen(minaCookie, id, admin, { showing: true, looking: true });
        const person = { profile: expect.objectContaining({ id: mina.id }), sharedAt: expect.any(String) };
        expect(await json<BookShare[]>(call("GET", `/api/books/${bookId}/shares`, adminCookie))).toStrictEqual([person]);
        expect((await json<SharingOverview>(call("GET", "/api/shares", adminCookie))).given[0]!.with).toStrictEqual([person]);
        for (const [path, cookie] of [["/api/admin/shares", adminCookie], ["/api/shares", minaCookie], ["/api/books", minaCookie], [`/api/books/${id}`, minaCookie]] as const) {
          expect(await (await call("GET", path, cookie)).text()).not.toMatch(/"(?:showing|looking|shown)"/);
        }
      });
    });

    describe("pinning", () => {
      const pin = (cookie: string, id: string) => call("PUT", `/api/books/${id}/pin`, cookie);
      const unpin = (cookie: string, id: string) => call("DELETE", `/api/books/${id}/pin`, cookie);
      const pinnedAtOf = async (cookie: string, id: string) => (await shelf(cookie)).find((book) => book.id === id)?.pinnedAt;
      const pinsOf = async (profileId: string) =>
        JSON.parse(await readFile(join(dataDir, "profiles", profileId, "pins.json"), "utf8").catch(() => "{}")) as Record<string, string>;

      it("should let a reader pin a book shared with them as their own pin, which neither its owner nor another reader sees", async () => {
        const adminCookie = await signIn(admin, PASSKEY);
        const mina = await addProfile(adminCookie, "Mina", "246810");
        const zed = await addProfile(adminCookie, "Zed", "135790");
        const minaCookie = await signIn(mina.id, "246810");
        const zedCookie = await signIn(zed.id, "135790");
        const bookId = await upload(adminCookie, "No Longer Human");
        const unshared = await upload(adminCookie, "Not For Zed");
        await share(adminCookie, bookId, mina.id);
        await share(adminCookie, bookId, zed.id);
        await share(adminCookie, unshared, mina.id);
        const id = (await shelf(minaCookie)).find((book) => book.title === "No Longer Human")!.id;

        // The owner's pin is the owner's: it does not pin the book on their readers' shelves.
        const ownerPin = await json<{ pinnedAt: string }>(pin(adminCookie, bookId));
        expect(await pinnedAtOf(minaCookie, id)).toBeUndefined();
        expect(await json<BookDetail>(call("GET", `/api/books/${id}`, minaCookie))).not.toHaveProperty("pinnedAt");

        const response = await pin(minaCookie, id);
        expect(response.status).toBe(200);
        const { pinnedAt } = await json<{ pinnedAt: string }>(response);
        expect(await pinnedAtOf(minaCookie, id)).toBe(pinnedAt);
        expect(await json<BookDetail>(call("GET", `/api/books/${id}`, minaCookie))).toMatchObject({ pinnedAt });
        // Hers alone, kept in her own library's file under the shared id.
        expect(await pinsOf(mina.id)).toEqual({ [id]: pinnedAt });
        expect(await pinsOf(admin)).toEqual({ [bookId]: ownerPin.pinnedAt });
        expect(await pinnedAtOf(adminCookie, bookId)).toBe(ownerPin.pinnedAt);
        expect(await pinnedAtOf(zedCookie, id)).toBeUndefined();
        expect(await pinsOf(zed.id)).toEqual({});

        // Unpinning the owner's copy leaves hers; a book not shared with a reader is not on their shelf to pin.
        expect((await unpin(adminCookie, bookId)).status).toBe(204);
        expect(await pinnedAtOf(minaCookie, id)).toBe(pinnedAt);
        const notShared = `${admin}--${unshared}`;
        for (const send of [pin, unpin]) expect((await send(zedCookie, notShared)).status).toBe(404);
        expect((await pin(zedCookie, `nobody-123456--${bookId}`)).status).toBe(404);

        // The pin goes with her when DeepRead starts again, and comes off with unpin.
        await start();
        const again = await signIn(mina.id, "246810");
        expect(await pinnedAtOf(again, id)).toBe(pinnedAt);
        expect((await unpin(again, id)).status).toBe(204);
        expect(await pinnedAtOf(again, id)).toBeUndefined();
        expect(await pinsOf(mina.id)).toEqual({});
      });

      it("should hide the pin of a book whose share ended, bring it back if shared again, and clear it away at the next pin", async () => {
        const adminCookie = await signIn(admin, PASSKEY);
        const mina = await addProfile(adminCookie, "Mina", "246810");
        const minaCookie = await signIn(mina.id, "246810");
        const hers = await upload(minaCookie, "Mina's Book");
        const bookId = await upload(adminCookie, "No Longer Human");
        await share(adminCookie, bookId, mina.id);
        const id = (await shelf(minaCookie)).find((book) => book.sharedBy)!.id;
        const { pinnedAt } = await json<{ pinnedAt: string }>(pin(minaCookie, id));

        // Off the shelf, the book cannot be pinned or unpinned and shows no pin, but the pin is kept for a later share.
        expect((await unshare(adminCookie, bookId, mina.id)).status).toBe(204);
        expect((await shelf(minaCookie)).map((book) => book.pinnedAt)).toEqual([undefined]);
        expect((await pin(minaCookie, id)).status).toBe(404);
        expect((await unpin(minaCookie, id)).status).toBe(404);
        expect(await pinsOf(mina.id)).toEqual({ [id]: pinnedAt });
        await share(adminCookie, bookId, mina.id);
        expect(await pinnedAtOf(minaCookie, id)).toBe(pinnedAt);

        // The owner removes the book: its pin is no use to anyone, and the next pin she makes clears it away.
        expect((await call("DELETE", `/api/books/${bookId}`, adminCookie)).status).toBe(204);
        expect((await shelf(minaCookie)).map((book) => book.title)).toEqual(["Mina's Book"]);
        expect(await pinsOf(mina.id)).toEqual({ [id]: pinnedAt });
        const herAt = (await json<{ pinnedAt: string }>(pin(minaCookie, hers))).pinnedAt;
        expect(await pinsOf(mina.id)).toEqual({ [hers]: herAt });
        expect(await upload(adminCookie, "No Longer Human")).toBe(bookId);
        await share(adminCookie, bookId, mina.id);
        expect(await pinnedAtOf(minaCookie, id)).toBeUndefined();
      });
    });
  });
  describe("AI helpers, which the admin gives to readers one by one", () => {
    const KEY = "sk-or-v1-0123456789abcdef0123456789abcdef";
    const MODEL = "vendor/good-model";
    const MODELS = { data: [{ id: MODEL, name: "Vendor: Good", context_length: 8000, pricing: { prompt: "0.000001", completion: "0.000002" } }] };
    /** A second service, with a key and a model of its own. */
    const LAB = { name: "Second Lab", baseUrl: "https://api.second.example/v1", apiKey: "second-0123456789" };
    const LAB_MODEL = "second-brain-9b";
    const LAB_BIG = "second-big-70b";
    const LAB_PRIVATE = "second-private-1b";
    let requests: Array<{ url: string; authorization: string | undefined }>;
    /** The model of each question, in order. */
    let asked: unknown[] = [];

    /** Claude Code on this server answers "answer from claude"; the API model answers "A helpful answer.", over a faked network. */
    async function startServer({ claude = true, env = {}, status = 200 }: { claude?: boolean; env?: Record<string, string>; status?: number } = {}): Promise<void> {
      const encoder = new TextEncoder();
      const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        requests.push({ url: String(url), authorization: headers.Authorization });
        if (String(url) === `${LAB.baseUrl}/models`) return Response.json({ data: [{ id: LAB_MODEL }, { id: LAB_BIG }, { id: LAB_PRIVATE }] });
        if (String(url).endsWith("/models")) return new Response(JSON.stringify(MODELS));
        if (String(url).endsWith("/key")) return new Response(JSON.stringify({ data: { usage: 0.1, limit: 2 } }));
        asked.push((JSON.parse(String(init?.body)) as { model: unknown }).model);
        // Ask wants its answer between marks, and says so in its rules.
        const content = String(init?.body).includes("<answer>") ? "<answer>A helpful answer.</answer>" : "A helpful answer.";
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`));
            controller.close();
          },
        });
        return new Response(stream, { status });
      }) as typeof fetch;
      const openrouter = createOpenRouter({ dataDir, env, fetch: fetcher });
      const llm = createAi({
        dataDir,
        installed: async (bin) => bin === "claude" && claude,
        create: () => ({
          async *streamText() {
            yield "answer from claude";
          },
          model: () => "claude-model",
          close() {},
        }),
        openrouter,
      });
      await llm.status();
      await start({ ai: { llm, openrouter } });
      admin = (await json<PublicProfile[]>(call("GET", "/api/profiles")))[0]!.id;
    }

    let selections = 0;
    /** A question never asked before, so the answer is the helper's and not one kept from an earlier question. */
    const explain = async (cookie: string, bookId: string) =>
      (
        await call("POST", "/api/ai/explain", cookie, {
          bookId,
          chapterId: "c1",
          blockId: "c1-b0",
          selection: `word ${(selections += 1)}`,
          mode: "word",
          lang: "bn",
        })
      ).text();
    const answers = () => requests.filter((r) => r.url.endsWith("/chat/completions"));
    const share = (cookie: string, profileId: string, service: string) => call("PUT", `/api/admin/profiles/${profileId}/services/${service}`, cookie);
    const profileOf = async (cookie: string, id: string) => (await json<AdminProfile[]>(call("GET", "/api/admin/profiles", cookie))).find((one) => one.id === id);
    /** Adds the second service with its model on offer, and says which id it got. */
    async function addLab(cookie: string): Promise<string> {
      const { services } = await json<OpenRouterAdminView>(call("POST", "/api/admin/openrouter/services", cookie, LAB));
      const id = services.find((one) => one.name === LAB.name)!.id;
      expect((await call("PUT", `/api/admin/openrouter/services/${id}`, cookie, { models: [{ id: LAB_MODEL, offered: true }] })).status).toBe(200);
      return id;
    }
    const providers = (cookie: string) => json<AiStatus>(call("GET", "/api/ai/providers", cookie));
    const stateOf = (status: AiStatus) => Object.fromEntries(status.providers.map((p) => [p.id, `${p.installed ? "on" : "off"}${p.allowed ? " yours" : ""}${p.requested ? " asked" : ""}`]));

    beforeEach(() => {
      requests = [];
    });

    it("should let only the admin see and set the key, the model and the daily limit, and never send the key back", async () => {
      await startServer({ claude: false });
      const adminCookie = await signIn(admin, PASSKEY);
      const mina = await addProfile(adminCookie, "Mina", "246810");
      const minaCookie = await signIn(mina.id, "246810");

      expect(await json<unknown>(call("GET", "/api/admin/openrouter", adminCookie))).toMatchObject({
        keySet: false,
        keySource: null,
        keyHint: null,
        model: null,
        modelSource: null,
        dailyLimit: 100,
        usedToday: {},
        baseUrl: "https://openrouter.ai/api/v1",
        baseUrlSource: null,
        active: null,
      });
      for (const [method, path, body] of [
        ["GET", "/api/admin/openrouter"],
        ["PUT", "/api/admin/openrouter", { apiKey: KEY }],
        ["POST", "/api/admin/openrouter/test"],
        ["GET", "/api/admin/openrouter/models"],
        ["POST", "/api/admin/openrouter/services", { name: "Mine", baseUrl: "https://api.example.com/v1" }],
        ["PUT", "/api/admin/openrouter/services/main", { name: "Mine" }],
        ["DELETE", "/api/admin/openrouter/services/main"],
        ["PUT", "/api/admin/openrouter/usual", { id: `main:${MODEL}` }],
      ] as Array<[string, string, unknown?]>) {
        const refused = await call(method, path, minaCookie, body);
        expect(refused.status).toBe(403);
        expect(await refused.json()).toMatchObject({ error: "admin_only" });
      }

      const badKey = await call("PUT", "/api/admin/openrouter", adminCookie, { apiKey: "not a key" });
      expect(badKey.status).toBe(400);
      expect(await json<ApiError>(badKey)).toMatchObject({ error: "invalid_key" });
      const unknown = await call("PUT", "/api/admin/openrouter", adminCookie, { model: "nvidia/nvfp4" });
      expect(unknown.status).toBe(400);
      expect(await json<ApiError>(unknown)).toMatchObject({ error: "unknown_model", message: expect.stringContaining("nvidia/nvfp4") });
      expect(await json<ApiError>(call("PUT", "/api/admin/openrouter", adminCookie, { dailyLimit: -1 }))).toMatchObject({ error: "invalid_limit" });
      expect(await json<ApiError>(call("PUT", "/api/admin/openrouter", adminCookie, { baseUrl: "ftp://models.example" }))).toMatchObject({ error: "invalid_url" });
      expect((await call("PUT", "/api/admin/openrouter", adminCookie, { baseUrl: 42 })).status).toBe(400);
      expect((await call("PUT", "/api/admin/openrouter", adminCookie, {})).status).toBe(400);

      const saved = await call("PUT", "/api/admin/openrouter", adminCookie, { apiKey: KEY, model: MODEL, dailyLimit: 40 });
      expect(saved.status).toBe(200);
      const view = await saved.text();
      expect(view).not.toContain(KEY);
      // Nothing else on this server can answer, so the API model is what answers for the admin now.
      expect(JSON.parse(view)).toMatchObject({
        keySet: true,
        keySource: "admin",
        keyHint: "cdef",
        model: MODEL,
        modelSource: "admin",
        dailyLimit: 40,
        usedToday: {},
        baseUrl: "https://openrouter.ai/api/v1",
        baseUrlSource: null,
        active: "openrouter",
        balance: { used: 0.1, limit: 2 },
      });
      expect(await json<unknown[]>(call("GET", "/api/admin/openrouter/models", adminCookie))).toEqual([
        { id: MODEL, name: "Vendor: Good", free: false, promptPerMillion: 1, completionPerMillion: 2 },
      ]);
      expect(await json<unknown>(call("POST", "/api/admin/openrouter/test", adminCookie))).toMatchObject({ ok: true, model: MODEL, balance: { used: 0.1, limit: 2 } });
      // The helper list every reader sees names the model, never the key.
      expect(await (await call("GET", "/api/ai/providers", minaCookie)).text()).not.toContain(KEY);
    });

    it("should give a reader a helper only when the admin does: they ask, the admin answers, they use it and pick among theirs", async () => {
      await startServer({ env: { OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL } });
      const adminCookie = await signIn(admin, PASSKEY);
      const mina = await addProfile(adminCookie, "Mina", "246810");
      const minaCookie = await signIn(mina.id, "246810");
      const bookId = await upload(minaCookie, "Mina's Book");

      // On this server Claude Code is installed and Codex is not, and the admin has set up an API key. The admin sees all of it;
      // Mina sees the same three, none of them hers yet.
      expect(stateOf(await providers(adminCookie))).toEqual({ claude: "on yours", codex: "off yours", openrouter: "on yours" });
      // The helpers are Arafat's, and Mina is told whose.
      expect(await providers(minaCookie)).toMatchObject({ active: null, owner: "Arafat" });
      expect(stateOf(await providers(minaCookie))).toEqual({ claude: "on", codex: "off", openrouter: "on" });
      expect(await explain(minaCookie, bookId)).toContain("ask the admin for one");
      expect(requests).toEqual([]);

      // She cannot take one, nor ask for what the server lacks.
      expect((await call("PUT", "/api/ai/provider", minaCookie, { id: "claude" })).status).toBe(403);
      expect(await json<ApiError>(call("POST", "/api/ai/request", minaCookie, { id: "codex" }))).toMatchObject({ error: "ai_not_installed" });
      expect((await call("POST", "/api/ai/request", minaCookie, { id: "nope" })).status).toBe(400);

      // She can ask for one that is there, and asking twice changes nothing.
      expect(stateOf(await json<AiStatus>(call("POST", "/api/ai/request", minaCookie, { id: "claude" })))).toEqual({ claude: "on asked", codex: "off", openrouter: "on" });
      await call("POST", "/api/ai/request", minaCookie, { id: "claude" });
      const asked = (await json<AdminProfile[]>(call("GET", "/api/admin/profiles", adminCookie))).find((p) => p.id === mina.id);
      expect(asked).toMatchObject({ ai: [], aiRequested: ["claude"] });

      // The rules for the grant itself.
      expect(await json<ApiError>(call("PATCH", `/api/admin/profiles/${mina.id}`, adminCookie, { ai: ["bogus"] }))).toMatchObject({ error: "invalid_ai" });
      expect(await json<ApiError>(call("PATCH", `/api/admin/profiles/${admin}`, adminCookie, { ai: ["claude"] }))).toMatchObject({ error: "admin_ai" });

      // The admin gives her Claude Code and the API model. The request is answered, and Claude Code is first.
      // The API model comes with a service, so the list alone cannot give it.
      const both = { ai: ["openrouter", "claude"] };
      expect(await json<ApiError>(call("PATCH", `/api/admin/profiles/${mina.id}`, adminCookie, both))).toMatchObject({ error: "choose_service" });
      expect(await json<AdminProfile>(share(adminCookie, mina.id, "main"))).toMatchObject({ ai: ["openrouter"], aiServices: ["main"], aiRequested: ["claude"] });
      const given = await json<AdminProfile>(call("PATCH", `/api/admin/profiles/${mina.id}`, adminCookie, both));
      expect(given).toMatchObject({ ai: ["claude", "openrouter"], aiServices: ["main"], aiRequested: [] });
      expect(await providers(minaCookie)).toMatchObject({ active: "claude" });
      expect(stateOf(await providers(minaCookie))).toEqual({ claude: "on yours", codex: "off", openrouter: "on yours" });
      expect(await explain(minaCookie, bookId)).toContain("answer from claude");

      // She picks the API model, which answers through the admin's key, and the pick stays.
      expect(await json<AiStatus>(call("PUT", "/api/ai/provider", minaCookie, { id: "openrouter" }))).toMatchObject({ active: "openrouter" });
      expect(await explain(minaCookie, bookId)).toContain("A helpful answer.");
      expect(requests.filter((r) => r.url.endsWith("/chat/completions")).map((r) => r.authorization)).toEqual([`Bearer ${KEY}`]);
      expect(await providers(minaCookie)).toMatchObject({ active: "openrouter" });

      // The admin takes the API model back: her pick and the service go with it, and she can no longer choose it.
      expect(await json<AdminProfile>(call("PATCH", `/api/admin/profiles/${mina.id}`, adminCookie, { ai: ["claude"] }))).toMatchObject({ ai: ["claude"], aiServices: [] });
      expect(await providers(minaCookie)).toMatchObject({ active: "claude" });
      expect((await call("PUT", "/api/ai/provider", minaCookie, { id: "openrouter" })).status).toBe(403);

      // Taking everything back leaves her where she began; a request can be turned down without giving anything.
      await call("PATCH", `/api/admin/profiles/${mina.id}`, adminCookie, { ai: [] });
      expect(await explain(minaCookie, bookId)).toContain("ask the admin for one");
      await call("POST", "/api/ai/request", minaCookie, { id: "claude" });
      const dismissed = await json<AdminProfile>(call("PATCH", `/api/admin/profiles/${mina.id}`, adminCookie, { aiDismiss: ["claude"] }));
      expect(dismissed).toMatchObject({ ai: [], aiRequested: [] });
      expect(stateOf(await providers(minaCookie))).toEqual({ claude: "on", codex: "off", openrouter: "on" });
    });

    it("should list what readers asked for, oldest first, and let the admin approve each at once or turn it down", async () => {
      await startServer({ env: { OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL } });
      const adminCookie = await signIn(admin, PASSKEY);
      const mina = await addProfile(adminCookie, "Mina", "246810");
      const sam = await addProfile(adminCookie, "Sam", "135790");
      const minaCookie = await signIn(mina.id, "246810");
      const samCookie = await signIn(sam.id, "135790");
      const bookId = await upload(minaCookie, "Mina's Book");
      const ask = (cookie: string, id: string) => call("POST", "/api/ai/request", cookie, { id });

      expect(await json<unknown[]>(call("GET", "/api/admin/ai-requests", adminCookie))).toEqual([]);
      await ask(minaCookie, "claude");
      await ask(minaCookie, "openrouter");
      await ask(samCookie, "claude");
      const waiting = await json<AiRequest[]>(call("GET", "/api/admin/ai-requests", adminCookie));
      expect(waiting.map((r) => [r.profile.name, r.helper])).toEqual([["Mina", "claude"], ["Mina", "openrouter"], ["Sam", "claude"]]);
      expect(waiting.map((r) => r.requestedAt)).toEqual([...waiting.map((r) => r.requestedAt)].sort());
      expect(new Date(waiting[0]!.requestedAt).getTime()).not.toBeNaN();

      // Only the admin sees and answers them.
      for (const [method, path] of [
        ["GET", "/api/admin/ai-requests"],
        ["POST", `/api/admin/ai-requests/${mina.id}/claude/approve`],
        ["DELETE", `/api/admin/ai-requests/${mina.id}/claude`],
      ] as const) {
        expect((await call(method, path, minaCookie)).status).toBe(403);
      }

      // Two approvals made at the same moment both stand: neither overwrites the other.
      const both = await Promise.all([
        call("POST", `/api/admin/ai-requests/${mina.id}/claude/approve`, adminCookie),
        call("POST", `/api/admin/ai-requests/${mina.id}/openrouter/approve`, adminCookie, { services: ["main"] }),
      ]);
      expect(both.map((r) => r.status)).toEqual([200, 200]);
      expect((await json<AdminProfile[]>(call("GET", "/api/admin/profiles", adminCookie))).find((p) => p.id === mina.id)).toMatchObject({
        ai: ["claude", "openrouter"],
        aiRequested: [],
      });
      expect(await explain(minaCookie, bookId)).toContain("answer from claude");
      // Approving again changes nothing, and what is left is Sam's.
      expect((await call("POST", `/api/admin/ai-requests/${mina.id}/claude/approve`, adminCookie)).status).toBe(200);
      expect((await json<AiRequest[]>(call("GET", "/api/admin/ai-requests", adminCookie))).map((r) => [r.profile.name, r.helper])).toEqual([["Sam", "claude"]]);

      // Not now: the request goes, nothing is given, and Sam sees it as his to ask for again.
      const turnedDown = await call("DELETE", `/api/admin/ai-requests/${sam.id}/claude`, adminCookie);
      expect(await turnedDown.json()).toMatchObject({ ai: [], aiRequested: [] });
      expect(await json<unknown[]>(call("GET", "/api/admin/ai-requests", adminCookie))).toEqual([]);
      expect(stateOf(await providers(samCookie))).toMatchObject({ claude: "on" });
    });

    it("should refuse to approve a helper this server does not have, or one that does not exist, or for a profile that is not there", async () => {
      await startServer({ env: {} });
      const adminCookie = await signIn(admin, PASSKEY);
      const mina = await addProfile(adminCookie, "Mina", "246810");
      const approve = (profileId: string, helper: string) => call("POST", `/api/admin/ai-requests/${profileId}/${helper}/approve`, adminCookie);

      // No key and model are set, so the API model cannot answer anyone yet; Codex is not installed (only Claude Code is).
      const notSet = await approve(mina.id, "openrouter");
      expect(notSet.status).toBe(409);
      expect(await json<ApiError>(notSet)).toMatchObject({ error: "ai_not_installed", message: expect.stringContaining("API Model") });
      expect((await approve(mina.id, "codex")).status).toBe(409);
      expect((await approve(mina.id, "nope")).status).toBe(400);
      expect((await approve("nobody-123456", "claude")).status).toBe(404);
      // The admin's own profile uses everything that works: there is nothing to approve.
      expect(await json<ApiError>(approve(admin, "claude"))).toMatchObject({ error: "admin_ai" });
      expect(await json<AdminProfile[]>(call("GET", "/api/admin/profiles", adminCookie))).toSatisfy((list: AdminProfile[]) => list.every((p) => p.ai.length === 0));
    });

    it("should tell a reader what to do when the API key is refused, and the admin why", async () => {
      await startServer({ claude: false, env: { OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL }, status: 401 });
      const adminCookie = await signIn(admin, PASSKEY);
      const mina = await addProfile(adminCookie, "Mina", "246810");
      await share(adminCookie, mina.id, "main");
      const minaCookie = await signIn(mina.id, "246810");

      const told = await explain(minaCookie, await upload(minaCookie, "Mina's Book"));
      expect(told).toContain("The AI helper is not working right now. Ask the admin. Reading and listening work without it.");
      expect(told).not.toContain("API key");
      expect(await explain(adminCookie, await upload(adminCookie, "Admin's Book"))).toContain("The API key was refused. The admin can replace it on the admin page.");
    });

    it("should hold a reader to the daily number of requests the admin set for the API model, and say when it starts again", async () => {
      await startServer({ claude: false, env: { OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL, OPENROUTER_DAILY_LIMIT: "2" } });
      const adminCookie = await signIn(admin, PASSKEY);
      const mina = await addProfile(adminCookie, "Mina", "246810");
      await share(adminCookie, mina.id, "main");
      const minaCookie = await signIn(mina.id, "246810");
      const bookId = await upload(minaCookie, "Mina's Book");

      expect(await explain(minaCookie, bookId)).toContain("A helpful answer.");
      expect(await explain(minaCookie, bookId)).toContain("A helpful answer.");
      const over = await explain(minaCookie, bookId);
      expect(over).toContain("used today's 2 requests");
      expect(over).not.toContain("A helpful answer.");
      expect(requests.filter((r) => r.url.endsWith("/chat/completions"))).toHaveLength(2);
      expect((await json<{ usedToday: Record<string, number> }>(call("GET", "/api/admin/openrouter", adminCookie))).usedToday).toEqual({ [mina.id]: 2 });

      // The admin raises it, and she carries on.
      await call("PUT", "/api/admin/openrouter", adminCookie, { dailyLimit: 5 });
      expect(await explain(minaCookie, bookId)).toContain("A helpful answer.");
    });

    it("should hold one reader to the limit the admin gave them, leave the others at the one for all, and say which models they used", async () => {
      await startServer({ claude: false, env: { OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL, OPENROUTER_DAILY_LIMIT: "2" } });
      const adminCookie = await signIn(admin, PASSKEY);
      const mina = await addProfile(adminCookie, "Mina", "246810");
      const sam = await addProfile(adminCookie, "Sam", "135790");
      const limit = (id: string, aiDailyLimit: unknown) => call("PATCH", `/api/admin/profiles/${id}`, adminCookie, { aiDailyLimit });
      for (const { id } of [mina, sam]) await share(adminCookie, id, "main");
      expect(await json<AdminProfile>(limit(mina.id, 1))).toMatchObject({ id: mina.id, aiDailyLimit: 1 });
      for (const wrong of [-1, 1.5, "3", 100_001]) expect(await json<ApiError>(limit(mina.id, wrong))).toMatchObject({ error: "invalid_limit" });
      expect(await json<ApiError>(limit(admin, 5))).toMatchObject({ error: "admin_ai" });

      const [minaCookie, samCookie] = [await signIn(mina.id, "246810"), await signIn(sam.id, "135790")];
      const [minaBook, samBook] = [await upload(minaCookie, "Mina's Book"), await upload(samCookie, "Sam's Book")];
      expect(await explain(minaCookie, minaBook)).toContain("A helpful answer.");
      expect(await explain(minaCookie, minaBook)).toContain("used today's 1 request of");
      for (let i = 0; i < 2; i++) expect(await explain(samCookie, samBook)).toContain("A helpful answer.");
      expect(await explain(samCookie, samBook)).toContain("used today's 2 requests of");
      const used = `main:${MODEL}`;
      expect(await json(call("GET", "/api/admin/openrouter", adminCookie))).toMatchObject({ modelsToday: { [mina.id]: { [used]: 1 }, [sam.id]: { [used]: 2 } } });

      // Taken back, she has what everyone has again.
      expect(await json<AdminProfile>(limit(mina.id, null))).not.toHaveProperty("aiDailyLimit");
      expect(await explain(minaCookie, minaBook)).toContain("A helpful answer.");
    });

    it("should answer a reader from the services shared with them alone, and tell them of no other", async () => {
      await startServer({ claude: false, env: { OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL } });
      const adminCookie = await signIn(admin, PASSKEY);
      const mina = await addProfile(adminCookie, "Mina", "246810");
      const minaCookie = await signIn(mina.id, "246810");
      const bookId = await upload(minaCookie, "Mina's Book");
      const lab = await addLab(adminCookie);
      // The usual model is the second service's, and Mina has only the first.
      await call("PUT", "/api/admin/openrouter/usual", adminCookie, { id: `${lab}:${LAB_MODEL}` });
      await share(adminCookie, mina.id, "main");
      requests = [];

      const seen = await (await call("GET", "/api/ai/providers", minaCookie)).text();
      expect((JSON.parse(seen) as AiStatus).providers.find((one) => one.id === "openrouter")).toMatchObject({ installed: true, allowed: true, detail: MODEL });
      expect(await explain(minaCookie, bookId)).toContain("A helpful answer.");
      expect(answers()).toEqual([{ url: "https://openrouter.ai/api/v1/chat/completions", authorization: `Bearer ${KEY}` }]);

      const question = async (model?: string) =>
        (
          await call("POST", "/api/ai/ask", minaCookie, { bookId, chapterId: "c1", blockId: "c1-b0", quote: "", question: "Who is this?", scope: "read", history: [], lang: "bn", ...(model && { model }) })
        ).text();
      requests = [];
      const refused = await question(`${lab}:${LAB_MODEL}`);
      expect(refused).toContain("event: error");
      expect(requests).toEqual([]);
      // Her own model answers, and it is the one her note will name.
      const answered = await question();
      expect(answered).toContain(`"by":{"id":"main:${MODEL}"`);
      expect(answers().every((one) => one.url.startsWith("https://openrouter.ai/"))).toBe(true);
      for (const text of [seen, refused, answered]) expect(text).not.toMatch(new RegExp(`${lab}|second`, "i"));

      // With both, the usual one answers and she may choose between the two.
      await share(adminCookie, mina.id, lab);
      expect((await providers(minaCookie)).ask).toMatchObject({ usual: `${lab}:${LAB_MODEL}`, models: [{ id: `main:${MODEL}` }, { id: `${lab}:${LAB_MODEL}` }] });
    });

    it("should give one reader the models chosen for them, on offer or not, and nobody else", async () => {
      await startServer({ claude: false, env: { OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL } });
      const adminCookie = await signIn(admin, PASSKEY);
      const mina = await addProfile(adminCookie, "Mina", "246810");
      const sam = await addProfile(adminCookie, "Sam", "135790");
      const [minaCookie, samCookie] = [await signIn(mina.id, "246810"), await signIn(sam.id, "135790")];
      const bookId = await upload(minaCookie, "Mina's Book");
      const samsBook = await upload(samCookie, "Sam's Book");
      const lab = await addLab(adminCookie);
      const models = [LAB_MODEL, LAB_BIG, LAB_PRIVATE].map((id) => ({ id, offered: id !== LAB_PRIVATE }));
      expect((await call("PUT", `/api/admin/openrouter/services/${lab}`, adminCookie, { models })).status).toBe(200);
      await call("PUT", "/api/admin/openrouter/usual", adminCookie, { id: `${lab}:${LAB_MODEL}` });
      const choose = (chosen: unknown) => call("PUT", `/api/admin/profiles/${mina.id}/services/${lab}`, adminCookie, { models: chosen });
      const question = async (cookie: string, book: string, model: string) =>
        (
          await call("POST", "/api/ai/ask", cookie, { bookId: book, chapterId: "c1", blockId: "c1-b0", quote: "", question: "Who is this?", scope: "read", history: [], lang: "bn", model })
        ).text();

      await share(adminCookie, sam.id, lab);
      expect(await json<AdminProfile>(choose([LAB_PRIVATE]))).toMatchObject({ ai: ["openrouter"], aiServices: [`${lab}:${LAB_PRIVATE}`] });

      // Mina is answered by it alone, though the usual model is of the same service, and told of no other.
      asked = [];
      expect(await explain(minaCookie, bookId)).toContain("A helpful answer.");
      expect(asked).toEqual([LAB_PRIVATE]);
      const seen = await (await call("GET", "/api/ai/providers", minaCookie)).text();
      expect(seen).toContain(LAB_PRIVATE);
      expect(seen).not.toMatch(new RegExp(`${LAB_MODEL}|${LAB_BIG}`));
      const refused = await question(minaCookie, bookId, `${lab}:${LAB_MODEL}`);
      expect(refused).toContain("event: error");
      expect(refused).toBe(await question(minaCookie, bookId, `${lab}:nothing`));

      // Sam has every model on offer, and that one is not.
      expect((await providers(samCookie)).ask?.models.map((one) => one.id)).toEqual([`${lab}:${LAB_MODEL}`, `${lab}:${LAB_BIG}`]);
      expect(await question(samCookie, samsBook, `${lab}:${LAB_PRIVATE}`)).toBe(refused);
      expect(asked).toEqual([LAB_PRIVATE]);

      // Sharing the service, or approving a request for it, opens nothing more: only the admin's word for all of it does.
      for (const wrong of [[], ["nothing"], [LAB_BIG, 7], LAB_BIG, null]) expect((await choose(wrong)).status).toBe(400);
      expect((await call("POST", `/api/admin/ai-requests/${mina.id}/openrouter/approve`, adminCookie, { services: [lab] })).status).toBe(200);
      expect(await json<AdminProfile>(share(adminCookie, mina.id, lab))).toMatchObject({ aiServices: [`${lab}:${LAB_PRIVATE}`] });
      expect(await json<AdminProfile>(choose([LAB_BIG, LAB_PRIVATE]))).toMatchObject({ aiServices: [`${lab}:${LAB_BIG}`, `${lab}:${LAB_PRIVATE}`] });
      expect((await providers(minaCookie)).ask?.models.map((one) => one.id)).toEqual([`${lab}:${LAB_BIG}`, `${lab}:${LAB_PRIVATE}`]);
      expect(await json<AdminProfile>(choose("all"))).toMatchObject({ aiServices: [lab] });

      // What was chosen goes with the switch, and with the service.
      await choose([LAB_BIG]);
      expect(await json<AdminProfile>(call("DELETE", `/api/admin/profiles/${mina.id}/services/${lab}`, adminCookie))).toMatchObject({ ai: [], aiServices: [] });
      await choose([LAB_BIG]);
      await call("PUT", "/api/admin/openrouter/usual", adminCookie, { id: `main:${MODEL}` });
      expect((await call("DELETE", `/api/admin/openrouter/services/${lab}`, adminCookie)).status).toBe(200);
      expect(await profileOf(adminCookie, mina.id)).toMatchObject({ ai: [], aiServices: [] });
    });

    it("should share nothing of a service that takes the place of one that was shared", async () => {
      await startServer({ claude: false });
      const adminCookie = await signIn(admin, PASSKEY);
      const mina = await addProfile(adminCookie, "Mina", "246810");
      const minaCookie = await signIn(mina.id, "246810");
      const bookId = await upload(minaCookie, "Mina's Book");
      await call("PUT", "/api/admin/openrouter", adminCookie, { apiKey: KEY, model: MODEL });
      expect(await json<AdminProfile>(share(adminCookie, mina.id, "main"))).toMatchObject({ ai: ["openrouter"], aiServices: ["main"] });

      // The next service gets the same id, and is the admin's alone.
      expect((await call("DELETE", "/api/admin/openrouter/services/main", adminCookie)).status).toBe(200);
      expect(await profileOf(adminCookie, mina.id)).toMatchObject({ ai: [], aiServices: [] });
      expect(await addLab(adminCookie)).toBe("main");
      requests = [];
      expect(await explain(minaCookie, bookId)).toContain("ask the admin for one");
      expect(requests).toEqual([]);

      // So is one that moves to another address; a new key or model for the same one changes nothing.
      await share(adminCookie, mina.id, "main");
      await call("PUT", "/api/admin/openrouter", adminCookie, { apiKey: "another-0123456789" });
      expect(await profileOf(adminCookie, mina.id)).toMatchObject({ aiServices: ["main"] });
      expect((await call("PUT", "/api/admin/openrouter", adminCookie, { baseUrl: "https://api.third.example/v1", apiKey: "third-0123456789", model: MODEL })).status).toBe(200);
      expect(await profileOf(adminCookie, mina.id)).toMatchObject({ ai: [], aiServices: [] });
    });

    it("should share the services the admin names and no other, and refuse one that is not there or could not answer", async () => {
      await startServer({ claude: false });
      const adminCookie = await signIn(admin, PASSKEY);
      await call("PUT", "/api/admin/openrouter", adminCookie, { apiKey: KEY, model: MODEL });
      const mina = await addProfile(adminCookie, "Mina", "246810");
      const minaCookie = await signIn(mina.id, "246810");
      const lab = await addLab(adminCookie);
      const { services } = await json<OpenRouterAdminView>(call("POST", "/api/admin/openrouter/services", adminCookie, { ...LAB, name: "Empty" }));
      const empty = services.find((one) => one.name === "Empty")!.id;
      // The usual model's service has lost its key, and another could still be shared: Mina may ask, and is told of no model.
      await call("PUT", "/api/admin/openrouter", adminCookie, { apiKey: null });
      const asked = await json<AiStatus>(call("POST", "/api/ai/request", minaCookie, { id: "openrouter" }));
      expect(asked.providers?.[2]).toEqual({ id: "openrouter", name: "API Model", installed: true, allowed: false, requested: true });
      await call("PUT", "/api/admin/openrouter", adminCookie, { apiKey: KEY });

      const approve = async (body?: unknown) => {
        const response = await call("POST", `/api/admin/ai-requests/${mina.id}/openrouter/approve`, adminCookie, body);
        return [response.status, (await json<ApiError>(response)).error];
      };
      expect(await approve()).toEqual([400, "choose_service"]);
      expect(await approve({ services: [] })).toEqual([400, "choose_service"]);
      expect(await approve({ services: "main" })).toEqual([400, "invalid_request"]);
      expect(await approve({ services: ["main", "gone"] })).toEqual([404, "not_found"]);
      expect(await approve({ services: ["main", empty] })).toEqual([409, "service_not_ready"]);
      expect((await share(adminCookie, mina.id, empty)).status).toBe(409);
      expect((await share(adminCookie, mina.id, "gone")).status).toBe(404);
      expect((await share(adminCookie, "nobody-123456", "main")).status).toBe(404);
      expect(await json<ApiError>(share(adminCookie, admin, "main"))).toMatchObject({ error: "admin_ai" });
      expect(await profileOf(adminCookie, mina.id)).toMatchObject({ ai: [], aiServices: [], aiRequested: ["openrouter"] });

      expect(await approve({ services: [lab] })).toEqual([200, undefined]);
      expect(await profileOf(adminCookie, mina.id)).toMatchObject({ ai: ["openrouter"], aiServices: [lab], aiRequested: [] });

      // Two changes at the same moment both stand, and the API model goes with the last service.
      await Promise.all([share(adminCookie, mina.id, "main"), call("DELETE", `/api/admin/profiles/${mina.id}/services/${lab}`, adminCookie)]);
      expect(await profileOf(adminCookie, mina.id)).toMatchObject({ ai: ["openrouter"], aiServices: ["main"] });
      await call("PUT", "/api/ai/provider", minaCookie, { id: "openrouter" });
      expect(await profileOf(adminCookie, mina.id)).toMatchObject({ aiChoice: "openrouter" });
      expect(await json<AdminProfile>(call("DELETE", `/api/admin/profiles/${mina.id}/services/main`, adminCookie))).toMatchObject({ ai: [], aiServices: [], aiChoice: null });
      expect(await readFile(join(dataDir, "profiles.json"), "utf8")).not.toMatch(/aiChoice|aiAccess|aiServices/);
    });

    it("should leave readers from before services were shared with the usual model's service, once and for all", async () => {
      await startServer();
      const adminCookie = await signIn(admin, PASSKEY);
      const mina = await addProfile(adminCookie, "Mina", "246810");
      const sam = await addProfile(adminCookie, "Sam", "135790");
      const settle = (service: string | null) => started.at(-1)!.settleServices(service);
      const file = join(dataDir, "profiles.json");
      /** Puts these fields on a profile as another version of DeepRead would have left them. */
      const leave = async (id: string, fields: Record<string, unknown>) => {
        const kept = JSON.parse(await readFile(file, "utf8")) as { profiles: { id: string }[] };
        await writeFile(file, JSON.stringify({ profiles: kept.profiles.map((one) => (one.id === id ? { ...one, ...fields } : one)) }));
      };

      await leave(mina.id, { aiAccess: ["claude", "openrouter"], aiChoice: "openrouter" });
      await leave(sam.id, { aiAccess: ["claude"] });
      await settle("main");
      expect(await profileOf(adminCookie, mina.id)).toMatchObject({ ai: ["claude", "openrouter"], aiServices: ["main"] });
      expect(await profileOf(adminCookie, sam.id)).toMatchObject({ ai: ["claude"], aiServices: [] });

      // The next start changes nothing, though the usual model has moved, nor does one after the admin took it all back.
      const settled = await readFile(file, "utf8");
      await settle("other");
      expect(await readFile(file, "utf8")).toBe(settled);
      await call("PATCH", `/api/admin/profiles/${mina.id}`, adminCookie, { ai: ["claude"] });
      await settle("other");
      expect(await profileOf(adminCookie, mina.id)).toMatchObject({ ai: ["claude"], aiServices: [] });

      // With no usual model there is nothing to keep, and a later one does not bring it back.
      await leave(sam.id, { aiAccess: ["claude", "openrouter"], aiChoice: "openrouter" });
      await settle(null);
      await settle("main");
      expect(await profileOf(adminCookie, sam.id)).toMatchObject({ ai: ["claude"], aiServices: [] });
      expect(await readFile(file, "utf8")).not.toContain("openrouter");
      // An older version took the API model away and left the list it does not know: that is a no.
      await leave(sam.id, { aiServices: ["main"] });
      await settle("main");
      expect(await profileOf(adminCookie, sam.id)).toMatchObject({ ai: ["claude"], aiServices: [] });
    });
  });
});
