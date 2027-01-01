import { Hono } from "hono";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { streamSSE } from "hono/streaming";
import { EXPLAIN_BACK_MAX_CHARS } from "../shared/explain-back.ts";
import { AI_PROVIDERS, CHECK_QUESTIONS, LANGUAGES, MAX_ASK_ANSWER_CHARS, MAX_ASK_MODEL_ID_CHARS, MAX_ASK_QUESTION_CHARS, MAX_ASK_TURNS, MIN_CHECK_WORDS, MIN_REMINDER_WORDS } from "../shared/types.ts";
import type {
  AskAnswerer,
  AskRequest,
  Chapter,
  ChapterAid,
  ChapterAidKind,
  LangCode,
  ParsedBook,
  QuizQuestion,
  TextPlace,
} from "../shared/types.ts";
import { listenBlocks } from "../src/reader/listenBlocks.ts";
import { countWords } from "../src/reader/speed/pace.ts";
import { buildChapterText, buildPassage, cacheKey } from "./ai-inputs.ts";
import type { AppEnv } from "./app-env.ts";
import { answerQuestion, askPassage } from "./ask.ts";
import type { AskEvent, AskParagraph } from "./ask.ts";
import { keptRecap, recapEvents, recapPassage, writeRecap } from "./recap.ts";
import { keptReminder, readSoFar, readToParagraphEnd, wordsIn, writeReminder, type KeptReminder } from "./reminder.ts";
import {
  apiError,
  blockNotFound,
  bookNotFound,
  chapterNotFound,
  EXPLAIN_MODES,
  invalidBody,
  invalidId,
  invalidLang,
  isExplainMode,
  isLangCode,
  isRecord,
  notUnderstood,
  readJsonObject,
  readString,
  runsDeepRead,
} from "./http.ts";
import { isReadableBookId } from "./shares.ts";
import type { Library } from "./library.ts";
import type { Ai, AiAccess } from "./ai.ts";
import { isAiProviderId } from "./ai.ts";
import type { Accounts } from "./deps.ts";
import type { StoredProfile } from "./profiles.ts";
import { completeText, LlmError } from "./llm.ts";
import type { Llm } from "./llm.ts";
import { chapterAidPrompt, checkClosing, closingPrompt, explainBackPrompt, explainPrompt, recapPrompt, reminderPrompt, speedCheckPrompt } from "./prompts.ts";
import type { Prompt } from "./prompts.ts";
import { parseQuiz, validateQuiz } from "./quiz.ts";
import { bookHome } from "./routes-translation.ts";
import { bookStyles, styleNotes } from "./translation-style.ts";
import type { StyleKeeper } from "./translation-style.ts";

const MAX_ID_FIELD = 200;
const MAX_SELECTION_CHARS = 5_000;
const MAX_BODY_BYTES = 1024 * 1024;
const QUIZ_RETRY_HINT =
  "\n\nYour last reply could not be read. Reply with only the JSON array: no code fences, no other text.";
const CLOSING_RETRY_HINT =
  "\n\nYour last reply broke a rule. Reply with only the one or two plain sentences asked for: no praise, no exclamation marks, no markdown, at most 45 words, and the word \"you\" in it.";
const OPENING_WORDS = 120;
/** A longer stretch of text loses its middle before a check is asked on it: 3 questions do not need a whole long run. */
const MAX_CHECK_CHARS = 60_000;

// A Record type makes this list exhaustive: adding a kind to the contract fails to compile until handled here.
const AID_KINDS: Record<ChapterAidKind, true> = { preview: true, recap: true, quiz: true, closing: true, check: true, reminder: true };

const isAidKind = (value: unknown): value is ChapterAidKind =>
  typeof value === "string" && Object.hasOwn(AID_KINDS, value);

/** A reader's question about the book as their app sends it, without its language; or what is wrong with it, in words for invalidBody. */
function readAsk(body: Record<string, unknown>): Omit<AskRequest, "lang"> | string {
  const bookId = readString(body, "bookId", MAX_ID_FIELD);
  const chapterId = readString(body, "chapterId", MAX_ID_FIELD);
  const blockId = readString(body, "blockId", MAX_ID_FIELD);
  const question = readString(body, "question", MAX_ASK_QUESTION_CHARS);
  if (!bookId || !chapterId || !blockId || !question) {
    return `bookId, chapterId, blockId and a question of at most ${MAX_ASK_QUESTION_CHARS} characters are required.`;
  }
  const { quote, offset, scope, history, model } = body;
  if (model !== undefined && (typeof model !== "string" || model === "" || model.length > MAX_ASK_MODEL_ID_CHARS)) return "model must be the id of a model DeepRead offers.";
  // A chapter's own Ask box has no passage: its quote is empty.
  if (typeof quote !== "string" || quote.length > MAX_SELECTION_CHARS) return `quote must be text of at most ${MAX_SELECTION_CHARS} characters.`;
  if (offset !== undefined && !(typeof offset === "number" && Number.isSafeInteger(offset) && offset >= 0)) return "offset must be a whole number, 0 or more.";
  if (scope !== "read" && scope !== "book") return 'scope must be "read" or "book".';
  if (!Array.isArray(history) || history.length >= MAX_ASK_TURNS) return `history must be a list of fewer than ${MAX_ASK_TURNS} turns.`;
  const turns: AskRequest["history"] = [];
  for (const turn of history) {
    const asked = isRecord(turn) ? readString(turn, "question", MAX_ASK_QUESTION_CHARS) : null;
    if (!isRecord(turn) || !asked || typeof turn.answer !== "string" || turn.answer.length > MAX_ASK_ANSWER_CHARS) {
      return "each turn of history must be {question, answer}, within the lengths a note keeps.";
    }
    turns.push({ question: asked, answer: turn.answer });
  }
  return { bookId, chapterId, blockId, quote, ...(offset !== undefined && { offset }), question, scope, history: turns, ...(model !== undefined && { model }) };
}

/** What whoever asked is told of a model failure. A reader who cannot act on the reason hears what to do instead, and the log keeps the reason. */
function failureMessage(c: Context<AppEnv>, error: LlmError): string {
  if (error.readerMessage === undefined || runsDeepRead(c)) return error.message;
  console.warn(`the AI helper failed for a reader: ${error.message}`);
  return error.readerMessage;
}

/** Maps a model failure to an HTTP answer for the one route that replies in JSON instead of SSE. */
function modelFailure(c: Context<AppEnv>, error: LlmError): Response {
  if (error.kind === "aborted") return c.body(null, 204);
  if (error.kind === "timeout") return apiError(c, 504, "ai_timeout", failureMessage(c, error));
  if (error.kind === "failed" || error.kind === "limit") return apiError(c, 502, "ai_failed", failureMessage(c, error));
  return apiError(c, 503, "ai_unavailable", failureMessage(c, error));
}

type StreamPlan = {
  bookId: string;
  /** null means the answer is never cached (follow-up questions depend on the conversation). */
  cacheKey: string | null;
  /** Skip reading the cache; a successful new answer still overwrites it. */
  refresh: boolean;
  generate: (signal: AbortSignal) => AsyncIterable<string>;
};

/** Server-sent events: `delta` {text} repeatedly, then exactly one `done` {cached} or `error` {message}. */
function answerStream(c: Context<AppEnv>, library: Library, plan: StreamPlan): Response {
  return streamSSE(c, async (stream) => {
    const abort = new AbortController();
    // The reader navigated away or closed the tab: stop paying for an answer nobody will read.
    stream.onAbort(() => abort.abort());
    if (stream.aborted) abort.abort();
    const send = (event: "delta" | "done" | "error", data: unknown) =>
      stream.writeSSE({ event, data: JSON.stringify(data) });

    if (plan.cacheKey && !plan.refresh) {
      const hit = await library.readCache(plan.bookId, plan.cacheKey);
      if (isRecord(hit) && typeof hit.text === "string" && hit.text !== "") {
        await send("delta", { text: hit.text });
        await send("done", { cached: true });
        return;
      }
    }

    let text = "";
    try {
      for await (const piece of plan.generate(abort.signal)) {
        text += piece;
        await send("delta", { text: piece });
      }
      if (text.trim() === "") {
        throw new LlmError("failed", "The AI sent back an empty answer. Please try again.");
      }
    } catch (error) {
      // Nothing is cached on this path: a failed or abandoned answer must never be served again.
      if (abort.signal.aborted) return;
      let message = "Something went wrong while the AI was answering. Please try again.";
      if (error instanceof LlmError) message = failureMessage(c, error);
      else console.error("unexpected error while streaming an answer:", error);
      await send("error", { message });
      return;
    }

    // Cache before announcing `done`, so a request sent the moment `done` arrives already hits it.
    if (plan.cacheKey && !abort.signal.aborted) await library.writeCache(plan.bookId, plan.cacheKey, { text });
    await send("done", { cached: false });
  });
}

/**
 * Server-sent events for a question about the book, as ask.ts gives them: `source` {n, chapterId, blockId, offset, quote,
 * before, after, part} and `delta` {text}, then at most one `next` {questions} with the questions the answer leads on
 * to, then exactly one `done` {by}, the model that answered, or `error` {message, retry}. `retry` is false when asking again cannot help: the
 * reader has no requests left today, or the AI helper is not installed or not signed in. An answer to a question is not
 * cached: it is kept in the reader's note.
 */
function askStream(c: Context<AppEnv>, by: () => AskAnswerer | null, answer: (signal: AbortSignal) => AsyncIterable<AskEvent>): Response {
  return streamSSE(c, async (stream) => {
    const abort = new AbortController();
    // The reader closed the card or the tab: stop whichever of the question's model calls is running.
    stream.onAbort(() => abort.abort());
    if (stream.aborted) abort.abort();
    const send = (event: AskEvent["event"] | "done" | "error", data: unknown) => stream.writeSSE({ event, data: JSON.stringify(data) });
    let answerer: AskAnswerer | null;
    try {
      answerer = by();
      for await (const one of answer(abort.signal)) await send(one.event, one.data);
    } catch (error) {
      if (abort.signal.aborted) return;
      let message = "Something went wrong while the AI was answering. Please try again.";
      if (error instanceof LlmError) message = failureMessage(c, error);
      else console.error("unexpected error while answering a question about the book:", error);
      const retry = !(error instanceof LlmError && (error.kind === "limit" || error.kind === "cli_missing" || error.kind === "not_logged_in"));
      await send("error", { message, retry });
      return;
    }
    await send("done", answerer ? { by: answerer } : {});
  });
}

/**
 * The summary after a chapter, in the events of an answer (askStream): from the cache unless a fresh one is asked for. It
 * is written in English, or in the reader's own language when that is the language they read the page in (`own`).
 */
function recapAid(c: Context<AppEnv>, library: Library, helper: Llm, bookId: string, { book, chapter }: Located, ask: { lang: LangCode; own: boolean; refresh: boolean }): Response {
  const passage = recapPassage(book, chapter);
  const prompt = recapPrompt({ ...passage, bookTitle: book.title, chapterTitle: chapter.title, language: ask.own ? LANGUAGES[ask.lang] : "English" });
  const key = cacheKey({ task: "recap", lang: ask.own ? ask.lang : "en", chapterId: chapter.id, model: helper.model("recap"), prompt });
  return askStream(c, () => null, async function* (signal) {
    const kept = ask.refresh ? null : keptRecap(await library.readCache(bookId, key));
    if (kept) return yield* recapEvents(kept);
    const written = yield* writeRecap(passage, prompt, helper, signal);
    // Kept before the reader is told it is done, so a request sent at that moment already finds it.
    if (!signal.aborted) await library.writeCache(bookId, key, written);
  });
}

/**
 * A reader's own telling of a chapter, set beside the chapter (shared/explain-back.ts), in the events of a summary and
 * by the model that writes the summary. What the reader said is theirs: the answer is never kept with the book, and a
 * failure is logged by its kind only, since its words may quote what was sent. That holds for what a helper says of its
 * own failure too, which other routes write to the log for a reader who cannot act on it (failureMessage).
 */
function explainBackAid(c: Context<AppEnv>, helper: Llm, { book, chapter }: Located, ask: { said: string; language: string }): Response {
  const passage = recapPassage(book, chapter);
  const prompt = explainBackPrompt({ ...passage, bookTitle: book.title, chapterTitle: chapter.title, ...ask });
  return askStream(c, () => null, async function* (signal) {
    try {
      // Checked against the chapter's own paragraphs alone: a line the model took from anywhere else is dropped.
      yield* writeRecap({ ...passage, earlier: [] }, prompt, helper, signal);
    } catch (error) {
      if (signal.aborted) throw error;
      if (error instanceof LlmError) {
        // Whoever runs DeepRead reads the helper's own words on their page, and so does a reader when there are no others.
        if (error.readerMessage === undefined || runsDeepRead(c)) throw error;
        console.warn(`the AI helper failed for a reader who told a chapter back: ${error.kind}`);
        throw new LlmError(error.kind, error.readerMessage);
      }
      console.error(`unexpected error while setting a reader's telling beside the chapter: ${error instanceof Error ? error.name : "not an error"}`);
      throw new LlmError("failed", "Something went wrong while the AI was answering. Please try again.");
    }
  });
}

/** With a `count`, the first that many of the questions, or null when there are fewer; with none, the questions as they are. */
function counted(questions: QuizQuestion[] | null, count: number | undefined): QuizQuestion[] | null {
  if (!questions || count === undefined) return questions;
  return questions.length >= count ? questions.slice(0, count) : null;
}

/** Asks for the quiz, and once more if the reply is not valid (or has fewer than `count` questions); null means both replies were unusable. */
async function generateQuiz(llm: Llm, prompt: Prompt, signal: AbortSignal, count?: number): Promise<QuizQuestion[] | null> {
  for (const hint of ["", QUIZ_RETRY_HINT]) {
    const reply = await completeText(llm, { task: "quiz", system: prompt.system, user: prompt.user + hint, signal });
    const questions = counted(parseQuiz(reply), count);
    if (questions) return questions;
  }
  return null;
}

/**
 * Questions that arrive whole: from the cache unless a fresh set is asked for, else from the helper, and only a set that
 * passes the quiz checks is cached or sent. The chapter quiz and the check after a run of speed reading both end here.
 */
async function quizAid(
  c: Context<AppEnv>,
  library: Library,
  helper: Llm,
  bookId: string,
  ask: { kind: "quiz" | "check"; key: string; prompt: Prompt; refresh: boolean; count?: number },
): Promise<Response> {
  const { kind, key, prompt, count } = ask;
  if (!ask.refresh) {
    const hit = await library.readCache(bookId, key);
    const questions = counted(isRecord(hit) ? validateQuiz(hit.questions) : null, count);
    if (questions) return c.json({ kind, questions } satisfies ChapterAid);
  }
  try {
    const questions = await generateQuiz(helper, prompt, c.req.raw.signal, count);
    if (!questions) {
      return apiError(c, 502, "quiz_invalid", "No good question came this time. Please try again.");
    }
    await library.writeCache(bookId, key, { questions });
    return c.json({ kind, questions } satisfies ChapterAid);
  } catch (error) {
    if (error instanceof LlmError) return modelFailure(c, error);
    throw error;
  }
}

/** Asks for the closing line, and once more if the reply breaks a rule; null means both replies were unusable. */
async function generateClosing(llm: Llm, prompt: Prompt, hasNext: boolean, signal: AbortSignal): Promise<string | null> {
  for (const hint of ["", CLOSING_RETRY_HINT]) {
    const reply = await completeText(llm, { task: "closing", system: prompt.system, user: prompt.user + hint, signal });
    const text = checkClosing(reply, { hasNext });
    if (text) return text;
    // Kept in the log, so a rule that refuses good lines can be seen and loosened.
    console.warn("closing line refused:", JSON.stringify(reply.slice(0, 400)));
  }
  return null;
}

type Located = { book: ParsedBook; chapter: Chapter };

/** The book's own chapters, as opposed to the front and back matter around them; books parsed before sections had kinds are all body. */
const isMainChapter = (chapter: Chapter): boolean => (chapter.kind ?? "body") === "body";

/** The first words of a chapter's text, enough to tell the model what it opens on. */
function openingOf(chapter: Chapter): string {
  const words: string[] = [];
  for (const block of chapter.blocks) {
    if (block.type === "paragraph") words.push(...block.text.split(/\s+/, OPENING_WORDS + 1 - words.length).filter(Boolean));
    if (words.length > OPENING_WORDS) break;
  }
  const opening = words.slice(0, OPENING_WORDS).join(" ");
  return words.length > OPENING_WORDS ? `${opening} ...` : opening;
}

/** Finds the book and chapter named in a request body, or the 4xx response to send instead. */
async function locate(c: Context, library: Library, bookId: string, chapterId: string): Promise<Located | Response> {
  if (!isReadableBookId(bookId)) return invalidId(c);
  const book = await library.book(bookId);
  if (!book) return bookNotFound(c);
  const chapter = book.chapters.find((candidate) => candidate.id === chapterId);
  return chapter ? { book, chapter } : chapterNotFound(c);
}

/** What a profile may use: the admin's own, anything that works; every other, only what the admin gave them, the API services one by one. */
export function accessOf(profile: StoredProfile): AiAccess {
  return {
    allowed: profile.admin ? "all" : (profile.aiAccess ?? []),
    services: profile.aiServices ?? [],
    choice: profile.aiChoice ?? null,
    requested: Object.keys(profile.aiRequests ?? {}).filter(isAiProviderId),
    reader: profile.id,
    ...(profile.aiDailyLimit !== undefined && { dailyLimit: profile.aiDailyLimit }),
  };
}

/**
 * The closing line at the end of a main chapter. It arrives whole like the quiz: a line that breaks a rule is asked for once more,
 * and only a line that passes is cached or sent.
 */
async function closingAid(c: Context<AppEnv>, library: Library, helper: Llm, bookId: string, { book, chapter }: Located, refresh: boolean): Promise<Response> {
  const main = book.chapters.filter(isMainChapter);
  const at = main.findIndex((candidate) => candidate.id === chapter.id);
  if (at < 0) return invalidBody(c, "a closing line is only written for a main chapter, not for the matter before or after the book.");
  const next = main[at + 1];
  const prompt = closingPrompt({
    bookTitle: book.title,
    chapterTitle: chapter.title,
    chapterText: buildChapterText(chapter.blocks),
    author: book.author,
    next: next ? { title: next.title, opening: openingOf(next) } : null,
    shapeIndex: at,
  });
  const hasNext = next !== undefined;
  // The line is always English, so every reader language shares one cached answer.
  const key = cacheKey({ task: "closing", lang: "en", chapterId: chapter.id, model: helper.model("closing"), prompt });

  if (!refresh) {
    const hit = await library.readCache(bookId, key);
    const cached = isRecord(hit) && typeof hit.text === "string" ? checkClosing(hit.text, { hasNext }) : null;
    if (cached) return c.json({ kind: "closing", text: cached } satisfies ChapterAid);
  }
  try {
    const text = await generateClosing(helper, prompt, hasNext, c.req.raw.signal);
    if (!text) return apiError(c, 502, "closing_invalid", "No good closing line came this time. Please try again.");
    await library.writeCache(bookId, key, { text });
    return c.json({ kind: "closing", text } satisfies ChapterAid);
  } catch (error) {
    if (error instanceof LlmError) return modelFailure(c, error);
    throw error;
  }
}

/** A place in the text as the reader's app sends it, or null when it is not one. */
function readPlace(value: unknown): TextPlace | null {
  if (!isRecord(value)) return null;
  const blockId = readString(value, "blockId", MAX_ID_FIELD);
  const { start } = value;
  return blockId && typeof start === "number" && Number.isSafeInteger(start) && start >= 0 ? { blockId, start } : null;
}

/**
 * The chapter's text from `from` up to `to`, cut here and never taken from the reader's app. The places are in the blocks
 * the reader's app walks (listenBlocks: the chapter's title, then its text). Null when a place is not in the chapter, or
 * `to` comes before `from`.
 */
function stretchText(chapter: Chapter, from: TextPlace, to: TextPlace): string | null {
  const blocks = listenBlocks([chapter]);
  const first = blocks.findIndex((block) => block.id === from.blockId);
  const last = blocks.findIndex((block) => block.id === to.blockId);
  if (first === -1 || last < first || (first === last && to.start < from.start)) return null;
  if (from.start > blocks[first]!.text.length || to.start > blocks[last]!.text.length) return null;
  return blocks
    .slice(first, last + 1)
    .map((block, at, stretch) => {
      const text = block.text.slice(at === 0 ? from.start : 0, at === stretch.length - 1 ? to.start : undefined).trim();
      return text && block.type === "heading" ? `## ${text}` : text;
    })
    .filter(Boolean)
    .join("\n\n");
}

/** `text`, without its middle when it is longer than a check needs (as buildChapterText does for a whole chapter). */
function checkText(text: string): string {
  if (text.length <= MAX_CHECK_CHARS) return text;
  return [
    text.slice(0, MAX_CHECK_CHARS / 2),
    "[... The middle of this part was left out because it is too long to send. ...]",
    text.slice(-MAX_CHECK_CHARS / 2),
  ].join("\n\n");
}

/**
 * The questions after a run of speed reading: CHECK_QUESTIONS of them, on only the text of the run. A place that is not in
 * the chapter is refused, as /ask refuses a passage it cannot find, never answered from more of the chapter than was read.
 */
async function checkAid(
  c: Context,
  library: Library,
  helper: Llm,
  bookId: string,
  { book, chapter }: Located,
  ask: { from: TextPlace; to: TextPlace; lang: LangCode; refresh: boolean },
): Promise<Response> {
  const text = stretchText(chapter, ask.from, ask.to);
  if (text === null) {
    return apiError(c, 400, "passage_not_found", "The text of this run was not found in the chapter. Start a new run, then check again.");
  }
  if (countWords(text) < MIN_CHECK_WORDS) {
    return apiError(c, 400, "too_little_text", `That is too little text to ask questions about. Read at least ${MIN_CHECK_WORDS} words, then check again.`);
  }
  const prompt = speedCheckPrompt({ bookTitle: book.title, chapterTitle: chapter.title, text: checkText(text), language: LANGUAGES[ask.lang] }, CHECK_QUESTIONS);
  const key = cacheKey({ task: "check", lang: ask.lang, chapterId: chapter.id, model: helper.model("quiz"), prompt });
  return quizAid(c, library, helper, bookId, { kind: "check", key, prompt, refresh: ask.refresh, count: CHECK_QUESTIONS });
}

/** The reminders being written now, by reader, book and cache key. */
type RemindersUnderWay = Map<string, Promise<KeptReminder>>;

/**
 * "Last time you read", on only the text before the reader's place. It is sent whole, because a sentence no line of the
 * book bears out is left out. The same place is asked for once: the answer is kept, also one none of which stood, it is
 * finished when the reader closes the dialog early, and a second request meanwhile waits for the first.
 */
async function reminderAid(
  c: Context<AppEnv>,
  helper: Llm,
  bookId: string,
  { book, chapter }: Located,
  ask: { at: TextPlace; lang: LangCode; own: boolean; keptOnly: boolean; refresh: boolean },
  underWay: RemindersUnderWay,
): Promise<Response> {
  const { library, session } = c.var;
  const send = ({ text, sources }: KeptReminder): Response => {
    if (text || ask.keptOnly) return c.json({ kind: "reminder", text, sources } satisfies ChapterAid);
    return apiError(c, 502, "reminder_invalid", "No recap came this time that fits the book. Try again.");
  };
  const read = readSoFar(book, chapter, ask.at);
  if (!read) return apiError(c, 400, "passage_not_found", "Your saved place was not found in this chapter.");
  if (wordsIn(read) < MIN_REMINDER_WORDS) return c.json({ kind: "reminder", text: "", sources: [] } satisfies ChapterAid);

  const lang = ask.own ? ask.lang : "en";
  const promptOn = (text: AskParagraph[]): Prompt =>
    reminderPrompt({ bookTitle: book.title, chapterTitle: chapter.title, read: text, language: ask.own ? LANGUAGES[ask.lang] : "English" });
  const key = cacheKey({ task: "reminder", lang, chapterId: chapter.id, model: helper.model("reminder"), prompt: promptOn(readToParagraphEnd(book, chapter, ask.at)) });
  const kept = ask.refresh ? null : keptReminder(await library.readCache(bookId, key));
  if (kept) return send(kept);
  if (ask.keptOnly) return c.json({ kind: "reminder", text: "", sources: [], writable: true } satisfies ChapterAid);

  const turn = JSON.stringify([session?.profile.id ?? null, bookId, key]);
  let writing = underWay.get(turn);
  if (!writing) {
    writing = writeReminder(read, promptOn(read), helper)
      .then(async (written) => {
        await library.writeCache(bookId, key, written);
        return written;
      })
      .finally(() => underWay.delete(turn));
    underWay.set(turn, writing);
  }
  try {
    return send(await writing);
  } catch (error) {
    if (!(error instanceof LlmError)) throw error;
    // Told apart from other failures, because asking again today cannot help.
    return error.kind === "limit" ? apiError(c, 429, "ai_limit", error.message) : modelFailure(c, error);
  }
}

/**
 * The answers are cached with the book, in c.var.library: the books of whoever is reading.
 * With profiles, each reader's questions are answered by a helper the admin gave them, and by no other: this is the one place
 * that decides it, so the picker the reader sees only shows what is decided here.
 */
export function aiRoutes(deps: { llm: Ai; accounts?: Accounts; styles?: StyleKeeper }): Hono<AppEnv> {
  const { llm, accounts, styles = bookStyles } = deps;
  const reminders: RemindersUnderWay = new Map();
  const routes = new Hono<AppEnv>();

  /** The admin's name, so a reader is told whose helper they are using. */
  async function ownerName(): Promise<string | undefined> {
    return accounts ? (await accounts.profiles.list()).find((profile) => profile.admin)?.name : undefined;
  }

  /** The helper that answers whoever is reading: the one for everyone without profiles, else the one the admin gave them. */
  async function helperFor(c: Context<AppEnv>): Promise<Llm> {
    const { session } = c.var;
    if (!session) return llm;
    await llm.ensureStatus();
    return llm.for(accessOf(session.profile));
  }

  /**
   * The helpers for one question that takes two model calls (answerQuestion in ask.ts). A reader's use of the API model is
   * counted per call (ai.ts), and a question must count once: `first` is their helper, and `later` the same one with no
   * reader to count for. With a `model` the reader picked for this question, both ask that one. `by` names who answers.
   */
  async function askHelpers(c: Context<AppEnv>, model: string | undefined): Promise<{ first: Llm; later: Llm; by: () => AskAnswerer | null }> {
    const { session } = c.var;
    if (!session && model === undefined) return { first: llm, later: llm, by: () => llm.answerer() };
    await llm.ensureStatus();
    const access: AiAccess = { ...(session ? accessOf(session.profile) : { allowed: "all" }), ...(model !== undefined && { model }) };
    return { first: llm.for(access), later: llm.for({ ...access, reader: undefined }), by: () => llm.answerer(access) };
  }

  routes.use(
    "*",
    bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => invalidBody(c, "the request body is too large.") }),
  );

  routes.post("/explain", async (c) => {
    const { library } = c.var;
    const helper = await helperFor(c);
    const body = await readJsonObject(c);
    if (!body) return invalidBody(c, "send a JSON object.");
    const bookId = readString(body, "bookId", MAX_ID_FIELD);
    const chapterId = readString(body, "chapterId", MAX_ID_FIELD);
    const blockId = readString(body, "blockId", MAX_ID_FIELD);
    const selection = readString(body, "selection", MAX_SELECTION_CHARS);
    if (!bookId || !chapterId || !blockId || !selection) {
      return invalidBody(c, "bookId, chapterId, blockId and a non-empty selection are required.");
    }
    const { mode, lang } = body;
    if (!isExplainMode(mode)) {
      return notUnderstood(c, "invalid_mode", `Unknown mode. Pick one of: ${Object.keys(EXPLAIN_MODES).join(", ")}.`);
    }
    if (!isLangCode(lang)) return invalidLang(c);

    const found = await locate(c, library, bookId, chapterId);
    if (found instanceof Response) return found;
    const { book, chapter } = found;
    const at = chapter.blocks.findIndex((block) => block.id === blockId);
    const current = chapter.blocks[at];
    if (!current) return blockNotFound(c);

    const task = mode === "word" ? "word" : "explain";
    const passage = buildPassage(chapter.blocks, at, mode === "native" ? "translate" : task);
    // The book's translator's notes keep a name, a term and who says আপনি or তুমি to whom the same here as in the chapter
    // translation. They are kept with the book's owner, whoever is reading it.
    const home = bookHome(c, accounts, bookId);
    const sheet = mode === "word" || mode === "native" ? await styles.style(home.library, home.bookId, lang) : null;
    // The first line translated in a book makes its notes behind the answer: it does not wait for them, and the next one finds
    // them. With notes, a chapter that brings names they have not seen adds them (it asks the helper only when there are some).
    if (mode === "native") void styles.ensure({ library: home.library, bookId: home.bookId, book, lang, helper, chapter });
    const prompt = explainPrompt(mode, {
      bookTitle: book.title,
      chapterTitle: chapter.title,
      passage,
      selection,
      language: LANGUAGES[lang],
      style: styleNotes(sheet, mode === "word" ? { text: selection, wordsOnly: true } : { text: passage }),
    });
    const key = cacheKey({
      task,
      mode,
      lang,
      chapterId,
      blockId,
      selection,
      model: helper.model(task),
      prompt,
    });
    return answerStream(c, library, {
      bookId,
      cacheKey: key,
      refresh: false,
      generate: (signal) => helper.streamText({ task, ...prompt, signal }),
    });
  });

  routes.post("/chapter", async (c) => {
    const { library } = c.var;
    const helper = await helperFor(c);
    const body = await readJsonObject(c);
    if (!body) return invalidBody(c, "send a JSON object.");
    const bookId = readString(body, "bookId", MAX_ID_FIELD);
    const chapterId = readString(body, "chapterId", MAX_ID_FIELD);
    if (!bookId || !chapterId) return invalidBody(c, "bookId and chapterId are required.");
    const { kind, lang, refresh = false } = body;
    if (!isAidKind(kind)) {
      return notUnderstood(c, "invalid_kind", `Unknown kind. Pick one of: ${Object.keys(AID_KINDS).join(", ")}.`);
    }
    if (!isLangCode(lang)) return invalidLang(c);
    if (typeof refresh !== "boolean") return invalidBody(c, "refresh must be true or false.");
    if (kind === "check") {
      const from = readPlace(body.from);
      const to = readPlace(body.to);
      if (!from || !to) return invalidBody(c, "a check needs from and to, each {blockId, start} with start a whole number, 0 or more.");
      const read = await locate(c, library, bookId, chapterId);
      return read instanceof Response ? read : checkAid(c, library, helper, bookId, read, { from, to, lang, refresh });
    }

    if (kind === "reminder") {
      const at = readPlace(body.at);
      if (!at) return invalidBody(c, "a reminder needs at, {blockId, start} with start a whole number, 0 or more.");
      const { session } = c.var;
      const keptOnly = body.keptOnly === true;
      // Without a helper the reader is shown nothing of it, a kept one neither: the page asks this first, and need not ask who helps them.
      if (keptOnly) {
        await llm.ensureStatus();
        if (!llm.answerer(session ? accessOf(session.profile) : undefined)) return c.json({ kind: "reminder", text: "", sources: [] } satisfies ChapterAid);
      }
      const place = await locate(c, library, bookId, chapterId);
      const ask = { at, lang, own: body.own === true, keptOnly, refresh };
      return place instanceof Response ? place : reminderAid(c, helper, bookId, place, ask, reminders);
    }

    const found = await locate(c, library, bookId, chapterId);
    if (found instanceof Response) return found;
    const { book, chapter } = found;
    if (kind === "closing") return closingAid(c, library, helper, bookId, found, refresh);
    if (kind === "recap") return recapAid(c, library, helper, bookId, found, { lang, own: body.own === true, refresh });

    const prompt = chapterAidPrompt(kind, {
      bookTitle: book.title,
      chapterTitle: chapter.title,
      chapterText: buildChapterText(chapter.blocks),
      language: LANGUAGES[lang],
    });
    const key = cacheKey({ task: kind, lang, chapterId, model: helper.model(kind), prompt });

    if (kind !== "quiz") {
      return answerStream(c, library, {
        bookId,
        cacheKey: key,
        refresh,
        generate: (signal) => helper.streamText({ task: kind, ...prompt, signal }),
      });
    }

    return quizAid(c, library, helper, bookId, { kind, key, prompt, refresh });
  });

  // A reader's own telling of a chapter (shared/explain-back.ts). Nothing of it is kept.
  routes.post("/explain-back", async (c) => {
    const { library } = c.var;
    const helper = await helperFor(c);
    const body = await readJsonObject(c);
    if (!body) return invalidBody(c, "send a JSON object.");
    const bookId = readString(body, "bookId", MAX_ID_FIELD);
    const chapterId = readString(body, "chapterId", MAX_ID_FIELD);
    const { text, lang } = body;
    if (!bookId || !chapterId || typeof text !== "string" || text.trim() === "") return invalidBody(c, "bookId, chapterId and a text are required.");
    if (text.length > EXPLAIN_BACK_MAX_CHARS) {
      return apiError(c, 400, "explain_back_too_long", "That is more than can be checked at once. Tell it in fewer words and try again.", `text may have ${EXPLAIN_BACK_MAX_CHARS} characters at most.`);
    }
    if (!isLangCode(lang)) return invalidLang(c);
    const found = await locate(c, library, bookId, chapterId);
    if (found instanceof Response) return found;
    return explainBackAid(c, helper, found, { said: text, language: body.own === true ? LANGUAGES[lang] : "English" });
  });

  // The reader's own question about the book (docs/plans/2026-12-24-ask-the-book.md). With the scope "read" the answer may
  // draw on the text up to the passage and on nothing after it, so the passage must be found: a block or words that are
  // not in the chapter are refused, never answered from more of the book than the reader has read.
  routes.post("/ask", async (c) => {
    const { library } = c.var;
    const body = await readJsonObject(c);
    if (!body) return invalidBody(c, "send a JSON object.");
    const asked = readAsk(body);
    if (typeof asked === "string") return invalidBody(c, asked);
    const helpers = await askHelpers(c, asked.model);
    const { lang } = body;
    if (!isLangCode(lang)) return invalidLang(c);

    const found = await locate(c, library, asked.bookId, asked.chapterId);
    if (found instanceof Response) return found;
    const { book, chapter } = found;
    const passage = askPassage(book, chapter, asked, asked.scope);
    if (!passage) {
      return apiError(c, 400, "passage_not_found", "The passage this question is about was not found in the chapter. Close the question and ask it again.");
    }
    const { quote, question, scope, history } = asked;
    const ask = { book, chapter, passage, quote, question, scope, history, language: LANGUAGES[lang] };
    return askStream(c, helpers.by, (signal) => answerQuestion(ask, helpers, signal));
  });

  routes.get("/providers", async (c) => {
    const { session } = c.var;
    // With profiles each reader sees every helper in the state it is in for them: theirs, asked for, or the admin's to give.
    return c.json(session ? { ...(await llm.statusFor(accessOf(session.profile))), owner: await ownerName() } : await llm.status());
  });

  routes.put("/provider", async (c) => {
    const { session } = c.var;
    const body = await readJsonObject(c);
    if (!body) return invalidBody(c, "send a JSON object.");
    const { id } = body;
    if (!isAiProviderId(id)) {
      return notUnderstood(c, "invalid_provider", `Unknown AI helper. Pick one of: ${Object.keys(AI_PROVIDERS).join(", ")}.`);
    }
    if (!session || !accounts) {
      try {
        return c.json(await llm.choose(id));
      } catch (error) {
        if (error instanceof LlmError) return apiError(c, 409, "ai_not_installed", error.message);
        throw error;
      }
    }
    // With profiles a reader picks among the helpers the admin gave them, for themselves.
    const access = accessOf(session.profile);
    const provider = (await llm.statusFor(access)).providers.find((one) => one.id === id);
    if (!provider?.allowed) {
      return apiError(c, 403, "ai_not_allowed", `The admin has not given you ${AI_PROVIDERS[id]}. Ask them for it.`);
    }
    if (!provider.installed) {
      return apiError(c, 409, "ai_not_installed", `${AI_PROVIDERS[id]} is not available right now.`);
    }
    await accounts.profiles.setAiChoice(session.profile.id, id);
    return c.json({ ...(await llm.statusFor({ ...access, choice: id })), owner: await ownerName() });
  });

  // A reader asks the admin for a helper they were not given. Only what this server can answer with can be asked for.
  routes.post("/request", async (c) => {
    const { session } = c.var;
    if (!session || !accounts) return apiError(c, 404, "not_found", "Asking the admin needs profiles: without them there is no admin to ask.");
    const body = await readJsonObject(c);
    if (!body) return invalidBody(c, "send JSON like {\"id\": \"claude\"}.");
    const { id } = body;
    if (!isAiProviderId(id)) {
      return notUnderstood(c, "invalid_provider", `Unknown AI helper. Pick one of: ${Object.keys(AI_PROVIDERS).join(", ")}.`);
    }
    const access = accessOf(session.profile);
    const provider = (await llm.statusFor(access)).providers.find((one) => one.id === id);
    if (provider?.allowed) return c.json({ ...(await llm.statusFor(access)), owner: await ownerName() });
    if (!provider?.installed) {
      return apiError(c, 409, "ai_not_installed", `${AI_PROVIDERS[id]} is not set up here yet, so the admin cannot give it to you.`);
    }
    const updated = await accounts.profiles.requestAi(session.profile.id, id);
    if (!updated) return apiError(c, 404, "not_found", "That profile no longer exists.");
    return c.json({ ...(await llm.statusFor(accessOf(updated))), owner: await ownerName() });
  });

  return routes;
}
