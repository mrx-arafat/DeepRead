// Chapter translation over HTTP: a chapter in the reader's language, whether this reader may have one, and the admin's
// side: whether readers may, which service translates, and a try of that service on one sentence.
import { Hono } from "hono";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { TRANSLATION_ENGINES } from "../shared/types.ts";
import type { AdminTranslationSettings, Chapter, LangCode, ParsedBook, TranslationEngine, TranslationSettings, TranslatorChoice, TranslatorPick } from "../shared/types.ts";
import type { Ai } from "./ai.ts";
import type { AppEnv } from "./app-env.ts";
import { isService, isTranslationEngine, TranslationError } from "./chapter-translation.ts";
import type { AiHelp, KeptTranslationSettings, Translation } from "./chapter-translation.ts";
import type { Accounts } from "./deps.ts";
import { adminOnly, apiError, bookNotFound, chapterNotFound, invalidId, invalidLang, invalidSettings, isLangCode, readJsonObject, runsDeepRead } from "./http.ts";
import { jsonBody, sendJsonBody } from "./routes-books.ts";
import type { JsonBody } from "./routes-books.ts";
import { isReadableBookId, parseSharedBookId } from "./shares.ts";
import type { Library } from "./library.ts";
import { accessOf } from "./routes-ai.ts";
import { bookStyles, styleNotes } from "./translation-style.ts";
import type { StyleKeeper } from "./translation-style.ts";

const SETTINGS_HELP = 'send JSON like {"enabled": true, "engine": "auto"}.';

/**
 * Whether this reader may have a chapter translated: unless the admin turned it off for readers. The admin always may, also
 * while viewing as someone else, and without profiles there is nobody to turn it off for.
 */
function mayTranslate(c: Context<AppEnv>, settings: TranslationSettings): boolean {
  const { session } = c.var;
  return session === null || settings.enabled || session.actor.admin;
}

/**
 * Whether AI may translate for this reader: the admin decides, person by person. Of whoever is reading, so the admin viewing
 * as someone else sees what that person has; without profiles there is one reader, and it is theirs.
 */
function mayUseAi(c: Context<AppEnv>): boolean {
  const { session } = c.var;
  return session === null || session.profile.admin || session.profile.aiTranslation === true;
}

/** The free services, as the admin can put one book to them. */
const FREE: readonly TranslatorChoice[] = [
  { id: "microsoft", name: "Microsoft Translator", group: "Free, without AI", ready: true },
  { id: "google", name: "Google Translate", group: "Free, without AI", ready: true },
];

const nameOf = (choices: readonly TranslatorChoice[], id: string | null): string | null => choices.find((one) => one.id === id && one.ready)?.name ?? null;

/** What translates a book: with which engine and, when AI does, the admin's picks for it, best first. */
type Plan = { engine: TranslationEngine; picks: string[] };

/**
 * A book's own choice (`pick`) comes before the library's, whichever way: a free service for this book alone, or an AI for it
 * in a library the free services translate (which then stand in where the AI fails). A pick that is gone counts for nothing.
 */
function planOf(settings: KeptTranslationSettings, pick: string | null, llm: Ai | undefined): Plan {
  if (isService(pick)) return { engine: pick, picks: [] };
  const picks = [pick, settings.model].filter((id) => id !== null);
  const own = nameOf(llm?.translators() ?? [], pick) !== null;
  return { engine: own && isService(settings.engine) ? "auto" : settings.engine, picks };
}

// A chapter's latest translation in each language, as sent: with its tag and its gzip, which are made once rather than on
// every request. Keyed by the parsed chapter like the chapter's own (routes-books.ts), so it goes when its book does.
const translationBodies = new WeakMap<Chapter, Map<LangCode, JsonBody>>();

/** `text`, the chapter's translation in `lang`, with the tag and gzip already made for the same text. */
function translationBody(chapter: Chapter, lang: LangCode, text: string): JsonBody {
  let byLang = translationBodies.get(chapter);
  if (!byLang) translationBodies.set(chapter, (byLang = new Map()));
  const known = byLang.get(lang);
  if (known?.text === text) return known;
  // New, or the translation has changed since (blocks translated that a service had missed): this one replaces it.
  const body = jsonBody(text);
  byLang.set(lang, body);
  return body;
}

/**
 * Where what DeepRead makes for a book is kept (its translations, its read-aloud clips): with the book, in its owner's own
 * library. A book shared with the reader is read from its owner's, so it is made once for the owner and everyone they
 * share it with.
 */
export function bookHome(c: Context<AppEnv>, accounts: Accounts | undefined, id: string): { library: Library; bookId: string } {
  const shared = parseSharedBookId(id);
  const ownerId = shared?.ownerId ?? c.var.session?.profile.id;
  // Without profiles there is the one library, which holds every book.
  if (!accounts || !ownerId) return { library: c.var.library, bookId: id };
  // The same library for every reader of the book, so two of them asking at once share one making of it.
  return { library: accounts.profiles.library(ownerId), bookId: shared?.bookId ?? id };
}

/** A chapter about to be translated, with the book it is in and where its notes are kept: what the book's notes are made from. */
type Notable = { styles: StyleKeeper; library: Library; bookId: string; lang: LangCode; book: ParsedBook; chapter: Chapter };

/**
 * The AI that translates for whoever is asking, or undefined when the admin has not allowed them AI translation, the plan is a
 * free service alone, or there is no AI. It is what the admin chose and not the reader's own helper, because a chapter is made
 * once for everyone who reads the book. When it is an API model each request counts against the reader's day, as every other
 * use of one does.
 * With `notable`, it carries the book's translator's notes (translation-style.ts), so a name, a term and who says আপনি or
 * তুমি to whom are the same in a chapter as in an "In Bangla" answer. A book with no notes yet has them made first, which
 * takes a minute once; with notes, the names this chapter brings that they have not seen are added behind the translation. A
 * chapter that is already translated asks for neither.
 */
async function helpFor(c: Context<AppEnv>, llm: Ai | undefined, { engine, picks }: Plan, book: Pick<ParsedBook, "title" | "author">, notable?: Notable): Promise<AiHelp | undefined> {
  if (!llm || isService(engine) || !mayUseAi(c)) return undefined;
  const { session } = c.var;
  const helper = llm.translator(picks, session ? accessOf(session.profile) : { allowed: "all" });
  if (!helper) return undefined;
  const help: AiHelp = { llm: helper, who: session?.profile.id ?? "all", book: { title: book.title, author: book.author } };
  if (notable) {
    const { styles, library, bookId, lang, chapter } = notable;
    const request = { library, bookId, book: notable.book, lang, helper, chapter };
    // Not on every visit: a chapter that is already translated needs no notes, and making them asks the helper.
    help.prepare = async () => {
      if (await styles.style(library, bookId, lang)) void styles.ensure(request);
      else await styles.ensure(request);
    };
    help.notes = async (passage) => {
      try {
        return styleNotes(await styles.style(library, bookId, lang), { text: passage });
      } catch {
        // The notes are an aid to the translation, never a reason to stop it.
        return "";
      }
    };
  }
  return help;
}

/** The `model` of a request's body: null for the usual one, or one of `choices` that is ready. The Response is the 400 to send instead. */
function readPick(c: Context, body: Record<string, unknown> | null, choices: readonly TranslatorChoice[]): string | null | Response {
  const model = body?.model;
  if (model === null) return null;
  if (typeof model !== "string") return invalidSettings(c, 'send JSON like {"model": "main:claude-haiku-5-5"}, or null for the usual one.');
  if (nameOf(choices, model) !== null) return model;
  return apiError(c, 400, "unknown_model", "That is not something this server can translate with now. Pick another, or add it on the admin page first.");
}

/** What every reader reaches: a chapter's translation, and whether they may have one. */
export function translationRoutes(deps: Translation & { accounts?: Accounts; llm?: Ai }): Hono<AppEnv> {
  const { settings, translator, accounts, llm, styles = bookStyles } = deps;
  const routes = new Hono<AppEnv>();

  // With `book`, for that book: the admin may have put it to a free service, which every reader may use.
  routes.get("/translation", async (c) => {
    const chosen = settings.get();
    const id = c.req.query("book");
    let pick: string | null = null;
    if (id !== undefined && isReadableBookId(id) && (await c.var.library.book(id))) {
      const home = bookHome(c, accounts, id);
      pick = await home.library.translationModel(home.bookId);
    }
    const { engine } = planOf(chosen, pick, llm);
    return c.json({ enabled: mayTranslate(c, chosen) && (engine !== "ai" || mayUseAi(c)), engine } satisfies TranslationSettings);
  });

  // What translates one book: the admin's to see and to choose, or the one reader's of a library without profiles.
  const bookPick = async (library: Library, bookId: string): Promise<TranslatorPick> => {
    const { engine, model } = settings.get();
    const choices = [...(llm?.translators() ?? []), ...FREE];
    const usual = isService(engine) ? nameOf(FREE, engine) : (nameOf(choices, model) ?? llm?.answerer()?.name ?? null);
    return { model: await library.translationModel(bookId), usual, choices };
  };

  routes.on(["GET", "PUT"], "/books/:id/translation-model", bodyLimit({ maxSize: 4 * 1024, onError: (c) => invalidSettings(c, "the body is too large.") }), async (c) => {
    const id = c.req.param("id");
    if (!isReadableBookId(id)) return invalidId(c);
    const { session } = c.var;
    if (session && !session.actor.admin) return adminOnly(c);
    if (!(await c.var.library.book(id))) return bookNotFound(c);
    const { library, bookId } = bookHome(c, accounts, id);
    await llm?.ensureStatus();
    if (c.req.method === "PUT") {
      const model = readPick(c, await readJsonObject(c), [...(llm?.translators() ?? []), ...FREE]);
      if (model instanceof Response) return model;
      if (!(await library.setTranslationModel(bookId, model))) return bookNotFound(c);
    }
    return c.json(await bookPick(library, bookId));
  });

  /**
   * The chapter a request asks to have in a language, with what translates its book for this reader; or the answer that
   * refuses it.
   */
  async function wanted(c: Context<AppEnv>) {
    const id = c.req.param("id") ?? "";
    const lang = c.req.query("lang");
    if (!isReadableBookId(id)) return invalidId(c);
    if (!isLangCode(lang)) return invalidLang(c);
    const chosen = settings.get();
    if (!mayTranslate(c, chosen)) return apiError(c, 403, "translation_off", "The admin has turned translation off.");
    // Through the reader's shelf, like the chapter itself: a book that is not on it, or a share that has ended, is not found.
    const book = await c.var.library.book(id);
    if (!book) return bookNotFound(c);
    const chapter = book.chapters.find((candidate) => candidate.id === c.req.param("chapterId"));
    if (!chapter) return chapterNotFound(c);
    const home = bookHome(c, accounts, id);
    await llm?.ensureStatus();
    const plan = planOf(chosen, await home.library.translationModel(home.bookId), llm);
    // Only AI translates this book, and this reader may not have it.
    if (plan.engine === "ai" && !mayUseAi(c)) return apiError(c, 403, "translation_off", "The admin has not turned on AI translation for you.");
    return { lang, book, chapter, home, plan };
  }

  routes.get("/books/:id/chapters/:chapterId/translation", async (c) => {
    const asked = await wanted(c);
    if (asked instanceof Response) return asked;
    const { lang, book, chapter, home, plan } = asked;
    try {
      const help = await helpFor(c, llm, plan, book, { styles, library: home.library, bookId: home.bookId, lang, book, chapter });
      const translation = await translator.chapter(home, chapter, lang, plan.engine, help);
      // As big as the chapter: revalidating and gzipped, like it.
      return await sendJsonBody(c, translationBody(chapter, lang, JSON.stringify(translation)));
    } catch (error) {
      if (!(error instanceof TranslationError)) throw error;
      // Expected now and then: both services are unofficial, and an AI helper can be busy or over its limit. The reader is
      // told what they can act on, else to try again; the log says why.
      console.warn(`chapter translation failed: ${error.message}`);
      return apiError(c, 502, "translation_unavailable", (runsDeepRead(c) ? error.adminMessage : error.readerMessage) ?? "The translation did not come. Try again in a minute.");
    }
  });

  // For a book kept on a device (src/offline/keepBooks.ts), chapter after chapter. An address of its own, and not a word
  // added to the one above, which a server from before it would have taken for an opening, and started a translation.
  routes.get("/books/:id/chapters/:chapterId/translation/kept", async (c) => {
    const asked = await wanted(c);
    if (asked instanceof Response) return asked;
    const kept = await translator.kept(asked.home, asked.chapter, asked.lang);
    return kept ? sendJsonBody(c, jsonBody(JSON.stringify(kept))) : c.body(null, 204);
  });

  return routes;
}

/**
 * The admin's side: whether readers may have chapters translated, which service translates, and a try of it. Only with
 * profiles on, where there is an admin; only the admin reaches these, also while viewing as someone else.
 */
export function translationAdminRoutes(deps: Translation & { llm?: Ai }): Hono<AppEnv> {
  const { settings, translator, llm } = deps;
  const routes = new Hono<AppEnv>();
  const jsonLimit = bodyLimit({ maxSize: 4 * 1024, onError: (c) => invalidSettings(c, "the body is too large.") });

  routes.use("*", async (c, next) => (c.var.session?.actor.admin ? next() : adminOnly(c)));

  const view = async (): Promise<AdminTranslationSettings> => {
    await llm?.ensureStatus();
    return { ...settings.get(), usual: llm?.answerer()?.name ?? null, choices: llm?.translators() ?? [] };
  };

  routes.get("/", async (c) => c.json(await view()));

  routes.put("/", jsonLimit, async (c) => {
    const body = await readJsonObject(c);
    if (!body) return invalidSettings(c, SETTINGS_HELP);
    const patch: Partial<KeptTranslationSettings> = {};
    if (Object.hasOwn(body, "enabled")) {
      if (typeof body.enabled !== "boolean") {
        return apiError(c, 400, "invalid_enabled", "enabled is true or false: whether readers may have a chapter translated.");
      }
      patch.enabled = body.enabled;
    }
    if (Object.hasOwn(body, "engine")) {
      if (!isTranslationEngine(body.engine)) {
        return apiError(c, 400, "invalid_engine", `That is not a translation service DeepRead knows. Pick one of: ${TRANSLATION_ENGINES.join(", ")}.`);
      }
      patch.engine = body.engine;
    }
    if (Object.hasOwn(body, "model")) {
      await llm?.ensureStatus();
      const model = readPick(c, body, llm?.translators() ?? []);
      if (model instanceof Response) return model;
      patch.model = model;
    }
    if (Object.keys(patch).length === 0) return invalidSettings(c, SETTINGS_HELP);
    await settings.save(patch);
    return c.json(await view());
  });

  // One sentence with the chosen engine: the admin sees at once whether it answers from this computer, and how it reads.
  routes.post("/test", jsonLimit, async (c) => {
    const lang = (await readJsonObject(c))?.lang;
    if (!isLangCode(lang)) return invalidLang(c);
    await llm?.ensureStatus();
    const { engine, picks } = planOf(settings.get(), null, llm);
    // The admin's own, whoever they are viewing as: neither that person's permission nor their day has a part in it.
    const helper = isService(engine) ? null : llm?.translator(picks, { allowed: "all" });
    return c.json(await translator.test(lang, engine, helper ? { llm: helper, who: "the admin's try", book: { title: "A sample sentence", author: null } } : undefined));
  });

  return routes;
}
