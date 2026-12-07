import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createApp } from "../app.ts";
import type { Ai } from "../ai.ts";
import { createProfiles } from "../profiles.ts";
import { createLocalStore } from "../storage.ts";
import { createReviewJobs } from "./jobs.ts";
import { createReviewSettings } from "./settings.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(ready => { resolve = ready; });
  return { promise, resolve };
}

it.each(["note", "progress"] as const)("protects settings and job controls, queues eligible uploads, and keeps a revoked share's %s anchored", async anchor => {
  const dir = await mkdtemp(join(tmpdir(), "deepread-review-http-"));
  const pass = "deepread-test-admin-pass";
  const key = Buffer.alloc(32, 9);
  const profiles = createProfiles({ store: createLocalStore(dir), dataDir: dir, limit: null, adminPasskey: pass, adminName: "Admin" });
  const settings = await createReviewSettings(dir, key);
  const started = deferred<void>();
  const release = deferred<void>();
  const jobs = createReviewJobs(settings, {
    render: async () => ({ data: new Uint8Array(8), type: "image/png", width: 1, height: 1 }),
    reviewPage: async () => { started.resolve(); await release.promise; return { verdict: "fixed", ops: [{ op: "fix_text", block: "b1", text: "Corrected" }] }; },
    applyReviewOps: (blocks, ops) => ({ blocks: blocks.map(b => ({ ...b, text: "Corrected" })), results: ops.map(op => ({ op, status: "applied" })) }),
  });
  try {
    const app = createApp({ accounts: { profiles, sessionKey: key }, pdfReview: { settings, jobs }, llm: {} as Ai,
      quickTranslate: async text => text, renderCover: async () => null, parsePdf: async () => ({ title: "One", author: null, warnings: ["Page 1: OCR"], pageCount: 1,
        chapters: [{ id: "c1", title: "First", startPage: 1, endPage: 1, blocks: [{ id: "b1", page: 1, type: "paragraph", text: "Original" }] }] }) });
    const call = (method: string, path: string, cookie = "", body?: unknown) => app.request('/api' + path, { method, headers: {
      cookie, ...(body && !(body instanceof FormData) ? { "content-type": "application/json" } : {}),
    }, body: body === undefined || body instanceof FormData ? body : JSON.stringify(body) });
    const signIn = async (profileId: string, code: string) => (await call("POST", "/session", "", { profileId, code })).headers.get("set-cookie")!.split(";")[0]!;
    const adminId = (await profiles.list())[0]!.id;
    const admin = await signIn(adminId, pass);
    const other = (await (await call("POST", "/admin/profiles", admin, { name: "Reader", code: "123456", preset: "cat-rose" })).json()).id as string;
    const reader = await signIn(other, "123456");
    for (const [method, path] of [["GET", "/admin/pdf-review"], ["PUT", "/admin/pdf-review"], ["POST", "/admin/pdf-review/test"]] as const) {
      expect((await call(method, path, reader)).status).toBe(403);
    }
    expect((await call("PUT", "/admin/pdf-review", admin, { maxPages: 0 })).status).toBe(400);
    const saved = await call("PUT", "/admin/pdf-review", admin, { enabled: true, profiles: [adminId], model: "vision", apiKey: "secret-admin-key" });
    expect(saved.status).toBe(200);
    expect(await saved.text()).not.toContain("secret-admin-key");
    const form = new FormData();
    form.set("file", new File(["%PDF-fake"], "one.pdf"));
    const upload = await call("POST", "/books", admin, form);
    expect(upload.status).toBe(201);
    const { id, review } = await upload.json();
    expect(["running", "queued"]).toContain(review.state);
    await started.promise;
    const base = '/books/' + id;
    expect((await call("GET", base + "/review")).status).toBe(401);
    expect((await call("GET", base + "/review", reader)).status).toBe(404);
    expect((await call("GET", base + "/review", admin)).status).toBe(200);
    await profiles.shares.add(adminId, id, other);
    const sharedId = adminId + "--" + id;
    for (const [method, suffix] of [["GET", ""], ["POST", "/cancel"], ["POST", "/retry"]] as const) {
      expect((await call(method, '/books/' + sharedId + "/review" + suffix, reader)).status).toBe(403);
    }
    expect((await call("POST", base + "/review/cancel", admin)).status).toBe(200);
    if (anchor === "progress") await profiles.shelf(other).setProgress(sharedId, "c1", "b1", 1);
    else await profiles.shelf(other).changeNotes(sharedId, { kind: "put", before: null,
      note: { id: "n1", chapterId: "c1", blockId: "b1", quote: "Original", mode: "word", lang: "bn" } });
    await profiles.shares.remove(adminId, id, other);
    expect((await call("GET", '/books/' + sharedId + "/review", reader)).status).toBe(404);
    expect((await call("POST", base + "/review/retry", admin)).status).toBe(202);
    release.resolve();
    await jobs.idle();
    const done = await (await call("GET", base + "/review", admin)).json();
    expect(done.review).toMatchObject({ state: "done", note: expect.stringMatching(/suggestions/i) });
    expect((await profiles.library(adminId).book(id))?.chapters[0]?.blocks[0]?.text).toBe("Original");
    const ineligible = await call("POST", "/books", reader, form);
    expect((await ineligible.json()).review).toBeUndefined();
    expect((await call("POST", base + "/review/retry", reader)).status).toBe(403);
  } finally {
    release.resolve();
    await jobs.idle();
    await profiles.flush();
    await rm(dir, { recursive: true, force: true });
  }
});

it("lets the owner check a single-library book when review is off", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deepread-review-single-"));
  try {
    const { createLibrary } = await import("../library.ts");
    const library = createLibrary(dir);
    const app = createApp({ library, llm: {} as Ai, quickTranslate: async text => text, renderCover: async () => null,
      parsePdf: async () => ({ title: "Single", author: null, warnings: [], pageCount: 1, chapters: [] }) });
    const form = new FormData();
    form.set("file", new File(["%PDF-test"], "single.pdf"));
    const id = (await (await app.request("/api/books", { method: "POST", body: form })).json()).id;
    expect((await app.request('/api/books/' + id + '/review')).status).toBe(200);
    const cancel = await app.request('/api/books/' + id + '/review/cancel', { method: "POST" });
    expect(await cancel.json()).toEqual({ review: null });
    expect((await app.request('/api/books/' + id + '/review/retry', { method: "POST" })).status).toBe(403);
    expect((await app.request("/api/admin/pdf-review")).status).toBe(404);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
