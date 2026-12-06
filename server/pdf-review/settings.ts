import { hkdfSync } from "node:crypto";
import type { ReviewSettingsView, ReviewTest } from "../../shared/pdf-review.ts";
import { createEncryptedStore } from "../encrypted-store.ts";
import { isRecord } from "../http.ts";
import { isBookId } from "../library.ts";
import { createLocalStore } from "../storage.ts";
import { reviewPage } from "./provider.ts";
import type { VisionConfig } from "./provider.ts";

type Stored = Omit<ReviewSettingsView, "keyHint"> & { apiKey: string | null };
const defaults: Stored = { enabled: false, profiles: [], baseUrl: "http://localhost:11434/v1", kind: "openai", model: "", apiKey: null, maxPages: 50 };
const filename = "pdf-review-settings.json";
export class SettingsError extends Error {}

function checked(current: Stored, patch: unknown): Stored {
  if (!isRecord(patch) || Object.keys(patch).some(k => !Object.hasOwn(defaults, k))) throw new SettingsError("Unknown PDF review setting.");
  const fields = { ...current, ...patch };
  if (typeof fields.baseUrl !== "string" || fields.baseUrl.length > 2048) throw new SettingsError("Enter an HTTP or HTTPS base URL.");
  const url = URL.parse(fields.baseUrl);
  if (!url || !["http:", "https:"].includes(url.protocol) || url.search || url.hash || url.username || url.password) {
    throw new SettingsError("Enter an HTTP or HTTPS base URL without credentials or a query.");
  }
  const baseUrl = url.href.replace(/\/+$/, "");
  const apiKey = baseUrl !== current.baseUrl && !Object.hasOwn(patch, "apiKey") ? null : fields.apiKey;
  if (apiKey !== null && (typeof apiKey !== "string" || !apiKey.trim() || apiKey.length > 4096 || /[\r\n]/.test(apiKey))) throw new SettingsError("Enter a valid API key.");
  if (typeof fields.enabled !== "boolean") throw new SettingsError("Choose whether PDF review is enabled.");
  if (fields.kind !== "openai" && fields.kind !== "anthropic") throw new SettingsError("Choose an API kind.");
  if (!Number.isInteger(fields.maxPages) || fields.maxPages < 1 || fields.maxPages > 1000) throw new SettingsError("Choose between 1 and 1000 pages.");
  if (!Array.isArray(fields.profiles) || !fields.profiles.every(id => typeof id === "string" && isBookId(id))) throw new SettingsError("Choose valid reader profiles.");
  if (typeof fields.model !== "string" || fields.model.length > 256 || (fields.enabled && !fields.model.trim())) throw new SettingsError("Enter the model name.");
  return { ...fields, baseUrl, model: fields.model.trim(), apiKey, profiles: [...new Set(fields.profiles)] };
}

export async function createReviewSettings(dataDir: string, secret: Uint8Array) {
  const key = Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), "DeepRead PDF review settings", 32));
  const store = createEncryptedStore(createLocalStore(dataDir), key);
  const bytes = await store.read(filename);
  let current = bytes ? checked(defaults, JSON.parse(bytes.toString("utf8"))) : defaults;
  let saving = Promise.resolve();
  function view(): ReviewSettingsView {
    const { apiKey, ...settings } = current;
    return { ...settings, profiles: [...settings.profiles], keyHint: apiKey ? (apiKey.length > 4 ? apiKey.slice(-4) : "••••") : null };
  }
  function config(): VisionConfig {
    const { baseUrl, apiKey, model, kind } = current;
    return { baseUrl, apiKey, model, kind, maxImages: 4, timeoutMs: 120_000 };
  }
  return {
    view, config,
    forProfile(id: string) {
      return current.enabled && current.profiles.includes(id) ? { ...config(), maxPages: current.maxPages } : null;
    },
    save(patch: unknown) {
      const run = saving.then(async () => {
        const next = checked(current, patch);
        await store.write(filename, JSON.stringify(next));
        current = next;
        return view();
      });
      saving = run.then(() => {}, () => {});
      return run;
    },
  };
}

export type ReviewSettings = Awaited<ReturnType<typeof createReviewSettings>>;

export async function testReviewEndpoint(config: VisionConfig, provider = reviewPage): Promise<ReviewTest> {
  if (!config.model) return { ok: false, message: "Save a model name first." };
  const { createCanvas } = await import("@napi-rs/canvas");
  const canvas = createCanvas(384, 112);
  const pen = canvas.getContext("2d");
  pen.fillStyle = "white";
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.fillStyle = "black";
  pen.font = "bold 52px sans-serif";
  pen.fillText("HELLO 42", 20, 75);
  try {
    const reply = await provider({ page: 1, pageImage: await canvas.encode("png"), crops: [],
      blocks: [{ id: "sample", type: "paragraph", page: 1, text: "HELLO ??" }] }, config);
    const ok = /\b42\b/.test(JSON.stringify(reply.ops));
    return { ok, message: ok ? "The model read HELLO 42." : "The reply did not contain the number in the sample image." };
  } catch {
    return { ok: false, message: "The test failed. Check the endpoint, key, and vision model." };
  }
}
