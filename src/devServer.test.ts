import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import config from "../vite.config.ts";

describe("dev server file access", () => {
  // `pnpm phone` tunnels to this server and only /api asks for the remote key: the data folder (the key, the session
  // secret, the profile code hashes, the books) must never be served from it.
  it("never serves the data folder, and keeps Vite's own defaults", () => {
    const deny = config.server?.fs?.deny ?? [];
    expect(deny).toContain(`${resolve("./data")}/**`);
    expect(deny).toEqual(expect.arrayContaining([".env", ".env.*", "*.{crt,pem}", "**/.git/**"]));
  });
});
