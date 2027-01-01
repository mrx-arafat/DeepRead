import type { Ai } from "./ai.ts";
import type { Translation } from "./chapter-translation.ts";
import type { CoverImage } from "./cover.ts";
import type { HandoffSettingsStore } from "./handoff-settings.ts";
import type { Hear } from "./hear.ts";
import type { FetchBook } from "./catalog-fetch.ts";
import type { Library, NewBook } from "./library.ts";
import type { OpenRouter } from "./openrouter.ts";
import type { EpubParsedBook } from "./parser/parseEpub.mjs";
import type { ReviewJobs } from "./pdf-review/jobs.ts";
import type { ReviewSettings } from "./pdf-review/settings.ts";
import type { Profiles } from "./profiles.ts";
import type { QuickTranslate } from "./translate.ts";
import type { Voice } from "./voice.ts";

/** Implemented in parser/. Throws ParseError for PDFs that cannot become a book. */
export type ParsePdf = (filePath: string) => Promise<NewBook["parsed"]>;

/** Implemented in parser/. The EPUB cover is separated before the parsed book is stored. */
export type ParseEpub = (filePath: string) => Promise<EpubParsedBook>;

/** Implemented in cover.ts. Page 1 of the PDF as the book's cover, or null when it has none. Never rejects. */
export type RenderCover = (pdfPath: string) => Promise<CoverImage | null>;

/** Profiles mode, when ADMIN_PASSKEY is set: who may sign in, and the key that signs their session cookies. */
export type Accounts = {
  profiles: Profiles;
  /** From session-token.ts sessionKey: the secret on this computer bound to ADMIN_PASSKEY. */
  sessionKey: Uint8Array;
};

type SharedDeps = {
  pdfReview?: { jobs: ReviewJobs; settings?: ReviewSettings };
  parsePdf: ParsePdf;
  /** How long an upload's request waits for its book before answering with an id (upload-jobs.ts). */
  uploadAnswerMs?: number;
  /** Optional in test wiring; the production server always supplies it. */
  parseEpub?: ParseEpub;
  /** Fetches a free classic; left out, the real one (catalog-fetch.ts). Tests never reach the network. */
  fetchBook?: FetchBook;
  renderCover: RenderCover;
  /** The AI helper that answers, and which ones can. */
  llm: Ai;
  /** The admin's API services, each of which answers the readers it is shared with. */
  openrouter?: OpenRouter;
  quickTranslate: QuickTranslate;
  /** Chapter translation: the admin's choice and the services that translate. Absent: DeepRead has none, and its addresses are unknown. */
  translation?: Translation;
  /** Open in ChatGPT: the admin's choice of whether readers get the button. Absent: everyone does, and the admin's address is unknown. */
  handoff?: HandoffSettingsStore;
  /** The voice box that reads the natural voice for every reader. Absent: this server reads none, and devices use their own. */
  voice?: Voice;
  /** The hearing box that turns what a reader says into words. Absent: this server understands no speech, and readers type. */
  hear?: Hear;
  /** Built web app to serve (production only). Unknown paths fall back to its index.html. */
  webRoot?: string;
  /** When set, devices on other host names (a tunnel) may use the app after unlocking with this key. */
  remoteKey?: string;
  /** When set (DEEPREAD_PUBLIC_URL, as an origin), anyone may use the app at this address, signing in with a profile's code. */
  publicOrigin?: string;
};

/** One library and no sign-in (ADMIN_PASSKEY not set), or profiles, each reading from a library of its own. */
export type AppDeps = SharedDeps &
  (
    | {
        /** The books, in the data folder or an R2 bucket. Made by the caller, which also looks for the covers of books stored before covers were kept. */
        library: Library;
        accounts?: undefined;
      }
    | { accounts: Accounts; library?: undefined }
  );
