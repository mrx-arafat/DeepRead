import { mkdtemp, readdir, readFile, rm, stat, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Lets one test make the rename step fail, the way a full disk or a vanished folder would, and otherwise renames for real.
const failures = vi.hoisted(() => ({ rename: [] as Error[] }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    rename: async (...args: Parameters<typeof actual.rename>) => {
      const failure = failures.rename.shift();
      if (failure) throw failure;
      return actual.rename(...args);
    },
  };
});

const { writeFileAtomic } = await import("./atomic-write.ts");

describe("writeFileAtomic", () => {
  let dir: string;

  beforeEach(async () => {
    failures.rename.length = 0;
    dir = await mkdtemp(join(tmpdir(), "deepread-atomic-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("should replace the file whole, text or bytes, and leave nothing but the file in its folder", async () => {
    const path = join(dir, "profiles.json");
    await writeFile(path, "old content that is longer than the new one");

    await writeFileAtomic(path, "new");
    expect(await readFile(path, "utf8")).toBe("new");

    await writeFileAtomic(path, new Uint8Array([0, 255, 10, 13, 128]));
    expect([...(await readFile(path))]).toEqual([0, 255, 10, 13, 128]);
    expect(await readdir(dir)).toEqual(["profiles.json"]);
  });

  it("should give the file the permissions asked for, so a secret is never readable by others", async () => {
    const path = join(dir, "secret.json");
    await writeFileAtomic(path, "{}", 0o600);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
  });

  it("should keep the old content and leave no temp file when the rename fails", async () => {
    const path = join(dir, "state.json");
    await writeFileAtomic(path, "old");
    failures.rename.push(Object.assign(new Error("disk full"), { code: "ENOSPC" }));

    await expect(writeFileAtomic(path, "new")).rejects.toThrow("disk full");

    expect(await readFile(path, "utf8")).toBe("old");
    expect(await readdir(dir)).toEqual(["state.json"]);
  });

  it("should leave no temp file when the data cannot be written, and no file when there was none", async () => {
    const path = join(dir, "never.json");
    await expect(writeFileAtomic(path, 42 as unknown as string)).rejects.toThrow();
    expect(await readdir(dir)).toEqual([]);
  });

  it("should not make a missing folder, and keep a folder that is in the way with what it holds", async () => {
    await expect(writeFileAtomic(join(dir, "missing", "state.json"), "x")).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readdir(dir)).toEqual([]);

    // Renaming a file over a folder fails for real: the folder and what is in it survive, and no temp file lingers.
    await mkdir(join(dir, "taken"));
    await writeFile(join(dir, "taken", "inside.txt"), "kept");
    await expect(writeFileAtomic(join(dir, "taken"), "x")).rejects.toThrow();
    expect((await readdir(dir)).sort()).toEqual(["taken"]);
    expect(await readFile(join(dir, "taken", "inside.txt"), "utf8")).toBe("kept");
  });

  it("should end with one complete value when writes to the same path overlap, and never show a reader a partial file", async () => {
    const path = join(dir, "busy.json");
    const values = Array.from({ length: 12 }, (_, index) => String(index).repeat(200_000));
    const initial = "i".repeat(200_000);
    await writeFile(path, initial);
    const allowed = new Set([initial, ...values]);

    let writing = true;
    const seen: string[] = [];
    const reader = (async () => {
      while (writing) seen.push(await readFile(path, "utf8"));
    })();
    await Promise.all(values.map((value) => writeFileAtomic(path, value)));
    writing = false;
    await reader;

    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((content) => allowed.has(content))).toBe(true);
    expect(values).toContain(await readFile(path, "utf8"));
    expect(await readdir(dir)).toEqual(["busy.json"]);
  });
});
