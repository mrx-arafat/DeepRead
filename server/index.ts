// Wires the real implementations together and starts the server. Tests use createApp with fakes instead.
import { serve } from "@hono/node-server";
import { join, resolve } from "node:path";
import { formatBytes } from "../shared/bytes.ts";
import { createAi } from "./ai.ts";
import { parsePick } from "./api-services.ts";
import { createApp } from "./app.ts";
import { createChapterTranslator, createTranslationSettings } from "./chapter-translation.ts";
import { createHandoffSettings } from "./handoff-settings.ts";
import { createHear, readHearConfig } from "./hear.ts";
import type { Hear } from "./hear.ts";
import { checkEncryptionKey, createEncryptedStore, refuseEncryptedObjects } from "./encrypted-store.ts";
import { createOpenRouter } from "./openrouter.ts";
import { renderCover } from "./cover.ts";
import type { Accounts } from "./deps.ts";
import { loadEnvFiles } from "./env.ts";
import { createLibrary } from "./library.ts";
import type { Library } from "./library.ts";
import { publicOriginFrom, remoteKeyFrom } from "./local-only.ts";
import { createReviewJobs } from "./pdf-review/jobs.ts";
import { createReviewSettings } from "./pdf-review/settings.ts";
import { parseEpub, parsePdf } from "./parser/index.ts";
import { createProfiles, MAX_NAME_CHARS, MAX_PASSKEY_CHARS, STRONG_PASSKEY_CHARS } from "./profiles.ts";
import { warmCollections } from "./routes-books.ts";
import { sessionKey } from "./session-token.ts";
import { loadSessionSecret } from "./sessions.ts";
import { readStorageConfig } from "./storage-config.ts";
import type { StorageConfig } from "./storage-config.ts";
import { createLocalStore } from "./storage.ts";
import type { ObjectStore } from "./storage.ts";
import { createQuickTranslate } from "./translate.ts";
import { createVoice, readVoiceConfig } from "./voice.ts";
import type { Voice } from "./voice.ts";

// Before anything reads a setting.
const envFiles = loadEnvFiles();

const port = Number(process.env.DEEPREAD_API_PORT ?? 8787);
const dataDir = resolve(process.env.DEEPREAD_DATA_DIR ?? "./data");
const production = process.env.NODE_ENV === "production";
// Set: everyone picks a profile and signs in with its code, and the admin's code is this. Unset: one library, no sign-in.
const adminPasskey = process.env.ADMIN_PASSKEY ?? "";

/** The address DeepRead is published at on a server, or stops with the setting to fix, before anything is opened. */
function readPublicOrigin(): string | undefined {
  try {
    return publicOriginFrom(process.env.DEEPREAD_PUBLIC_URL, adminPasskey);
  } catch (error) {
    console.error(`DeepRead could not start. ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

const publicOrigin = readPublicOrigin();

/** DEEPREAD_REMOTE_KEY, which lets devices in through a tunnel, or stops with the setting to fix when it is too short. */
function readRemoteKey(): string | undefined {
  try {
    return remoteKeyFrom(process.env.DEEPREAD_REMOTE_KEY);
  } catch (error) {
    console.error(`DeepRead could not start. ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

const remoteKey = readRemoteKey();

/** Stops with the reason when the storage settings cannot work, rather than failing at the first upload. */
async function openStore(): Promise<{ config: StorageConfig; store: ObjectStore }> {
  try {
    const config = readStorageConfig(process.env);
    const raw = config.kind === "local" ? createLocalStore(dataDir) : await (await import("./storage-r2.ts")).openR2Store(config);
    await checkEncryptionKey(raw, config.encryptionKey);
    // Without the key, an encrypted object is refused with the setting to check, never served as a book.
    const store = config.encryptionKey ? createEncryptedStore(raw, config.encryptionKey) : refuseEncryptedObjects(raw);
    return { config, store };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    // The sentence already names the setting to check; a stack trace would only bury it.
    console.error(`DeepRead could not open the place your books are kept. ${reason}`);
    process.exit(1);
  }
}

const { config: storage, store } = await openStore();
// The admin's API services (.env, or saved on the admin page): the admin shares each with the readers they choose.
const openrouter = createOpenRouter({ dataDir });
const llm = createAi({ dataDir, openrouter });
// Settles which AI tool answers before the first request, so cache keys name the right model.
const ai = await llm.status();
const translator = createQuickTranslate({ cacheFile: join(dataDir, "translate-cache.json") });
// Chapters in the reader's language, kept with each book; the admin's choice of whether readers may, and by which service.
const translation = { settings: createTranslationSettings(dataDir), translator: createChapterTranslator() };

/** The voice box that reads the natural voice for every reader (DEEPREAD_VOICE_URL), or none: devices use their own. */
function openVoice(): Voice | undefined {
  try {
    const config = readVoiceConfig(process.env);
    if (!config) return undefined;
    console.log(`The natural voice is read by the voice box at ${config.url.origin}.`);
    return createVoice(config);
  } catch (error) {
    // The sentence already names the setting to check; a stack trace would only bury it.
    console.error(`DeepRead could not use the voice box. ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
const voice = openVoice();

/**
 * The hearing box that turns what readers say into words (DEEPREAD_HEAR_URL), or none: nobody is offered to speak. The
 * box need not be up now: it is asked what it understands for as long as DeepRead runs (hear.ts).
 */
function openHear(): Hear | undefined {
  try {
    const config = readHearConfig(process.env);
    if (!config) return undefined;
    console.log(`What readers say is turned into words by the hearing box at ${config.url.origin}.`);
    return createHear(config);
  } catch (error) {
    // The sentence already names the setting to check; a stack trace would only bury it.
    console.error(`DeepRead could not use the hearing box. ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
const hear = openHear();

/** Profiles mode: reads profiles.json (making the admin's profile, moving books from before profiles), or stops with why. */
async function openAccounts(): Promise<Accounts> {
  if (adminPasskey.length > MAX_PASSKEY_CHARS) {
    console.error(`ADMIN_PASSKEY is longer than ${MAX_PASSKEY_CHARS} characters, so signing in would never accept it. Choose a shorter one.`);
    process.exit(1);
  }
  const adminName = (process.env.ADMIN_NAME ?? "").trim().slice(0, MAX_NAME_CHARS) || "Admin";
  const profiles = createProfiles({ store, dataDir, limit: storage.limit, adminPasskey, adminName });
  try {
    await profiles.open();
    // Whoever had the API Model from before services were shared one by one keeps the service that answered them, and no other.
    await profiles.settleServices(parsePick((await openrouter.describe()).usual ?? "")?.service ?? null);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`DeepRead could not open the profiles. ${reason}`);
    process.exit(1);
  }
  return { profiles, sessionKey: sessionKey(await loadSessionSecret(dataDir), adminPasskey) };
}

const readers = adminPasskey ? { accounts: await openAccounts() } : { library: createLibrary(dataDir, { store, limit: storage.limit }) };
const { accounts } = readers;

/** Every library there is: the one, or each profile's. */
async function allLibraries(): Promise<Library[]> {
  if (!readers.accounts) return [readers.library];
  const { profiles } = readers.accounts;
  return (await profiles.list()).map((profile) => profiles.library(profile.id));
}

// PDF review: the admin chooses one of the AI services' models, and it looks at the doubtful pages of new PDFs.
const reviewSettings = accounts
  ? await createReviewSettings(dataDir, await loadSessionSecret(dataDir), {
      services: openrouter,
      people: async () => (await accounts.profiles.list()).map((profile) => profile.id),
    })
  : undefined;
const pdfReview = { settings: reviewSettings, jobs: createReviewJobs(reviewSettings ?? { forProfile: () => null }) };

const app = createApp({
  pdfReview,
  ...readers,
  parsePdf,
  parseEpub,
  renderCover,
  llm,
  openrouter,
  quickTranslate: translator.translate,
  translation,
  // Open in ChatGPT: whether readers get the button, the admin's choice kept in the data folder like translation's.
  handoff: createHandoffSettings(dataDir),
  voice,
  hear,
  webRoot: production ? resolve(import.meta.dirname, "../dist") : undefined,
  remoteKey,
  publicOrigin,
});

// Bound to loopback on purpose: other devices reach it only through the tunnel, which accessGuard checks.
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, (info) => {
  console.log(`DeepRead API listening on http://127.0.0.1:${info.port} (data: ${dataDir})`);
  if (envFiles.length > 0) console.log(`Settings from ${envFiles.join(" and ")}.`);
  if (publicOrigin) console.log(`Published at ${publicOrigin}: anyone can open it there, and each profile's code guards its books.`);
  const where =
    storage.kind === "r2" ? `the R2 bucket ${storage.bucket}${storage.prefix ? ` (in ${storage.prefix})` : ""}` : "the data folder";
  console.log(`Books are kept in ${where}${storage.limit === null ? "." : `, up to ${formatBytes(storage.limit)}.`}`);
  if (storage.encryptionKey) console.log("Books are encrypted at rest.");
  if (accounts) void logProfiles(accounts);
  const helper = ai.providers.find((provider) => provider.id === ai.active);
  console.log(
    helper
      ? `Explanations by ${helper.name}${helper.detail ? ` (${helper.detail})` : ""}.`
      : "No AI helper found (Claude Code, Codex or an API key): reading works, explanations do not.",
  );
  if (accounts) console.log("Each reader uses the AI helpers the admin gives them, on the admin page.");
  // Books added before covers were kept get theirs now, in the background, while the app already answers.
  void addMissingCovers();
  void resumeReviews();
  // The Collections: the big catalogue is read and the shelves asked for before anyone opens the window.
  warmCollections();
});

async function resumeReviews() {
  try {
    if (!readers.accounts) return await pdfReview.jobs.resume("", readers.library);
    const { profiles } = readers.accounts;
    for (const profile of await profiles.list()) {
      await pdfReview.jobs.resume(profile.id, profiles.library(profile.id)).catch(() => {
        console.warn("Could not resume PDF reviews for a library.");
      });
    }
  } catch {
    console.warn("Could not look for pending PDF reviews.");
  }
}

async function logProfiles({ profiles }: Accounts): Promise<void> {
  const count = (await profiles.list()).length;
  console.log(`Profiles are on: ${count} profile${count === 1 ? "" : "s"}.`);
  if (adminPasskey.length < STRONG_PASSKEY_CHARS) {
    console.warn(`ADMIN_PASSKEY is weak: it opens every profile, so make it at least ${STRONG_PASSKEY_CHARS} characters long.`);
  }
}

async function addMissingCovers(): Promise<void> {
  try {
    // One library at a time: each draws its covers one book at a time too, so this never loads the computer.
    for (const each of await allLibraries()) await each.addMissingCovers(renderCover);
  } catch (error) {
    console.warn("could not look for the covers of older books:", error);
  }
}

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  pdfReview.jobs.stop();
  llm.close();
  hear?.close();
  await translator.flush();
  // The last wrong code is saved before the process goes, so stopping the server never lifts a lock.
  await accounts?.profiles.flush();
  server.close();
  // Open SSE streams would keep the server alive; they are being cancelled, so do not wait for them.
  setTimeout(() => process.exit(0), 500).unref();
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
