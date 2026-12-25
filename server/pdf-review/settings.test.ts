import { hkdfSync } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createEncryptedStore } from "../encrypted-store.ts";
import { createOpenRouter } from "../openrouter.ts";
import type { ForgetService } from "../openrouter.ts";
import { createLocalStore } from "../storage.ts";
import { ReviewProblem } from "./provider.ts";
import type { reviewPage } from "./provider.ts";
import { createReviewSettings } from "./settings.ts";

const SECRET = Buffer.alloc(32, 19);
const OLD_KEY = "old-vision-key-8765";
const SERVICE_KEY = "service-key-4321";
const readsIt: typeof reviewPage = async input => ({ verdict: "fixed", ops: [{ op: "fix_text", block: input.blocks[0]!.id, text: "HELLO 42" }] });

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "deepread-review-settings-")); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

/** The settings beside real AI services: one called "main", at an address of its own, that lists the model "vision". */
async function open(send: typeof reviewPage = readsIt) {
  const services = createOpenRouter({ dataDir: dir, env: {}, fetch: (async () => Response.json({ data: [{ id: "vision" }] })) as typeof fetch });
  const nobody: ForgetService = async () => {};
  await services.save({ baseUrl: "https://one.example/v1", apiKey: SERVICE_KEY, model: "vision" }, nobody);
  const settings = await createReviewSettings(dir, SECRET, { services, people: async () => ["admin", "reader"], reviewPage: send });
  return { services, settings };
}

/** The file as the version before AI services could be chosen wrote it. */
async function writeOld(fields: Record<string, unknown>) {
  const key = Buffer.from(hkdfSync("sha256", SECRET, Buffer.alloc(0), "DeepRead PDF review settings", 32));
  await createEncryptedStore(createLocalStore(dir), key).write("pdf-review-settings.json", JSON.stringify({
    enabled: false, profiles: [], baseUrl: "http://localhost:11434/v1", kind: "openai", model: "", apiKey: null, maxPages: 50, ...fields,
  }));
}

it("goes on with an address and key from before, until a model that read the sample takes their place", async () => {
  const before = { baseUrl: "https://old.example/v1", kind: "anthropic", model: "old-model" };
  await writeOld({ ...before, enabled: true, profiles: ["reader", "gone"], apiKey: OLD_KEY, maxPages: 7 });
  const send = vi.fn(readsIt);
  const { settings } = await open(send);
  const view = await settings.view();
  // A profile that was removed since is not shown.
  expect(view).toEqual({ enabled: true, source: null, legacy: { baseUrl: before.baseUrl, model: before.model }, ready: true, maxPages: 7, profiles: ["reader"], last: null });
  expect(settings.forProfile("reader")).toMatchObject({ ...before, apiKey: OLD_KEY, maxPages: 7 });
  expect(settings.forProfile("admin")).toBeNull();

  send.mockResolvedValueOnce({ verdict: "ok", ops: [] });
  expect(await settings.choose({ service: "main", model: "vision" })).toMatchObject({ ok: false });
  expect(await settings.choose({ service: "main", model: "not-listed" })).toBeNull();
  await settings.save({ maxPages: 9 });
  expect((await open()).settings.forProfile("reader")).toMatchObject({ ...before, apiKey: OLD_KEY, maxPages: 9 });

  expect(await settings.choose({ service: "main", model: "vision" })).toEqual({ ok: true, message: "It read the sample page." });
  expect(send.mock.lastCall![1]).toMatchObject({ baseUrl: "https://one.example/v1", apiKey: SERVICE_KEY, timeoutMs: 30_000 });
  // The old key went with the file it was in, and the service's key was never copied.
  expect(await readdir(dir)).not.toContain("pdf-review-settings.json");
  expect((await readFile(join(dir, "pdf-review.json"))).includes(SERVICE_KEY)).toBe(false);
  const again = (await open()).settings;
  expect(await again.view()).toMatchObject({ enabled: true, source: { service: "main", model: "vision" }, legacy: null, ready: true, maxPages: 9 });
  expect(JSON.stringify(await again.view())).not.toMatch(/4321|8765/);
  expect(again.forProfile("reader")).toMatchObject({ baseUrl: "https://one.example/v1", apiKey: SERVICE_KEY });
});

it("cannot be turned on without a model, and takes the old form as it came for none", async () => {
  await writeOld({});
  const { settings } = await open();
  expect(await settings.view()).toMatchObject({ enabled: false, legacy: null, ready: false, maxPages: 50 });
  await expect(settings.save({ enabled: true, profiles: ["admin"] })).rejects.toThrow("Choose a model first.");
  await settings.choose({ service: "main", model: "vision" });
  await settings.save({ enabled: true, profiles: ["admin", "gone"] });
  expect(await settings.view()).toMatchObject({ enabled: true, profiles: ["admin"] });
  for (const patch of [{ maxPages: 0 }, { profiles: ["../other"] }, { apiKey: "key" }, { source: null }]) await expect(settings.save(patch)).rejects.toThrow();
});

it("sends no page to a service that moved, also when it moves while its sample is being read", async () => {
  const { services, settings } = await open();
  const source = { service: "main", model: "vision" };
  await settings.choose(source);
  await settings.save({ enabled: true, profiles: ["reader"] });
  await services.save({ baseUrl: "https://two.example/v1", apiKey: SERVICE_KEY }, settings.forgetService);
  expect(services.endpoint(source)?.baseUrl).toBe("https://two.example/v1");
  // It stays on, and says that it needs a model; the rest can still be changed.
  expect(await settings.view()).toMatchObject({ enabled: true, source: null, ready: false });
  expect(settings.forProfile("reader")).toBeNull();
  await settings.save({ maxPages: 5 });

  // The sample is read after the old address was forgotten and before the new one is in force.
  let choosing: ReturnType<typeof settings.choose> | undefined;
  await services.save({ baseUrl: "https://three.example/v1", apiKey: SERVICE_KEY }, async service => {
    await settings.forgetService(service);
    choosing = settings.choose(source);
    await new Promise(done => setTimeout(done, 50));
  });
  expect(await choosing).toMatchObject({ ok: false, message: expect.stringMatching(/changed/) });
  expect(await settings.view()).toMatchObject({ source: null, ready: false });
});

it("says why the sample was not read, in the words meant for the admin", async () => {
  const { settings } = await open(async () => { throw new ReviewProblem(`HTTP 401 for ${SERVICE_KEY}`, "The service refused the key."); });
  expect(await settings.choose({ service: "main", model: "vision" })).toEqual({ ok: false, message: "The service refused the key." });
  expect(await settings.test()).toEqual({ ok: false, message: "Choose a model first." });
});
