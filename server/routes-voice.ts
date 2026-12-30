// The natural voice over HTTP: whether this server reads it, a sentence of a book as an MP3, and the sentences a reader
// will get to, made before their turn. A sentence is made by the voice box (voice.ts) once, through the one line to it
// (voice-line.ts), and kept with the book, so every reader after that is sent the kept clip and the voice box is not
// asked again. The clips just read and the ones coming are also held in memory, so a sentence's turn does not wait on
// the place the books are kept.
import { createHash } from "node:crypto";
import { Hono } from "hono";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Chapter, ParsedBook } from "../shared/types.ts";
import { textForListening } from "../shared/footnotes.ts";
import { VOICE_MAKE } from "../shared/speech-audio.ts";
import type { AppEnv } from "./app-env.ts";
import type { Accounts } from "./deps.ts";
import { apiError, bookNotFound, invalidBody, invalidId, readJsonObject } from "./http.ts";
import type { Library } from "./library.ts";
import { bookHome } from "./routes-translation.ts";
import { createRateLimit } from "./rate-limit.ts";
import type { RateWindow } from "./rate-limit.ts";
import { isReadableBookId } from "./shares.ts";
import { createVoiceLine, VoiceOverLimit } from "./voice-line.ts";
import type { Sentence } from "./voice-line.ts";
import { VoiceUnavailable } from "./voice.ts";
import type { Voice } from "./voice.ts";

/**
 * Named in every clip's key: a new voice or model, or a new make of clip (how it is trimmed, how loud, how packed),
 * changes it. The clips kept under the old name stay where they are and are never sent as the new ones.
 */
const VOICE = `kokoro-82m/af_heart/${VOICE_MAKE}`;
/** A sentence, with room for a long one: the reader sends one sentence at a time. */
const MAX_TEXT = 1200;
const BODY_HELP = 'send JSON like {"text": "A sentence of the book.", "speed": 1}, with speed from 0.5 to 2.';
/** How many sentences a reader's page may send as the ones it will get to: some minutes of reading. */
const MAX_AHEAD = 40;
const AHEAD_HELP = `send JSON like {"texts": ["The next sentence.", "The one after it."], "speed": 1}, with at most ${MAX_AHEAD} sentences of at most ${MAX_TEXT} letters each, and speed from 0.5 to 2.`;

/**
 * How many new clips one reader may have made by asking for a sentence now: a reader listening at twice the speed to
 * short sentences, and pressing Next, stays well inside both. Past them their device's voice reads for a minute
 * (src/reader/natural.ts). Clips already kept are not counted. Each clip is kept in the book owner's space, so this is
 * also how fast a reader a book is shared with could fill it.
 *
 * The sentences made ahead from a reader's list are counted apart, against the same numbers again, so a list never
 * uses up what its reader may ask for now. Together they are the most one reader can have made, whoever's book it is.
 */
export const VOICE_LIMITS: RateWindow[] = [
  { limit: 60, windowMs: 60_000 },
  { limit: 1200, windowMs: 60 * 60_000 },
];

/**
 * How many bytes of clips this server holds in memory, for every reader and book together: the sentences just read and
 * the ones coming. A clip is 6 kB for a second of speech, so this is about 45 minutes of it, or the lists of some ten
 * readers at once. The clips asked for longest ago go first. It is a fixed size because the server may be a small one.
 */
export const VOICE_MEMORY_BYTES = 16 * 1024 * 1024;

type ClipMemory = { get(name: string): Buffer | undefined; set(name: string, clip: Buffer): void };

function createClipMemory(limit: number): ClipMemory {
  // The clip asked for longest ago first.
  const clips = new Map<string, Buffer>();
  let bytes = 0;
  return {
    get(name) {
      const clip = clips.get(name);
      if (clip) {
        clips.delete(name);
        clips.set(name, clip);
      }
      return clip;
    },
    set(name, clip) {
      bytes += clip.length - (clips.get(name)?.length ?? 0);
      clips.delete(name);
      clips.set(name, clip);
      for (const [oldest, old] of clips) {
        if (bytes <= limit) break;
        clips.delete(oldest);
        bytes -= old.length;
      }
    },
  };
}

/**
 * How long a reader's ask for a sentence now may stay open. Past it the answer is that the voice cannot be reached,
 * while the sentence, if the box has it, is still finished and kept for the next ask. It is under the 60 seconds after
 * which a proxy in front of DeepRead gives up on a silent answer (nginx's `proxy_read_timeout`), so the reader's page
 * hears it from DeepRead and not as a broken connection.
 */
const NOW_ANSWER_MS = 50_000;

/** A sentence of a book as the line to the voice box knows it, with where its clip is kept. */
type BookSentence = Sentence & { library: Library; bookId: string; key: string };

/** The name a clip is kept under: the same sentence at the same speed is the same clip for every reader of the book. */
const clipKey = (text: string, speed: number): string => createHash("sha256").update(`${VOICE}\n${speed}\n${text}`).digest("hex");

/**
 * Text as it is compared with the book: letters, marks and digits only, one space between their runs. The reader sends a
 * sentence of a block as the voice should say it, a joining dash turned into a comma (src/reader/voicing.ts) and maybe
 * from a word in the middle (after a pause), so punctuation and spacing are not compared, only the words.
 */
const comparable = (text: string): string => text.normalize("NFKC").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

// A chapter's title and blocks as compared, each apart from the next: library.ts never changes a parsed chapter it has
// loaded, so this is made once and goes when the book does.
const chapterTexts = new WeakMap<Chapter, string>();

/**
 * Whether `text` is whole words of the book, one after another as they are there: in a chapter's title (read before its
 * text) or in one of its blocks. A sentence starts and ends at a word, and is read again from a word, never inside one.
 */
function inBook(book: ParsedBook, text: string): boolean {
  const wanted = ` ${comparable(text)} `;
  // A "sentence" with no words ("... ", a line of dots) is looked for as it is.
  if (!wanted.trim()) return book.chapters.some((chapter) => chapter.title.includes(text) || chapter.blocks.some((block) => block.text.includes(text)));
  return book.chapters.some((chapter) => {
    let texts = chapterTexts.get(chapter);
    if (texts === undefined) {
      // "|" is never in compared text, so a match cannot run from one block into the next.
      const passages = chapter.blocks.flatMap((block) => {
        const spoken = textForListening(block);
        return spoken === block.text ? [block.text] : [block.text, spoken];
      });
      texts = ` ${[chapter.title, ...passages].map(comparable).join(" | ")} `;
      chapterTexts.set(chapter, texts);
    }
    return texts.includes(wanted);
  });
}

export function voiceRoutes(deps: { voice?: Voice; accounts?: Accounts }): Hono<AppEnv> {
  const { voice, accounts } = deps;
  const routes = new Hono<AppEnv>();
  const jsonLimit = bodyLimit({ maxSize: 8 * 1024, onError: (c) => invalidBody(c, "the body is too large.") });

  routes.get("/voice", (c) => c.json({ server: voice !== undefined }));

  // Without a voice box the addresses are unknown, like any other.
  if (!voice) return routes;

  // By who is signed in (the admin when viewing as someone), or everyone together on a server without profiles.
  const madeNow = createRateLimit(VOICE_LIMITS);
  const madeAhead = createRateLimit(VOICE_LIMITS);
  const memory = createClipMemory(VOICE_MEMORY_BYTES);
  // A number for each library, so the same book id in two readers' libraries is two books.
  const libraries = new WeakMap<Library, number>();
  let numbered = 0;
  const numberOf = (library: Library): number => {
    const known = libraries.get(library);
    if (known !== undefined) return known;
    libraries.set(library, ++numbered);
    return numbered;
  };
  /** Whether the voice box last made a clip another way than this DeepRead keeps them. */
  let otherMake = false;

  // One line for the whole server: the same sentence of the same book is one clip, whichever reader asks.
  const line = createVoiceLine<BookSentence>({
    voice,
    async kept(sentence) {
      const held = memory.get(sentence.name);
      if (held) return held;
      const clip = await sentence.library.readVoice(sentence.bookId, sentence.key);
      if (clip) memory.set(sentence.name, clip);
      return clip;
    },
    made(sentence, clip) {
      if (clip.make === VOICE_MAKE) {
        otherMake = false;
        // In memory at once and kept with the book after that: storage may be far from here (R2), and nobody waits on it.
        memory.set(sentence.name, clip.mp3);
        void sentence.library.writeVoice(sentence.bookId, sentence.key, clip.mp3);
        return true;
      }
      // A voice box that is older or newer than this DeepRead makes the clip sound another way: the reader hears it,
      // but kept under this DeepRead's name it would be sent as one of its own long after the box is updated.
      if (!otherMake) console.warn(`the voice box makes clips as "${clip.make}" and this DeepRead as "${VOICE_MAKE}": they are read but not kept. Update the older of the two.`);
      otherMake = true;
      return false;
    },
  });

  /**
   * The sentence in the library that keeps its clips: the book owner's, so a shared book is read aloud once for the
   * owner and everyone it is shared with. Only for a book the reader's shelf has just answered for.
   */
  function sentenceOf(c: Context<AppEnv>, id: string, text: string, speed: number): BookSentence {
    const home = bookHome(c, accounts, id);
    const key = clipKey(text, speed);
    return { name: `${numberOf(home.library)}\n${home.bookId}\n${key}`, text, speed, library: home.library, bookId: home.bookId, key };
  }

  const speedOf = (body: Record<string, unknown> | null): number => (typeof body?.speed === "number" ? Math.round(body.speed * 100) / 100 : Number.NaN);
  const validSpeed = (speed: number): boolean => speed >= 0.5 && speed <= 2;

  routes.post("/books/:id/voice", jsonLimit, async (c) => {
    const id = c.req.param("id");
    if (!isReadableBookId(id)) return invalidId(c);
    const body = await readJsonObject(c);
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    const speed = speedOf(body);
    if (!text || text.length > MAX_TEXT || !validSpeed(speed)) return invalidBody(c, BODY_HELP);
    const began = performance.now();
    // Through the reader's shelf, like the chapter itself: a book that is not on it, or a share that has ended, is not
    // found. Before memory too: a clip in it is only for those who may read the book.
    const book = await c.var.library.book(id);
    if (!book) return bookNotFound(c);
    // Only the book's own words are read: the voice box reads nothing else for anyone, and the clips fill the owner's space.
    if (!inBook(book, text)) return apiError(c, 422, "not_in_book", "Only the book's own text is read aloud.");
    const shelved = performance.now();

    // How long this server took, and over what: the time a listener waits beyond it is the network's.
    const send = (clip: Buffer, from: string) =>
      c.body(new Uint8Array(clip), 200, {
        "content-type": "audio/mpeg",
        "server-timing": `shelf;dur=${(shelved - began).toFixed(1)}, clip;dur=${(performance.now() - shelved).toFixed(1)};desc="${from}"`,
      });
    const sentence = sentenceOf(c, id, text, speed);
    const held = memory.get(sentence.name);
    if (held) return send(held, "memory");

    const who = c.var.session?.actor.id ?? "";
    // The reader stops waiting when their page goes on to another sentence, and this server when it has taken too long.
    const gone = c.req.raw.signal;
    const late = new AbortController();
    const tooLong = setTimeout(() => late.abort(), NOW_ANSWER_MS);
    try {
      const found = await line.now(sentence, { signal: AbortSignal.any([gone, late.signal]), pay: () => madeNow.take(who, Date.now()) });
      return send(found.mp3, found.from);
    } catch (error) {
      if (error instanceof VoiceOverLimit) {
        c.header("Retry-After", "60");
        return apiError(c, 429, "voice_busy", "Too many sentences read aloud just now. Your device's voice reads for a minute.");
      }
      if (error instanceof VoiceUnavailable) {
        // Expected now and then: the voice box is another machine. The reader's device voice reads meanwhile; the log says why.
        console.warn(`natural voice unavailable: ${error.message}`);
        return apiError(c, 503, "voice_unavailable", "The natural voice cannot be reached just now.");
      }
      // 499, "client closed request": the reader went on to another sentence, and nobody is there to hear this one.
      if (gone.aborted) return new Response(null, { status: 499 });
      if (late.signal.aborted) {
        console.warn(`natural voice unavailable: a sentence of ${text.length} letters was not made in ${NOW_ANSWER_MS / 1000} s`);
        return apiError(c, 503, "voice_unavailable", "The natural voice cannot be reached just now.");
      }
      throw error;
    } finally {
      clearTimeout(tooLong);
    }
  });

  // Forty sentences of 1200 letters, each letter up to three bytes, with room for how JSON writes them.
  const aheadLimit = bodyLimit({ maxSize: 256 * 1024, onError: (c) => invalidBody(c, "the body is too large.") });

  routes.post("/books/:id/voice/ahead", aheadLimit, async (c) => {
    const id = c.req.param("id");
    if (!isReadableBookId(id)) return invalidId(c);
    const body = await readJsonObject(c);
    const sent: unknown = body?.texts;
    if (!Array.isArray(sent) || sent.length > MAX_AHEAD || !sent.every((text): text is string => typeof text === "string" && text.length <= MAX_TEXT)) return invalidBody(c, AHEAD_HELP);
    const speed = speedOf(body);
    // Nothing is read at no speed: an empty list need not name one.
    if (sent.length > 0 && !validSpeed(speed)) return invalidBody(c, AHEAD_HELP);

    const who = c.var.session?.actor.id ?? "";
    const shelf = c.var.library;
    const asker = {
      // Asked again before each sentence is sent to the voice box: the share may have ended, or the book been removed.
      reads: async () => (await shelf.book(id)) !== null,
      pay: () => madeAhead.take(who, Date.now()),
    };
    // The reader stopped listening.
    if (sent.length === 0) {
      line.ahead(who, [], asker);
      return c.json({ queued: 0 }, 202);
    }
    const book = await c.var.library.book(id);
    if (!book) return bookNotFound(c);
    // What is not in the book is left out, not refused: the rest of the list is still worth having ready.
    // A voice box of another make reads the sentence wanted now and nothing ahead: none of it would be kept, here or in
    // memory, so it would be made a second time when its turn came.
    const texts = otherMake ? [] : [...new Set(sent.map((text) => text.trim()))].filter((text) => text && inBook(book, text));
    line.ahead(who, texts.map((text) => sentenceOf(c, id, text, speed)), asker);
    return c.json({ queued: texts.length }, 202);
  });

  return routes;
}
