import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createReviewSettings, testReviewEndpoint } from "./settings.ts";

it("defaults to off, limits eligible profiles, and keeps a sealed key across restart", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deepread-review-settings-"));
  try {
    const open = () => createReviewSettings(dir, Buffer.alloc(32, 19));
    const settings = await open();
    expect(settings.view()).toMatchObject({ enabled: false, maxPages: 50, keyHint: null, profiles: [] });
    const key = "test-vision-key-8765";
    const saved = await settings.save({ enabled: true, model: "vision", profiles: ["reader"], apiKey: key });
    expect(saved.keyHint).toBe("8765");
    expect(JSON.stringify(saved)).not.toContain(key);
    expect((await readFile(join(dir, "pdf-review-settings.json"))).includes(key)).toBe(false);
    const again = await open();
    expect(again.forProfile("reader")?.apiKey).toBe(key);
    expect(again.forProfile("other")).toBeNull();
    await again.save({ baseUrl: "https://example.com/v1" });
    expect(again.view().keyHint).toBeNull();
    for (const patch of [{ maxPages: -1 }, { baseUrl: "file:///hi" }, { kind: "other" }, { profiles: ["../other"] }]) {
      await expect(again.save(patch)).rejects.toThrow();
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it("tests the endpoint with a generated PNG and accepts only a reply containing the image number", async () => {
  const config = { model: "demo", baseUrl: "http://localhost:8888/v1", apiKey: null, kind: "openai" as const, timeoutMs: 30000, maxImages: 4 };
  expect((await testReviewEndpoint(config, async input => {
    expect(input.pageImage.subarray(1, 4).toString()).toBe("PNG");
    expect(JSON.stringify(input.blocks)).not.toContain("42");
    return { verdict: "fixed", ops: [{ op: "fix_text", block: input.blocks[0]!.id, text: "HELLO 42" }] };
  })).ok).toBe(true);
  expect((await testReviewEndpoint(config, async () => ({ verdict: "ok", ops: [] }))).ok).toBe(false);
});
