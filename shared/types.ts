import type { BookReview } from "./pdf-review.ts";

// Contract shared by the server and the web app.
// The parser produces `ParsedBook`; the library stores it and serves the views below.

export type Block = {
  /** Stable within the book, e.g. "c3-b12". */
  id: string;
  type: "heading" | "paragraph" | "code" | "image" | "table";
  /** A list item keeps its printed marker and its exact selectable text. A footnote block holds the note's own text. */
  format?: "list-item" | "figure-text" | "caption" | "footnote";
  /** Running matter hidden by review stays in storage but out of reading, speech and search. */
  hidden?: true;
  /** Font size is relative to the book's body size; content offsets always refer to text. */
  style?: { align?: "left" | "center" | "right" | "justify"; fontFamily?: "serif" | "sans-serif" | "monospace"; fontSize?: number; bold?: boolean; italic?: boolean };
  /** Inline styles retain exact offsets into text, including reconstructed spaces. */
  runs?: { start: number; end: number; bold?: boolean; italic?: boolean; underline?: boolean; fontFamily?: "serif" | "sans-serif" | "monospace" }[];
  /** UTF-16 marker ranges and the footnote block each one opens. The marker remains in text. */
  noteRefs?: { start: number; end: number; target: string }[];
  /** Conservative table detection; text uses tabs between cells and newlines between rows. */
  rows?: string[][];
  /** Figures use book-relative asset paths; the parser initially supplies a PNG data URL. */
  image?: { src: string; width: number; height: number; alt: string; ocrText?: string; layout?: "full" | "float-left" | "float-right" };
  /** An image block with no image: `page` could not be read, and here the reader is told so and offered the original page. */
  unread?: true;
  /** Headings only. */
  level?: 1 | 2 | 3;
  /** Clean text: de-hyphenated, no running headers, footers or page numbers. */
  text: string;
  /** 1-based PDF page where the block starts. For EPUB this is the chapter ordinal, not a printed page. */
  page: number;
};

/**
 * Where a section sits: the book's own text, or the matter around it (title page, copyright, contents before it;
 * notes, index, licence after it). The reader opens past front matter, and neither kind counts as reading.
 */
export type SectionKind = "front" | "body" | "back";

export type Chapter = {
  id: string;
  title: string;
  /** Absent in books parsed before sections had kinds; read it as "body". */
  kind?: SectionKind;
  /** 1-based PDF bounds. For EPUB both are the chapter ordinal. */
  startPage: number;
  endPage: number;
  blocks: Block[];
};

/** Who made this edition and on what terms, as the EPUB itself says. */
export type Edition = {
  translators: string[];
  sources: string[];
  rights: string | null;
};

export type ParsedBook = {
  /** EPUB only, and absent when the file says none of it. */
  edition?: Edition;
  title: string;
  author: string | null;
  /** The publication's BCP 47 language when the source supplies one. */
  language?: string;
  /** PDF page count. For EPUB this is the chapter count; page fields are chapter ordinals. */
  pageCount: number;
  /** Printed labels keyed by the 1-based PDF page. Pages without a reliable label are absent. */
  pageLabels?: Record<string, string>;
  /** No chapters were found in the file, so DeepRead split it into parts ("Part 1"). */
  madeParts?: true;
  chapters: Chapter[];
  /** Human-readable notes about parsing compromises, shown to the reader. */
  warnings: string[];
};

/** Why a PDF could not be turned into a book. */
export type ParseErrorKind = "scanned" | "encrypted" | "invalid" | "empty";

export type ChapterSummary = {
  id: string;
  title: string;
  /** Absent in books parsed before sections had kinds; read it as "body". */
  kind?: SectionKind;
  startPage: number;
  endPage: number;
  wordCount: number;
  /** The first words of a part DeepRead made itself, since "Part 2" alone says nothing about it. */
  opening?: string;
};

export type ReadingProgress = {
  chapterId: string;
  blockId: string;
  /**
   * Where the line the reader was on starts in the block's text, in characters: the same text whatever the window
   * width or text size. Absent in progress saved before it was kept; read it as the block's start.
   */
  offset?: number;
  updatedAt: string;
  /** Title of that chapter, so the library can say where the reader stopped. */
  chapterTitle: string;
  /** How far through the whole book the reader is, 0 to 100, counted the way the reader's top bar counts it. */
  percent: number;
  /** The `mark` of the save that brought it (PlaceSeen). */
  mark?: string;
  /** Where the reader was before a page that did not know of it saved this place. Kept until they have been told. */
  left?: LeftPlace;
};

/** A place the reader read to, replaced by a page that had never seen it: another device's, or one left open for long. */
export type LeftPlace = {
  chapterId: string;
  blockId: string;
  /** Where `quote` starts in the block's text. */
  offset: number;
  /** The first words from there on: they are marked for the reader who goes back, and a place whose words are gone is not opened. */
  quote: string;
  chapterTitle: string;
  /** When it was replaced. It also names it: the reader is told of each once. */
  at: string;
};

/** For how long a replaced place is worth telling of. After a week the reader has gone on, and it would come up out of nowhere. */
export const LEFT_PLACE_DAYS = 7;

/** What a page says with a place it saves, so that the server knows when it replaces one the page has never seen. */
export type PlaceSeen = {
  /** `updatedAt` of the server's place this browser last opened the book at or saved; null when there was none. Absent: it cannot say. */
  known?: string | null;
  /**
   * The same on every save until one is answered, then a new one. A save whose answer was lost is then still known as
   * this browser's own. It names no device: it lasts from one answer to the next.
   */
  mark?: string;
  /** `at` of the replaced place the reader has been told of and is done with. */
  settled?: string;
};

/** A reader's manual shelf state, independent of how far they have scrolled. */
export type ReadingStatus = "saved" | "reading" | "finished";

/** A bounded reminder of the exact saved position shown on the shelf. */
export type ResumeContextResponse = {
  chapter: { id: string; title: string } | null;
  context: {
    state: "ready" | "start" | "missing";
    excerpt: string;
    highlight: { quote: string; page: number; blockId: string; offset: number } | null;
  } | null;
  noteError: string | null;
};

export type BookSummary = {
  /** Absent on older books and means PDF. */
  sourceFormat?: "pdf" | "epub";
  review?: BookReview;
  id: string;
  title: string;
  author: string | null;
  pageCount: number;
  chapterCount: number;
  wordCount: number;
  addedAt: string;
  progress: ReadingProgress | null;
  readingStatus: ReadingStatus;
  /** The stored cover is served at /api/books/<id>/cover. Without one the library draws a cover. */
  hasCover: boolean;
  /**
   * When the reader chose a picture of their own for the cover: it goes in the cover's address, and tells the copy kept
   * on a device from the cover now (public/sw.js), so the cover's bytes never change without it. Absent while the cover
   * is the book's own (or none).
   */
  coverAt?: string;
  /**
   * The chapter the book opens at while it has no place saved: its first section of real reading (openingChapter in
   * src/reader/book.ts), so the shelf can start loading it on the tap. Absent for books added before it was kept.
   */
  openingChapterId?: string;
  /** Changes when the book's PDF is read again: a place kept in an older text does not fit this one. Absent before that. */
  textVersion?: string;
  /** A PDF that was read before the import knew what it knows now, with its file still kept: Fix broken text can read it better. Absent otherwise, for every EPUB, and on the shelf of an owner who shares the book with someone now, where a Fix may be refused. */
  oldReading?: true;
  /**
   * The Project Gutenberg number of a book added from the free classics: its source may rebuild the file, so the hash
   * alone cannot tell that the book is already here. Absent for every other book.
   */
  catalogId?: string;
  /** When the reader pinned the book to the top of their library; absent when it is not pinned. Pins are the reader's own, shared books included. */
  pinnedAt?: string;
  /**
   * Who shared this book with the reader; absent for their own books. A shared book is read only, its `addedAt` is when
   * it was shared, and its `progress` is the reader's own.
   */
  sharedBy?: PublicProfile;
};

export type BookDetail = BookSummary & {
  chapters: ChapterSummary[];
  warnings: string[];
  /** The PDF's pages that could not be read, by physical page. Absent when every page was. */
  unreadPages?: number[];
  language?: string;
  edition?: Edition;
  /** Printed labels by 1-based physical PDF page, for example "47" or "xii". */
  pageLabels?: Record<string, string>;
  /** The file named no chapters, so DeepRead split the book into parts. */
  madeParts?: true;
};

/** What the reader can correct about a book. A missing field stays as it is; an empty or null author clears it. */
export type BookUpdate = {
  title?: string;
  author?: string | null;
};

export type ApiError = {
  error: string;
  message: string;
  /** What was wrong with the request, for whoever writes to the API. No page shows it. */
  detail?: string;
};

/** Languages the reader can pick as their own. Code is BCP 47, name is what prompts use. */
export const LANGUAGES = {
  bn: "Bangla",
  hi: "Hindi",
  ur: "Urdu",
  ar: "Arabic",
  es: "Spanish",
  fr: "French",
  id: "Indonesian",
  tr: "Turkish",
} as const;

export type LangCode = keyof typeof LANGUAGES;

export const DEFAULT_LANG: LangCode = "bn";

/** The AI tools DeepRead can answer with, in the order it prefers them. */
export const AI_PROVIDERS = { claude: "Claude Code", codex: "Codex", openrouter: "API Model" } as const;

/** What each helper is, for the admin who gives it to readers. */
export const AI_PROVIDER_HELP = {
  claude: "Claude Code on this computer, with the admin's Claude account.",
  codex: "Codex on this computer, with the admin's ChatGPT account.",
  openrouter: "An API call to an AI model on the admin's key, not anyone's Claude or Codex sign-in.",
} as const;

export type AiProviderId = keyof typeof AI_PROVIDERS;

export function isAiProviderId(value: unknown): value is AiProviderId {
  return typeof value === "string" && Object.hasOwn(AI_PROVIDERS, value);
}

/**
 * Which AI helpers can answer, and which one does (null: none can). A command-line tool can answer when it is installed on
 * this computer; the API model, when the admin has given it a key and a model. With profiles on, a reader may use only
 * the helpers the admin gave them, and `allowed` says which.
 */
export type AiStatus = {
  /** With profiles: the admin's name, whose helpers these are. A reader is told they are using "Arafat's Claude Code". */
  owner?: string;
  active: AiProviderId | null;
  providers: Array<{
    id: AiProviderId;
    name: string;
    installed: boolean;
    /** For the API model: the model that answers, or what it still needs. */
    detail?: string;
    /** With profiles: whether the admin gave this reader the helper. Absent when nothing limits who may use it. */
    allowed?: boolean;
    /** With profiles: this reader has asked the admin for it, and the admin has not answered. */
    requested?: boolean;
  }>;
  /** The models this reader may put a question about the book to. Absent when there is nothing to choose between. */
  ask?: AskModels;
};

/** A model that answers questions about the book, as a reader is told of it: never an address or any part of a key. */
export type AskModel = {
  /** A pick of the server's own making ("service:model"), or the id of a command-line helper. */
  id: string;
  name: string;
  /** What the admin calls the service it is asked through. Absent for a command-line helper. */
  service?: string;
  /** Who makes the model and in which country, where DeepRead knows. */
  maker?: string;
};

/** `usual` is the id of the one that answers when the reader picks none. It is always in `models`. */
export type AskModels = { usual: string; models: AskModel[] };

/** A model the admin picked from a service. Readers may choose it in Ask while it is offered. */
export type ApiServiceModel = { id: string; name: string; offered: boolean };

/**
 * What someone may use of the API services: everything for the admin and for a library without profiles, and for a reader
 * what the admin shared with them. "work" is every model on offer in that service, also one added later; "work:gpt" is that
 * one model alone, on offer to others or not (sharedOf in apiReach.ts reads them). A service is the admin's alone until it is shared.
 */
export type ServiceReach = "all" | readonly string[];

/** One API service on the admin page. The key itself is never sent to a browser. */
export type ApiServiceView = {
  id: string;
  /** What readers see it called. */
  name: string;
  baseUrl: string;
  keySet: boolean;
  keySource: "admin" | "env" | null;
  /** The last four characters of the key. */
  keyHint: string | null;
  /** It has the key it needs, or needs none, so its models can be asked. */
  canAnswer: boolean;
  models: ApiServiceModel[];
  /** US dollars the key has spent and may spend, when the service is OpenRouter and it says. */
  balance?: { used: number; limit: number | null };
};

/** `null` takes the key away. `models` is the whole list as it should be; the server gives each its name. */
export type ApiServicePatch = { name?: string; apiKey?: string | null; models?: { id: string; offered: boolean }[] };

export type NewApiService = { name: string; baseUrl: string; apiKey?: string };

/** What the admin page shows of the OpenRouter helper. The key itself is never sent to a browser. */
export type OpenRouterView = {
  keySet: boolean;
  /** Where the key in use comes from: what the admin saved wins over .env. */
  keySource: "admin" | "env" | null;
  /** The last four characters of the key, so the admin can tell which one is in use. */
  keyHint: string | null;
  model: string | null;
  modelSource: "admin" | "env" | null;
  /** The most requests a reader without a limit of their own may make of it in a day; 0 for no limit. The admin's own profile is never held to it. */
  dailyLimit: number;
  /** Requests made today, by reader id. */
  usedToday: Record<string, number>;
  /** The same requests by the model that was asked ("service:model"), which may have been taken away since. */
  modelsToday: Record<string, Record<string, number>>;
  /**
   * Where the model is asked: the address of an OpenAI-compatible Chat Completions API, without /chat/completions.
   * OpenRouter (https://openrouter.ai/api/v1) unless the admin or .env points it at another, such as OpenAI, DeepSeek,
   * Groq, or Ollama and LM Studio on a computer of the admin's own.
   */
  baseUrl: string;
  /** Where the address in use comes from: what the admin saved wins over .env; null is the OpenRouter default. */
  baseUrlSource: "admin" | "env" | null;
  /** Every service the admin has set up. The first is the one the fields above describe. */
  services: ApiServiceView[];
  /** The model that answers everything unless a reader picks another in Ask, as "service:model"; null while there is none. */
  usual: string | null;
  /** The name of that model. */
  usualName: string | null;
};

/** The address the API model asks when nothing else is set. */
export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

/**
 * How a chapter is put into the reader's language under each paragraph. `ai` is the AI the admin chose for it, which reads the
 * book's own words around each paragraph and so gets the meaning, the voice and who is speaking to whom; it never falls
 * back for text (code, tables and text with no words are still left to the services). `auto` asks that AI for a
 * reader the admin allows it, then Microsoft, then Google. `microsoft` and `google` are the free
 * public services alone, a paragraph at a time with no context.
 */
export const TRANSLATION_ENGINES = ["auto", "ai", "microsoft", "google"] as const;
export type TranslationEngine = (typeof TRANSLATION_ENGINES)[number];

/** What made a translation: the AI helper, or one of the free services. */
export type TranslationMaker = "ai" | "microsoft" | "google";

/** The admin's choice for chapter translation, which holds for every reader. */
export type TranslationSettings = {
  /** Whether readers may show a chapter's translation. The admin's own profile always may. */
  enabled: boolean;
  engine: TranslationEngine;
};

/**
 * One thing the admin can have a book translated by: a tool on the server ("claude/opus", "codex"), a model of one of their
 * API services ("service:model"), or a free service ("microsoft", "google"). `group` is what it is listed under. One that is
 * not `ready` is not on this server: it is shown, so the admin knows it could be, and cannot be chosen.
 */
export type TranslatorChoice = { id: string; name: string; group: string; ready: boolean };

/**
 * What the admin chose, by its id in `choices`, or null for the usual one, whose name is `usual`. A choice that is no longer
 * there is still told, and the usual one translates meanwhile.
 */
export type TranslatorPick = { model: string | null; usual: string | null; choices: TranslatorChoice[] };

/** The admin's view of chapter translation: `model` is the AI that translates every book without a choice of its own. */
export type AdminTranslationSettings = TranslationSettings & TranslatorPick;

/** The admin's choice for Open in ChatGPT: whether readers get the button that hands a deep dive to an outside chat. */
export type HandoffSettings = { enabled: boolean };

/** A chapter's paragraphs and headings in one language, by block id. Kept with the book, so each is translated once. */
export type ChapterTranslation = {
  lang: LangCode;
  blocks: Record<string, string>;
  /** Which service made most of the translations sent this time. */
  engine: TranslationMaker;
  /**
   * False while an AI helper is still working through the chapter: `blocks` holds the paragraphs done so far and the
   * reader asks again for the rest. Absent or true: the chapter is whole.
   */
  complete?: boolean;
};

/** The admin's try of the chosen service on one sentence, to see that it works and how it reads. */
export type TranslationTest =
  | { ok: true; engine: TranslationMaker; ms: number; sample: string; translation: string }
  | { ok: false; message: string };

/** The admin page's view, with which helper answers for everyone right now, and what the key has spent when OpenRouter says. */
export type OpenRouterAdminView = OpenRouterView & {
  active: AiProviderId | null;
  /** US dollars the key has spent and may spend (limit is null for a key with none). Absent when OpenRouter cannot say. */
  balance?: { used: number; limit: number | null };
};

/** A reader's request for an AI helper, waiting for the admin to approve it or turn it down. */
export type AiRequest = { profile: PublicProfile; helper: AiProviderId; requestedAt: string };

/** `null` takes away what the admin saved, which goes back to what .env says; a missing field stays as it is. */
export type OpenRouterPatch = { apiKey?: string | null; model?: string | null; dailyLimit?: number | null; baseUrl?: string | null };

export type OpenRouterModel = {
  id: string;
  name: string;
  free: boolean;
  /** US dollars for a million tokens in and out; null where OpenRouter prices it by what the request turns out to need. */
  promptPerMillion: number | null;
  completionPerMillion: number | null;
};

export type OpenRouterTest =
  | {
      ok: true;
      model: string;
      ms: number;
      /** What the key has spent and may spend, in US dollars, when OpenRouter says (limit is null for a key with none). */
      balance?: { used: number; limit: number | null };
    }
  | { ok: false; message: string };

/** Fast, keyless lookup shown the instant a word is tapped. */
export type QuickTranslation = {
  text: string;
  translation: string;
  lang: LangCode;
};

/** What the reader asked the AI to do with a piece of the book. */
export type ExplainMode =
  /** Meaning of one word or phrase in this sentence. */
  | "word"
  /** Rewrite the passage in plain, simple language. */
  | "simple"
  /** Explain with a concrete everyday example. */
  | "example"
  /** Explain in the reader's own language. */
  | "native"
  /** Go deeper: the people or the idea under the passage, with scenes from everyday life. */
  | "deep";

/** The highlighter colours a reader can mark a passage with, in the order the selection bar offers them. */
export const HIGHLIGHT_COLORS = ["yellow", "green", "blue", "pink"] as const;

export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];

export function isHighlightColor(value: unknown): value is HighlightColor {
  return typeof value === "string" && (HIGHLIGHT_COLORS as readonly string[]).includes(value);
}

/** What every note keeps: the passage it is about. */
type NotePassage = {
  id: string;
  chapterId: string;
  blockId: string;
  /** The text the reader selected. */
  quote: string;
  /** The language it was made in. A question card keeps it: picking another language later must not ask again. */
  lang: LangCode;
};

export const MAX_REFLECTION_CHARS = 5_000;
export const MAX_SAVED_ANSWER_CHARS = 20_000;

/** A question the reader asked about a passage, shown as a card in the margin. */
export type QuestionNote = NotePassage & {
  mode: ExplainMode;
  /** Absent on legacy questions saved before passage offsets were recorded. */
  offset?: number;
  /** The answer the reader chose to keep in their notebook ("Save to notebook"). Only this one is listed there. */
  savedAnswer?: string;
  /**
   * The answer as it finished, kept with the card without the reader doing anything, so the card shows it at once, never
   * asks the AI again, and is as light as any text. It is not in the notebook: that is `savedAnswer`.
   */
  answer?: string;
};

/** The reader's own words at an exact character offset in a paragraph. */
export type ReflectionNote = NotePassage & { mode: "reflection"; offset: number; text: string };

/** A passage the reader marked in a highlighter colour. Theirs alone: it never goes to the AI. */
export type HighlightNote = NotePassage & {
  mode: "highlight";
  color: HighlightColor;
  /** Where the quote starts in block `blockId`'s text, in characters: the same words can come twice in a paragraph. */
  offset: number;
};

/** What the reader keeps with a book, one change at a time (shared/notes.ts). */
/** A passage the reader marked to come back to. */
export type BookmarkNote = NotePassage & { mode: "bookmark"; offset: number };

/** What an answer may draw on: the text up to the passage asked about, or the whole book. */
export type AskScope = "read" | "book";

/**
 * A line of the book under an answer. DeepRead found it there: `quote` is the book's own text, `offset` into the block.
 * `before` and `after` are the words around it in the same block, cut at a word with "…" where the block goes on.
 * `part` is how far into its chapter the line stands, 0 to 1 (partOfChapter in shared/bookPlace.ts).
 */
export type AskSource = { chapterId: string; blockId: string; offset: number; quote: string; before: string; after: string; part: number };

/** Which model wrote an answer, as it was called when it answered. `id` is the pick that asks it again. */
export type AskAnswerer = { id: string; name: string; service?: string };

/**
 * One question and its finished answer. "[[1]]" in `answer` is where source 1 stands, and every mark has its source.
 * `by` is the model that wrote it; answers kept before DeepRead noted it have none. A turn with `again` is another
 * model's answer to the question of the turn before it, so it is not a question of its own.
 */
export type AskTurn = { question: string; scope: AskScope; answer: string; sources: AskSource[]; by?: AskAnswerer; again?: true };

/** The most answers one question may have, each from a model of its own. */
export const MAX_ASK_ANSWERS = 3;
export const MAX_ASK_MODEL_ID_CHARS = 160;
export const MAX_ASK_MODEL_NAME_CHARS = 120;

export const MAX_ASK_QUESTION_CHARS = 500;
export const MAX_ASK_ANSWER_CHARS = 4_000;
export const MAX_ASK_SOURCES = 6;
export const MAX_ASK_SOURCE_CHARS = 300;
/** The most of the book kept on each side of a source's line, its "…" with it. */
export const MAX_ASK_AROUND_CHARS = 60;
/** Questions an answer leads on to, offered under it. They are never kept with the note. */
export const MAX_ASK_NEXT = 2;
export const MAX_ASK_NEXT_CHARS = 80;
/** Questions in one thread. Past it the reader starts a new one. */
export const MAX_ASK_TURNS = 8;

/**
 * The reader's own questions about a passage, with their answers. It is kept once its first answer has finished, so there
 * is always a turn, and opening the book again never asks again. A chapter's own Ask box has no passage: its `quote` is
 * empty, and `blockId` is the chapter's last readable block.
 */
export type AskNote = NotePassage & {
  mode: "ask";
  offset?: number;
  turns: AskTurn[];
  /** The reader put it in their notebook. Until then it only stays with its passage. */
  saved?: true;
};

export type Note = QuestionNote | HighlightNote | ReflectionNote | BookmarkNote | AskNote;

/**
 * A word the reader chose to keep, with the line of the book they met it in. It belongs to the reader, not to the book:
 * the titles are copied into it, so it stays whole when the book is removed. How changes to the list apply, and the
 * lengths of its fields, are in words.ts.
 */
export type KeptWord = {
  id: string;
  /** As it stands in the line: a word, or a short term ("a priori"). */
  word: string;
  /** What it means in that line, in `lang`. */
  native: string;
  /** What it means in that line, in simple English. Absent when only the dictionary could answer. */
  meaning?: string;
  lang: LangCode;
  /** The sentence it was met in, cut around the word when long, and where the word starts in it. */
  line: string;
  lineOffset: number;
  /** As the reader's shelf names the book. */
  bookId: string;
  bookTitle: string;
  chapterId: string;
  chapterTitle: string;
  blockId: string;
  /** Where it starts in its paragraph, as notes count it: tells apart the same word twice in one. */
  offset: number;
  /** ISO 8601. */
  keptAt: string;
};

/**
 * One of the two passages of a connection. It belongs to the reader, not to the book: the words and the titles are
 * copied into it, so it stays whole when the note it was saved with, or the book, is gone.
 */
export type ConnectedPassage = {
  /** As the reader's shelf names the book. */
  bookId: string;
  bookTitle: string;
  chapterId: string;
  chapterTitle: string;
  /** The paragraph it starts in; a passage may run on into the ones after it. */
  blockId: string;
  /** Where it starts in that paragraph, as notes count it. Absent only for an answer saved before notes kept it. */
  offset?: number;
  quote: string;
};

/** Two passages the reader put together, with their own words on why. How changes to the list apply is in connections.ts. */
export type Connection = {
  id: string;
  /** The passage the reader started from, then the one they chose for it. */
  ends: [ConnectedPassage, ConnectedPassage];
  /** Absent until the reader writes it. */
  why?: string;
  /** ISO 8601. */
  madeAt: string;
};

/** How much room the books take, where they are kept, and the most they may take (null: no limit). */
export type StorageUsage = {
  /** This reader's books. */
  used: number;
  /** Everyone's books together: the limit is shared. The same as `used` when there are no profiles. */
  total: number;
  limit: number | null;
  where: "local" | "r2";
};

/** What a reader is told about the room: their own books only, never what other profiles keep. */
export type StorageView = Omit<StorageUsage, "total">;

/** The built-in pictures a profile can wear. src/profiles/avatars.tsx draws each one. */
export const AVATAR_PRESETS = [
  "smile-blue",
  "smile-amber",
  "shades-teal",
  "cat-rose",
  "owl-violet",
  "robot-mint",
  "star-coral",
  "moon-navy",
] as const;

export type AvatarPreset = (typeof AVATAR_PRESETS)[number];

/** A built-in picture, and an uploaded photo that wins over it while there is one. */
export type ProfileAvatar = {
  preset: AvatarPreset;
  /** Changes with every upload, so the photo's address changes too: /api/profiles/<id>/avatar?v=<photo>. Null: no photo. */
  photo: string | null;
};

/** What anyone may see of a profile: the "Who's reading?" page shows these before anyone signs in. */
export type PublicProfile = {
  id: string;
  name: string;
  avatar: ProfileAvatar;
  /** The admin's profile: its code is ADMIN_PASSKEY, and signing in with it opens /admin. */
  admin: boolean;
  /** The small label shown beside the name: whatever the admin gave this profile, "Admin" for the admin's until then, else none. */
  badge: string | null;
};

/** Someone a book is shared with, and since when. */
export type BookShare = { profile: PublicProfile; sharedAt: string };

/** The reader's sharing page: the books they share and with whom, and the books shared with them. */
export type SharingOverview = {
  given: Array<SharedBookInfo & { with: BookShare[] }>;
  /** `bookId` is the id the book goes by on the reader's shelf. */
  received: Array<SharedBookInfo & { from: PublicProfile; sharedAt: string }>;
};

/** Enough of a book to show its cover and name it. */
type SharedBookInfo = { bookId: string; title: string; author: string | null; hasCover: boolean; coverAt?: string };

/** One share as the admin dashboard lists it. */
export type AdminShare = { owner: PublicProfile; recipient: PublicProfile; bookId: string; title: string; sharedAt: string };

/** Words a friend highlighted in a book the two share: characters `start` to `end` of the block, which read `text` in the owner's copy. */
export type FriendMark = { chapterId: string; blockId: string; start: number; end: number; text: string };

/**
 * The other side of a shared book, its owner or a reader of it. `showing`: this reader lets them see their highlights
 * in it; `looking`: this reader wants to see theirs; `shown`: they let this reader. `marks` is empty unless both are so.
 */
export type Friend = { profile: PublicProfile; showing: boolean; looking: boolean; shown: boolean; marks: FriendMark[] };

/** A profile as the admin dashboard shows it. */
export type AdminProfile = PublicProfile & {
  /** The AI helpers the admin gave this profile. The admin's own can use every one that works. */
  ai: AiProviderId[];
  /** What the admin shares with this profile of the API services, as ServiceReach lists it. `ai` has the API Model exactly while there is something. */
  aiServices: string[];
  /** Whether AI translates chapters for this profile. The admin decides, person by person; the admin's own always may. */
  aiTranslation: boolean;
  /** The most requests of the API services this profile may make in a day; 0 for no limit. Absent for the limit everyone has. */
  aiDailyLimit?: number;
  /** The helper this profile picked, which answers it first while it can. Null without a pick. */
  aiChoice: AiProviderId | null;
  /** The helpers this profile has asked for, and the admin has not answered. */
  aiRequested: AiProviderId[];
  createdAt: string;
  bookCount: number;
  /** Bytes its books take. */
  used: number;
};

/** Who is reading in this browser, until `expiresAt` (30 days after signing in). */
export type Session = {
  profile: PublicProfile;
  /** Whether /admin opens: true for the admin, and for the admin while viewing as someone else. */
  admin: boolean;
  /** The admin, while they view DeepRead as `profile`. */
  impersonatedBy: PublicProfile | null;
  expiresAt: string;
};

/**
 * "single": no profiles (ADMIN_PASSKEY is not set), so DeepRead opens straight to its one library.
 * "profiles": everyone picks a profile and gives its code; `session` is null until they do.
 */
export type SessionInfo = { mode: "single" } | { mode: "profiles"; session: Session | null };

export type NewProfile = { name: string; code: string; preset: AvatarPreset; badge?: string };

/** A missing field stays as it is; an empty badge takes the badge away. A new code signs that profile out everywhere. */
export type ProfileUpdate = {
  name?: string;
  code?: string;
  preset?: AvatarPreset;
  badge?: string;
  /**
   * The AI helpers this profile may use, replacing the list. Giving one answers a request for it. Leaving the API Model out
   * stops sharing every service; it is given by sharing a service, so it cannot be put in here for a profile that has none.
   */
  ai?: AiProviderId[];
  /** Turns down these requests for a helper, without giving it. */
  aiDismiss?: AiProviderId[];
  /** Whether AI may translate chapters for this profile. */
  aiTranslation?: boolean;
  /** The most requests of the API services this profile may make in a day; 0 for no limit, null for the limit everyone has. */
  aiDailyLimit?: number | null;
};

export type ExplainRequest = {
  bookId: string;
  chapterId: string;
  blockId: string;
  /** The exact text the reader tapped or selected. */
  selection: string;
  mode: ExplainMode;
  lang: LangCode;
};

/**
 * "check": the questions after a run of speed reading, on only the text of that run. "reminder": "Last time you read", two or
 * three sentences on what the reader read last, from only the text before their place.
 */
export type ChapterAidKind = "preview" | "recap" | "quiz" | "closing" | "check" | "reminder";

/** A place in a chapter's text: a block the reader's app shows, and how far into its text. */
export type TextPlace = { blockId: string; start: number };

/** A check asks this many questions, and is not made on less text than this many words. */
export const CHECK_QUESTIONS = 3;
export const MIN_CHECK_WORDS = 100;

/** A reminder is worth asking for after this many days away, and is not written when fewer words than this were read. */
export const REMINDER_AWAY_DAYS = 2;
export const MIN_REMINDER_WORDS = 500;

export type QuizQuestion = {
  question: string;
  options: string[];
  /** Index into `options`. */
  answer: number;
  /** Why that answer is right, in simple words. */
  why: string;
};

export type ChapterAid =
  | { kind: "preview"; text: string }
  | { kind: "recap"; text: string }
  | { kind: "quiz"; questions: QuizQuestion[] }
  /** Exactly CHECK_QUESTIONS of them. */
  | { kind: "check"; questions: QuizQuestion[] }
  /** The quiet line at the end of a main chapter: plain text, one or two sentences, always English. */
  | { kind: "closing"; text: string }
  /**
   * Plain text, "[[1]]" in it where source 1 stands. Empty when there is none: too little was read, or only a kept one
   * was wanted and none is kept or the reader has no helper. `writable`: none is kept, and one can be asked for.
   */
  | { kind: "reminder"; text: string; sources: AskSource[]; writable?: true };

/** `chapterId`, `blockId`, `quote` and `offset` are the note's: with the scope "read" they are where the text sent ends. */
export type AskRequest = {
  bookId: string;
  chapterId: string;
  blockId: string;
  quote: string;
  offset?: number;
  question: string;
  scope: AskScope;
  /** The thread so far, oldest first, as it is kept. */
  history: { question: string; answer: string }[];
  /** The model to answer this one question, by its id in AskModels. Absent: the reader's usual one. */
  model?: string;
  lang: LangCode;
};

/**
 * The text a check asks about, by its place and never as text: the server cuts it from the chapter itself. It runs from
 * `from` up to `to`, where the reading stopped, and both are in the chapter named.
 */
export type SpeedCheckRequest = {
  bookId: string;
  chapterId: string;
  from: TextPlace;
  to: TextPlace;
  lang: LangCode;
};

export type ChapterAidRequest = {
  bookId: string;
  chapterId: string;
  lang: LangCode;
  /** Ignore the cached answer and generate a fresh one. */
  refresh?: boolean;
  /** Of a recap or a reminder: write it in `lang`, the language the reader has the page in, and not in English. */
  own?: boolean;
} & (
  | { kind: Exclude<ChapterAidKind, "check" | "reminder"> }
  | ({ kind: "check" } & Pick<SpeedCheckRequest, "from" | "to">)
  /** `at`: the reader's saved place, where the text a reminder is written from ends. `keptOnly`: never ask the AI, only give one that is kept. */
  | { kind: "reminder"; at: TextPlace; keptOnly?: boolean }
);

export type SpeechBoundary = {
  /** Milliseconds from the start of the audio. */
  offsetMs: number;
  durationMs: number;
  text: string;
};
