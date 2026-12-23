/// <reference types="vitest/config" />
// Types only from vitest: a reader's install has no test tools, and `vite build` must still load this file.
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { defineConfig } from "vite";
import type { Plugin } from "vite";

const API_PORT = Number(process.env.DEEPREAD_API_PORT ?? 8787);
// Where the server keeps its files (server/index.ts resolves it the same way): by default inside this project, so Vite would serve it.
const DATA_DIR = resolve(process.env.DEEPREAD_DATA_DIR ?? "./data");

/**
 * Writes a brotli (.br) and a gzip (.gz) copy beside each script, stylesheet and page the build makes. The server sends
 * the smaller copy to a browser that takes it (server/app.ts), so the app arrives about a quarter of its size even
 * when no proxy in front compresses it. Done once here, at the strongest settings, rather than on every request.
 */
function precompress(): Plugin {
  return {
    name: "deepread:precompress",
    apply: "build",
    writeBundle(output, bundle) {
      for (const name of Object.keys(bundle)) {
        if (!/\.(js|css|html|svg)$/.test(name)) continue;
        const path = join(output.dir!, name);
        const data = readFileSync(path);
        const copies = {
          br: brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: data.length } }),
          gz: gzipSync(data, { level: 9 }),
        };
        for (const [extension, copy] of Object.entries(copies)) if (copy.length < data.length) writeFileSync(`${path}.${extension}`, copy);
      }
    },
  };
}

/**
 * Tells the built service worker (public/sw.js) which files make up this build, so it can keep them all as it installs:
 * the app then opens offline, reader page included. The version is a hash of the names, which carry their content's, so
 * every changed build is a new worker. Fonts for scripts other than Latin are left until a page needs them.
 */
function offlineShell(): Plugin {
  let outDir = "";
  const files = ["/", "/manifest.webmanifest", "/favicon.svg", "/favicon.ico", "/apple-touch-icon.png", "/icon-192.png"];
  let page = "";
  return {
    name: "deepread:offline-shell",
    apply: "build",
    writeBundle(output, bundle) {
      outDir = output.dir!;
      for (const name of Object.keys(bundle)) {
        if (/\.(js|css)$/.test(name) || /-latin-wght-.*\.woff2$/.test(name)) files.push(`/${name}`);
      }
      page = readFileSync(join(outDir, "index.html"), "utf8");
    },
    // After the public folder has been copied, which is where the worker comes from.
    closeBundle() {
      if (!page) return;
      const path = join(outDir, "sw.js");
      const version = createHash("sha256").update(JSON.stringify(files)).update(page).digest("hex").slice(0, 12);
      const worker = readFileSync(path, "utf8")
        .replace('const VERSION = "dev";', `const VERSION = "${version}";`)
        .replace('const FILES = ["/"];', `const FILES = ${JSON.stringify(files)};`);
      writeFileSync(path, worker);
    },
  };
}

export default defineConfig({
  plugins: [react(), precompress(), offlineShell()],
  build: {
    // Vite's own floor is iOS 16.4: an iPhone 7 stops at iOS 15, and drops every `(width <= 40rem)` rule it is sent.
    target: ["chrome111", "edge111", "firefox114", "safari15", "ios15"],
    rolldownOptions: {
      output: {
        // React in a file of its own: it changes only when React is upgraded, so after a DeepRead update a returning
        // reader's browser fetches the app's own code again (about a quarter of the first paint) and keeps React.
        codeSplitting: {
          groups: [{ name: "react", test: /node_modules[\\/](\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?(react|react-dom|scheduler)[\\/]/ }],
        },
      },
    },
  },
  server: {
    // A fixed IPv4 address: "localhost" resolves to ::1 or 127.0.0.1 depending on the OS, and the phone tunnel
    // must know which one to reach.
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    // `pnpm phone` serves this dev server on a random *.trycloudflare.com name for reading on a phone.
    // The API still refuses those devices until they unlock with DEEPREAD_REMOTE_KEY.
    allowedHosts: [".trycloudflare.com"],
    // Only /api asks for that key, and Vite serves every other file under the project to whoever reaches it, the tunnel
    // included. The data folder holds the key itself, the session secret, the profile code hashes and the books, so it
    // is never served. These are Vite's own defaults (setting `deny` replaces them) plus the data folder.
    fs: { deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", `${DATA_DIR}/**`] },
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${API_PORT}`,
        // If the server stops in the middle of a streamed answer, break the browser's connection too, as the
        // server itself would have. Left alone, the proxy holds it open and the half answer waits forever.
        configure: (proxy) => {
          proxy.on("proxyRes", (proxyRes, _req, res) => {
            proxyRes.on("close", () => {
              if (!proxyRes.complete) res.destroy();
            });
          });
        },
      },
    },
  },
  test: {
    include: ["server/**/*.test.ts", "src/**/*.test.ts", "src/**/*.test.tsx", "scripts/**/*.test.mjs"],
  },
});
