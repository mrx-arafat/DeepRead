import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { accessGuard, publicOriginFrom, remoteKeyFrom } from "./local-only.ts";

describe("publicOriginFrom", () => {
  const STRONG = "several unrelated words";

  it("should give the address people type, as an origin, only when it is set", () => {
    expect(publicOriginFrom(undefined, "")).toBeUndefined();
    expect(publicOriginFrom("  ", STRONG)).toBeUndefined();
    expect(publicOriginFrom("https://read.example.com/", STRONG)).toBe("https://read.example.com");
    expect(publicOriginFrom("https://Read.Example.com:8443", STRONG)).toBe("https://read.example.com:8443");
  });

  it("should refuse an address or a passkey that would leave the books open to anyone", () => {
    expect(() => publicOriginFrom("https://read.example.com", "")).toThrow(/ADMIN_PASSKEY/);
    expect(() => publicOriginFrom("https://read.example.com", "short-key")).toThrow(/12 characters/);
    expect(() => publicOriginFrom("http://read.example.com", STRONG)).toThrow(/https:\/\//);
    expect(() => publicOriginFrom("https://read.example.com/books", STRONG)).toThrow(/DEEPREAD_PUBLIC_URL/);
    expect(() => publicOriginFrom("read.example.com", STRONG)).toThrow(/DEEPREAD_PUBLIC_URL/);
  });
});

describe("remoteKeyFrom", () => {
  it("should take a key as long as the generated ones, and refuse a shorter one naming DEEPREAD_REMOTE_KEY", () => {
    expect(remoteKeyFrom(undefined)).toBeUndefined();
    expect(remoteKeyFrom("")).toBeUndefined();
    // What pnpm phone makes: 18 random bytes, base64url.
    expect(remoteKeyFrom("AbCdEfGhIjKlMnOpQrStUvWx")).toBe("AbCdEfGhIjKlMnOpQrStUvWx");
    expect(() => remoteKeyFrom("AbCdEfGhIjKlMnOpQrStUvW")).toThrow(/DEEPREAD_REMOTE_KEY is 23 characters long; it must be at least 24/);
    expect(() => remoteKeyFrom("1234")).toThrow(/DEEPREAD_REMOTE_KEY/);
  });
});

describe("accessGuard unlock", () => {
  const KEY = "AbCdEfGhIjKlMnOpQrStUvWx";

  afterEach(() => {
    vi.useRealTimers();
  });

  function guarded(): Hono {
    const app = new Hono();
    app.use("/api/*", accessGuard(KEY));
    app.get("/api/books", (c) => c.json([]));
    return app;
  }
  const unlockFrom = (app: Hono, address: string, key: string) =>
    app.request(`/api/unlock?key=${encodeURIComponent(key)}`, { headers: { "cf-connecting-ip": address } });

  it("should lock a device out of unlocking after five wrong keys, even with the right one, but not other devices", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-10-06T10:00:00Z"));
    const app = guarded();
    for (let attempt = 1; attempt <= 5; attempt++) expect((await unlockFrom(app, "203.0.113.7", "a guess")).status).toBe(403);
    const locked = await unlockFrom(app, "203.0.113.7", KEY);
    expect(locked.status).toBe(429);
    expect(await locked.json()).toEqual({ error: "too_many_tries", message: "Too many wrong keys. Try again in 5 minutes." });
    expect((await unlockFrom(app, "198.51.100.4", KEY)).status).toBe(302);

    vi.setSystemTime(Date.parse("2026-10-06T10:05:00Z"));
    expect((await unlockFrom(app, "203.0.113.7", KEY)).status).toBe(302);
  });

  it("should cap wrong keys from all devices together, so a new made-up address for each guess gets nowhere", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-10-06T10:00:00Z"));
    const app = guarded();
    for (let attempt = 1; attempt <= 20; attempt++) expect((await unlockFrom(app, `203.0.113.${attempt}`, "a guess")).status).toBe(403);
    expect((await unlockFrom(app, "203.0.113.99", KEY)).status).toBe(429);
    // A device already unlocked keeps its way in.
    expect((await app.request("/api/books", { headers: { "cf-connecting-ip": "198.51.100.4", cookie: `deepread_key=${KEY}` } })).status).toBe(200);
    // The wait is bounded: a minute for the first such lock.
    vi.setSystemTime(Date.parse("2026-10-06T10:01:00Z"));
    expect((await unlockFrom(app, "203.0.113.99", KEY)).status).toBe(302);
  });
});
