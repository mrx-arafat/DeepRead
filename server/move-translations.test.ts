// A real library on disk in a temp dir, and the chapter translator with an injected fetch, so nothing touches the network.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Chapter, ChapterTranslation, ParsedBook } from "../shared/types.ts";
import { createChapterTranslator } from "./chapter-translation.ts";
import { createLibrary } from "./library.ts";
import type { Library } from "./library.ts";
import { fingerprint, moveTranslations } from "./move-translations.ts";

/** Chapters c1, c2 ... of these paragraphs, with ids as the parser counts them. */
const chapters = (...texts: string[][]): Chapter[] =>
  texts.map((lines, c) => ({
    id: `c${c + 1}`,
    title: `Chapter ${c + 1}`,
    startPage: 1,
    endPage: 1,
    blocks: lines.map((text, b) => ({ id: `c${c + 1}-b${b + 1}`, type: "paragraph", text, page: 1 })),
  }));

const book = (...texts: string[][]): ParsedBook => ({ title: "Walks", author: null, pageCount: 1, warnings: [], chapters: chapters(...texts) });

describe("a book's translations when its PDF is read again", () => {
  let dataDir: string;
  let library: Library;
  let bookId: string;

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "deepread-move-translations-"));
    library = createLibrary(dataDir);
  });
  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true });
  });

  async function add(parsed: ParsedBook): Promise<void> {
    const uploadPath = await library.newUploadPath("book");
    await writeFile(uploadPath, "%PDF-1.4");
    ({ id: bookId } = await library.add({ uploadPath, sha256: "ab".repeat(32), parsed, cover: null }));
  }

  /** Every chapter of the book opened in Bangla, and the texts the service was sent for it. The service says `<said>:<text>`. */
  async function openAll(said: string): Promise<{ sent: string[]; shown: Array<ChapterTranslation["blocks"]> }> {
    const sent: string[] = [];
    const translator = createChapterTranslator({
      fetchImpl: async (_url, init) => {
        const texts = JSON.parse(String(init?.body)) as string[];
        sent.push(...texts);
        return Response.json(texts.map((text) => ({ translations: [{ text: `${said}:${text}`, to: "bn" }] })));
      },
    });
    const shown: Array<ChapterTranslation["blocks"]> = [];
    for (const chapter of (await library.book(bookId))!.chapters) {
      shown.push((await translator.chapter({ library, bookId }, chapter, "bn", "microsoft")).blocks);
    }
    return { sent, shown };
  }

  it("should translate only the paragraphs whose text changed, whatever chapter and place the others are in now", async () => {
    await add(book(["The river was quiet.", "It seemed as power", "ful as the hills.", "Night fell."], ["A second walk.", "The path was steap."]));
    expect((await openAll("old")).sent).toHaveLength(6);

    // Two halves are one paragraph now, a chapter begins earlier, and one word is spelled another way.
    const mended = book(["The river was quiet.", "It seemed as powerful as the hills."], ["Night fell."], ["A second walk.", "The path was steep."]);
    expect(await library.readAgain(bookId, async () => mended)).toBe("read");

    const { sent, shown } = await openAll("new");
    expect(sent).toEqual(["It seemed as powerful as the hills.", "The path was steep."]);
    expect(shown).toEqual([
      { "c1-b1": "old:The river was quiet.", "c1-b2": "new:It seemed as powerful as the hills." },
      { "c2-b1": "old:Night fell." },
      { "c3-b1": "old:A second walk.", "c3-b2": "new:The path was steep." },
    ]);
  });

  it("should give a chapter opened after it its own translation while the old text is still being translated, and keep nothing of that late one", async () => {
    await add(book(["It seemed as power", "ful as the hills.", "Night fell."]));
    let release = (): void => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let calls = 0;
    const translator = createChapterTranslator({
      fetchImpl: async (_url, init) => {
        const said = ++calls === 1 ? "old" : "new";
        if (said === "old") await held;
        return Response.json((JSON.parse(String(init?.body)) as string[]).map((text) => ({ translations: [{ text: `${said}:${text}`, to: "bn" }] })));
      },
    });
    const open = async (): Promise<ChapterTranslation> => translator.chapter({ library, bookId }, (await library.book(bookId))!.chapters[0]!, "bn", "microsoft");

    const before = open();
    await vi.waitFor(() => expect(calls).toBe(1));
    await library.readAgain(bookId, async () => book(["It seemed as powerful as the hills.", "Night fell."]));
    const after = open();
    release();
    const blocks = { "c1-b1": "new:It seemed as powerful as the hills.", "c1-b2": "new:Night fell." };
    expect((await after).blocks).toEqual(blocks);
    await before;
    expect(await openAll("later")).toEqual({ sent: [], shown: [blocks] });
  });
});

describe("moveTranslations", () => {
  const made = (source: string, text: string, more = {}) => ({ source: fingerprint(source), text, engine: "ai", ...more });

  it("should give the same words translated two ways back in order, and to none when nothing says which is whose", () => {
    const files = [{ blocks: { "c1-b1": made("Yes.", "one"), "c1-b2": made("Night fell.", "night"), "c1-b3": made("Yes.", "two") } }];
    expect(moveTranslations(files, chapters(["Yes."], ["Night fell.", "Yes."]))).toEqual(
      new Map([["c1", { blocks: { "c1-b1": made("Yes.", "one") } }], ["c2", { blocks: { "c2-b1": made("Night fell.", "night"), "c2-b2": made("Yes.", "two") } }]]),
    );
    expect(moveTranslations(files, chapters(["Yes.", "Yes.", "Yes."], ["Night fell.", "Night fell."]))).toEqual(
      new Map([["c2", { blocks: { "c2-b1": made("Night fell.", "night"), "c2-b2": made("Night fell.", "night") } }]]),
    );
  });

  it("should keep that an AI failed at a paragraph, so that it is not asked and paid for again", () => {
    const failed = made("A hard one.", "", { aiFails: 3 });
    expect(moveTranslations([null, { blocks: { "c1-b1": failed, "c1-b2": "damaged" } }], chapters(["New."], ["A hard one."]))).toEqual(new Map([["c2", { blocks: { "c2-b1": failed } }]]));
  });
});
