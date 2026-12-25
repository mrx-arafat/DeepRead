import { hkdfSync } from "node:crypto";
import type { LastReview, ReviewSettingsView, ReviewSource, ReviewTest } from "../../shared/pdf-review.ts";
import { createEncryptedStore } from "../encrypted-store.ts";
import { isRecord } from "../http.ts";
import { isBookId } from "../library.ts";
import type { ModelEndpoint, ServiceEndpoints } from "../openrouter.ts";
import { createLocalStore } from "../storage.ts";
import { reviewPage, ReviewProblem } from "./provider.ts";
import type { VisionConfig } from "./provider.ts";

type Stored = {
  enabled: boolean;
  /** Whose PDFs are checked. May still name a profile that was removed since: `view` and `save` leave those out. */
  profiles: string[];
  maxPages: number;
  source: ReviewSource | null;
  /** The address, model and key typed in here before the AI services could be chosen from. In use until a source is chosen. */
  legacy: ModelEndpoint | null;
};

const FILE = "pdf-review.json";
/**
 * Where these settings were kept while they held an address and a key of their own. It is read for the upgrade and never
 * written, because an older DeepRead put back does not start on a file with settings it does not know.
 */
const OLD_FILE = "pdf-review-settings.json";
const PAGE_MS = 120_000;
const SAMPLE_MS = 30_000;

export class SettingsError extends Error {}

const isPageLimit = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 1000;
const isProfileList = (value: unknown): value is string[] => Array.isArray(value) && value.every(id => typeof id === "string" && isBookId(id));

function readEndpoint(value: unknown): ModelEndpoint | null {
  if (!isRecord(value)) return null;
  const { baseUrl, apiKey, kind, model } = value;
  // With no model it is the old form as it came, never filled in: nothing to go on with.
  if (typeof baseUrl !== "string" || typeof model !== "string" || !model) return null;
  return { baseUrl, apiKey: typeof apiKey === "string" ? apiKey : null, kind: kind === "anthropic" ? "anthropic" : "openai", model };
}

/** What a settings file holds. The old one has the address, model and key beside the rest instead of in `legacy`. */
function readStored(bytes: Buffer | null, old: boolean): Stored {
  const value: unknown = bytes && JSON.parse(bytes.toString("utf8"));
  const { enabled, profiles, maxPages, source, legacy } = isRecord(value) ? value : {};
  return {
    enabled: enabled === true,
    profiles: isProfileList(profiles) ? profiles : [],
    maxPages: isPageLimit(maxPages) ? maxPages : 50,
    source: isRecord(source) && typeof source.service === "string" && typeof source.model === "string" ? { service: source.service, model: source.model } : null,
    legacy: readEndpoint(old ? value : legacy),
  };
}

const visionConfig = (at: ModelEndpoint, timeoutMs: number): VisionConfig => ({ ...at, maxImages: 4, timeoutMs });

const sameEndpoint = (a: ModelEndpoint, b: ModelEndpoint | null): boolean =>
  b !== null && a.baseUrl === b.baseUrl && a.apiKey === b.apiKey && a.kind === b.kind && a.model === b.model;

export type ReviewSettingsOptions = {
  services: ServiceEndpoints;
  /** The ids of the profiles there are now. */
  people: () => Promise<string[]>;
  /** Sends the sample picture; tests put their own here. */
  reviewPage?: typeof reviewPage;
};

export async function createReviewSettings(dataDir: string, secret: Uint8Array, { services, people, reviewPage: send = reviewPage }: ReviewSettingsOptions) {
  const key = Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), "DeepRead PDF review settings", 32));
  const store = createEncryptedStore(createLocalStore(dataDir), key);
  const saved = await store.read(FILE);
  let current = saved ? readStored(saved, false) : readStored(await store.read(OLD_FILE), true);
  let saving: Promise<unknown> = Promise.resolve();

  /** The old file holds a key. Once nothing here uses it, it goes; if that fails, the next start tries again. */
  async function eraseOld(): Promise<void> {
    await store.remove([OLD_FILE]).catch(() => console.warn("DeepRead could not erase the old PDF review settings. It tries again at the next start."));
  }
  if (saved && !current.legacy) await eraseOld();

  /** Changes go one at a time, each from what the one before it saved. */
  function change(make: (from: Stored) => Stored | Promise<Stored>): Promise<void> {
    const run = saving.then(async () => {
      const next = await make(current);
      if (next === current) return;
      await store.write(FILE, JSON.stringify(next));
      current = next;
      if (!next.legacy) await eraseOld();
    });
    saving = run.catch(() => {});
    return run;
  }

  /** Where a page would go now. Looked up each time: the key and the address are the service's, and may have changed. */
  const inUse = ({ source, legacy }: Stored): ModelEndpoint | null => (source ? services.endpoint(source) : legacy);

  return {
    /** `last` is what the jobs remember of the last check (jobs.ts). */
    async view(last: LastReview | null = null): Promise<ReviewSettingsView> {
      const there = new Set(await people());
      const { enabled, source, legacy, maxPages, profiles } = current;
      return {
        enabled,
        source,
        legacy: legacy && { baseUrl: legacy.baseUrl, model: legacy.model },
        ready: inUse(current) !== null,
        maxPages,
        profiles: profiles.filter(id => there.has(id)),
        last: last && there.has(last.owner) ? last : null,
      };
    },

    /** Null unless this person's PDFs are to be checked and a page could be sent now. */
    forProfile(id: string): (VisionConfig & { maxPages: number }) | null {
      const at = current.enabled && current.profiles.includes(id) ? inUse(current) : null;
      return at && { ...visionConfig(at, PAGE_MS), maxPages: current.maxPages };
    },

    /** Takes a ReviewSettingsPatch as it came from the browser. The model is chosen with `choose`, which tries it first. */
    save(patch: unknown): Promise<void> {
      return change(async from => {
        if (!isRecord(patch) || Object.keys(patch).some(field => !["enabled", "maxPages", "profiles"].includes(field))) throw new SettingsError("Unknown PDF review setting.");
        const { enabled = from.enabled, maxPages = from.maxPages, profiles = from.profiles } = patch;
        if (typeof enabled !== "boolean") throw new SettingsError("Choose whether new PDFs are checked.");
        // Only turning it on needs a model: when one is lost later it stays on, waiting for another.
        if (enabled && !from.enabled && !inUse(from)) throw new SettingsError("Choose a model first.");
        if (!isPageLimit(maxPages)) throw new SettingsError("Choose between 1 and 1000 pages.");
        if (!isProfileList(profiles)) throw new SettingsError("Choose people from the list.");
        const there = new Set(await people());
        return { ...from, enabled, maxPages, profiles: [...new Set(profiles)].filter(id => there.has(id)) };
      });
    },

    /** Tries a model on the sample picture and saves it when it read that. Null when there is no such model to try. */
    async choose(source: ReviewSource): Promise<ReviewTest | null> {
      const tried = services.endpoint(source);
      if (!tried) return null;
      const test = await testReviewEndpoint(visionConfig(tried, SAMPLE_MS), send);
      if (!test.ok) return test;
      // Between two changes of the services: one that moves this service either is seen here or comes after and calls forgetService.
      return services.whileSettled(async () => {
        if (!sameEndpoint(tried, services.endpoint(source))) return { ok: false, message: "The service was changed while the sample page was being read. Try again." };
        await change(from => ({ ...from, source, legacy: null }));
        return test;
      });
    },

    /** Tries what is in use now. */
    async test(): Promise<ReviewTest> {
      const at = inUse(current);
      if (at) return testReviewEndpoint(visionConfig(at, SAMPLE_MS), send);
      return { ok: false, message: current.source ? "The chosen model is not available any more. Choose another." : "Choose a model first." };
    },

    /** The service went, came or moved to another address: no page goes there until the admin chooses it again. */
    forgetService: (service: string): Promise<void> => change(from => (from.source?.service === service ? { ...from, source: null } : from)),
  };
}

export type ReviewSettings = Awaited<ReturnType<typeof createReviewSettings>>;

export async function testReviewEndpoint(config: VisionConfig, provider = reviewPage): Promise<ReviewTest> {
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
    return { ok, message: ok ? "It read the sample page." : "The model answered, but it did not read the sample page. Choose one that can see pictures." };
  } catch (error) {
    return { ok: false, message: error instanceof ReviewProblem ? error.reason : "The sample page could not be sent." };
  }
}
