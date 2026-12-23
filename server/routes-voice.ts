// The natural voice over HTTP: whether this server reads it, and a sentence of a book as an MP3. The sentence is made by
// the voice box (voice.ts) the first time anyone asks, and kept with the book, so every reader after that is sent the
// kept clip and the voice box is not asked again.
import { createHash } from "node:crypto";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Chapter, ParsedBook } from "../shared/types.ts";
import { textForListening } from "../shared/footnotes.ts";
import { VOICE_MAKE } from "../shared/speech-audio.ts";
import type { AppEnv } from "./app-env.ts";
import type { Accounts } from "./deps.ts";
import { apiError, bookNotFound, invalidBody, invalidId, readJsonObject } from "./http.ts";
import { bookHome } from "./routes-translation.ts";
import { createRateLimit } from "./rate-limit.ts";
import type { RateWindow } from "./rate-limit.ts";
import { isReadableBookId } from "./shares.ts";
import { VoiceUnavailable } from "./voice.ts";
import type { Voice, VoiceClip } from "./voice.ts";

/**
 * Named in every clip's key: a new voice or model, or a new make of clip (how it is trimmed, how loud, how packed),
 * changes it. The clips kept under the old name stay where they are and are never sent as the new ones.
 */
const VOICE = `kokoro-82m/af_heart/${VOICE_MAKE}`;
/** A sentence, with room for a long one: the reader sends one sentence at a time. */
const MAX_TEXT = 1200;
const BODY_HELP = 'send JSON like {"text": "A sentence of the book.", "speed": 1}, with speed from 0.5 to 2.';

/**
 * How many new clips one reader may have made: a reader listening at twice the speed to short sentences, and pressing
 * Next, stays well inside both. Past them their device's voice reads for a minute (src/reader/natural.ts). Clips already
 * kept are not counted. Each clip is kept in the book owner's space, so this is also how fast a reader a book is shared
 * with could fill it.
 */
export const VOICE_LIMITS: RateWindow[] = [
  { limit: 60, windowMs: 60_000 },
  { limit: 1200, windowMs: 60 * 60_000 },
];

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
  // By who is signed in (the admin when viewing as someone), or everyone together on a server without profiles.
  const madeBy = createRateLimit(VOICE_LIMITS);
  const routes = new Hono<AppEnv>();
  const jsonLimit = bodyLimit({ maxSize: 8 * 1024, onError: (c) => invalidBody(c, "the body is too large.") });
  // By library, then book and clip: two readers reaching the same sentence at once share one making of it.
  const making = new WeakMap<object, Map<string, Promise<VoiceClip>>>();
  let toldOfOtherMake = false;

  routes.get("/voice", (c) => c.json({ server: voice !== undefined }));

  // Without a voice box the address is unknown, like any other.
  if (!voice) return routes;

  routes.post("/books/:id/voice", jsonLimit, async (c) => {
    const id = c.req.param("id");
    if (!isReadableBookId(id)) return invalidId(c);
    const body = await readJsonObject(c);
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    const speed = typeof body?.speed === "number" ? Math.round(body.speed * 100) / 100 : Number.NaN;
    if (!text || text.length > MAX_TEXT || !(speed >= 0.5 && speed <= 2)) return invalidBody(c, BODY_HELP);
    // Through the reader's shelf, like the chapter itself: a book that is not on it, or a share that has ended, is not found.
    const book = await c.var.library.book(id);
    if (!book) return bookNotFound(c);
    // Only the book's own words are read: the voice box reads nothing else for anyone, and the clips fill the owner's space.
    if (!inBook(book, text)) return apiError(c, 422, "not_in_book", "Only the book's own text is read aloud.");

    // Kept with the book in its owner's library, so a shared book is read aloud once for the owner and everyone it is shared with.
    const home = bookHome(c, accounts, id);
    const key = clipKey(text, speed);
    const send = (clip: Buffer) => c.body(new Uint8Array(clip), 200, { "content-type": "audio/mpeg" });
    const kept = await home.library.readVoice(home.bookId, key);
    if (kept) return send(kept);

    const inLibrary = making.get(home.library) ?? new Map<string, Promise<VoiceClip>>();
    making.set(home.library, inLibrary);
    const name = `${home.bookId}\n${key}`;
    let clip = inLibrary.get(name);
    if (!clip) {
      if (!madeBy.take(c.var.session?.actor.id ?? "", Date.now())) {
        c.header("Retry-After", "60");
        return apiError(c, 429, "voice_busy", "Too many sentences read aloud just now. Your device's voice reads for a minute.");
      }
      const asked = voice.clip(text, speed);
      clip = asked;
      inLibrary.set(name, asked);
      // The reader gets the clip the moment the voice box answers, and it is kept with the book after that: storage may
      // be far from here (R2), and waiting on it added to every sentence's silence. Until it is kept, an ask for the same
      // sentence gets this one.
      void asked
        .then((made) => {
          if (made.make === VOICE_MAKE) return home.library.writeVoice(home.bookId, key, made.mp3);
          // A voice box that is older or newer than this DeepRead makes the clip sound another way: the reader hears
          // it, but kept under this DeepRead's name it would be sent as one of its own long after the box is updated.
          if (!toldOfOtherMake) console.warn(`the voice box makes clips as "${made.make}" and this DeepRead as "${VOICE_MAKE}": they are read but not kept. Update the older of the two.`);
          toldOfOtherMake = true;
        })
        // A clip the voice box could not make is answered below, and there is nothing to keep.
        .catch(() => {})
        .finally(() => inLibrary.delete(name));
    }
    try {
      return send((await clip).mp3);
    } catch (error) {
      if (!(error instanceof VoiceUnavailable)) throw error;
      // Expected now and then: the voice box is another machine. The reader's device voice reads meanwhile; the log says why.
      console.warn(`natural voice unavailable: ${error.message}`);
      return apiError(c, 503, "voice_unavailable", "The natural voice cannot be reached just now.");
    }
  });

  return routes;
}
