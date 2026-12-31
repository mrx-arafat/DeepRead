import { Fragment, memo, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { markersIn } from "../../shared/footnotes.ts";
import { noteNumbers } from "../../shared/speech-audio.ts";
import type { AskNote, Block, HighlightColor, HighlightNote, LangCode, QuestionNote } from "../../shared/types.ts";
import { pageName } from "../../shared/unread-pages.ts";
import { TIER_PARAMS, useDeviceTier } from "../deviceTier.ts";
import { AskCard } from "./ask/AskCard.tsx";
import { askHere, type AskActions } from "./ask/useAsks.ts";
import { headingTags } from "./book.ts";
import { ChapterFootnotes, FootnoteBacklinks, FootnoteMarker } from "./Footnotes.tsx";
import { type Chunk, chunksOf, pinnedForNotes } from "./chunkWindow.ts";
import { HandoffCard, type SentPassage } from "./HandoffCard.tsx";
import { marksAlone } from "./highlights.ts";
import { NoteCard, type CardActions } from "./NoteCard.tsx";
import { bumpMounts } from "./mountRegistry.ts";
import { useCompactReader } from "./readerViewport.ts";
import { blockOf, termSpan, wholeWords, wordRangeAtPoint } from "./textRanges.ts";
import { Alone, toggleOriginal } from "./tongue/Alone.tsx";
import { openedOriginal } from "./tongue/covered.ts";
import { paragraphsIn, pressedRange, washParagraphs, wholePassage, type Passage } from "./tongue/picked.ts";
import { UnreadPage } from "./UnreadPage.tsx";
import { pickColumn } from "./tongue/sideBySide.ts";
import { useChunkWindow } from "./useChunkWindow.ts";
import { useWordCursor } from "./useWordCursor.ts";
import type { Lookup } from "./WordPopover.tsx";
import "./book-content.css";
import { blockText, offsetInBlock, rangeWithin, textPosition } from "./domText.ts";

/** What the reader can do with the text and its cards. Shared by every chapter on the page, so keep the functions stable. */
export type TextActions = CardActions & {
  onWord: (lookup: Lookup) => void;
  onSelect: (lookup: Lookup) => void;
  onDismiss: () => void;
  /** A press on the text that met no word: what is open closes, and on a phone the bars come or go. */
  onBlank: () => void;
  /** The card of a passage handed to an outside chat from the bar: closed, or its answer pasted and kept. */
  onCloseSent: () => void;
  onSaveSent: (sent: SentPassage, text: string) => void;
};

/**
 * Something of the page's own that stands in the text under one block, after everything that belongs to the block: the
 * card after a run of speed reading, the line to read down to. The same object for as long as it is the same thing, so
 * the rows hold.
 */
export type UnderBlock = { blockId: string; node: ReactNode };

/** A press on what stands under a block is its own: not one on bare paper, which brings a phone's bars or turns a page. */
const keepPress = (event: MouseEvent): void => event.stopPropagation();

type Props = {
  hasSourcePages?: boolean;
  /** How many pages the PDF has, for the window with its original pages. */
  pageCount?: number;
  blocks: Block[];
  pageLabels?: Record<string, string>;
  /**
   * Every block of the chapter, also those not shown: a first heading that only repeats the title (its printed markers
   * are then in the chapter title), and running matter. Footnotes are found in them, and a place in the chapter is
   * counted over them, as the server counts it.
   */
  allBlocks?: Block[];
  /** Questions for the whole book; each shows beside its own block. */
  notes: QuestionNote[];
  /** The reader's own questions for the whole book, drafts too; each shows beside its passage. One about a chapter as a whole is not shown here. */
  asks?: AskNote[];
  /** The card asked for last, of either kind: in the margin the older ones fold. */
  latestNoteId?: string;
  /** What their cards can do. Without it no ask is shown. */
  askActions?: AskActions;
  bookId: string;
  chapterId: string;
  actions: TextActions;
  /** The chapter in the reader's language, by block id, while translation is on and has arrived. */
  translation?: { lang: LangCode; blocks: Record<string, string>; /** Under each paragraph of the book, or in its place. */ view: "both" | "only" };
  /**
   * The reader's highlights in the book. With the translation alone, a paragraph highlighted whole is painted like the
   * book's own words and a press on it brings its highlight; one with some of its words highlighted shows a dab.
   */
  highlights?: HighlightNote[];
  /** The block the chapter opens at (the reader's saved place), so its text is on the page before the rest. */
  openAt?: string;
  /** The chapter comes after the one the reader opened, below it: its text opens as the reader nears it (useChunkWindow). */
  ahead?: boolean;
  /** A passage of this chapter handed to an outside chat from the bar, shown as a card beside its block until the answer is pasted. */
  sent?: SentPassage | null;
  /** What the page puts under one block of this chapter; null for the other chapters. */
  under?: UnderBlock | null;
  /** The card the page puts beside one block, as a note's: what a connected line is connected with. */
  beside?: UnderBlock | null;
  /** Both languages side by side: each row is a pair in two columns (tongue/sideBySide.ts). */
  side?: boolean;
};

// How long a touch selection must rest before the bar offers explanations: the handles may still be moving.
const TOUCH_SETTLE_MS = 400;

const FONTS = { serif: "var(--book-face)", "sans-serif": "var(--font-ui)", monospace: "ui-monospace, SFMono-Regular, Consolas, monospace" };

function typography(style: Block["style"]): CSSProperties | undefined {
  if (!style) return undefined;
  return {
    // Prose follows the reader's alignment preference; centered/right source elements keep their placement.
    textAlign: style.align === "center" || style.align === "right" ? style.align : undefined,
    fontFamily: style.fontFamily && FONTS[style.fontFamily],
    fontSize: typeof style.fontSize === "number" && Number.isFinite(style.fontSize) ? `${Math.min(2, Math.max(0.65, style.fontSize))}em` : undefined,
    fontWeight: style.bold ? 700 : undefined,
    fontStyle: style.italic ? "italic" : undefined,
  };
}

/**
 * A paragraph the book sets larger or smaller says so on its row: in two columns a row's two sides share one line height,
 * which has to grow or shrink with it (tongue/side.css).
 */
function rowScale(style: Block["style"]): CSSProperties | undefined {
  const size = style?.fontSize;
  return typeof size === "number" && Number.isFinite(size) && size !== 1 ? ({ "--row-scale": Math.min(2, Math.max(0.65, size)) } as CSSProperties) : undefined;
}

/** Only text and typed styles are rendered; every segment retains its offsets into the original text. */
function styledText(block: Block, start: number, end: number) {
  const runs = (block.runs ?? []).filter((run) => Number.isInteger(run.start) && Number.isInteger(run.end) && run.start >= 0 && run.end > run.start && run.end <= block.text.length && (
    Boolean(run.bold) !== Boolean(block.style?.bold) || Boolean(run.italic) !== Boolean(block.style?.italic) || run.underline || (run.fontFamily && run.fontFamily !== block.style?.fontFamily)
  ));
  if (!runs.length) return block.text.slice(start, end);
  const boundaries = [...new Set([start, end, ...runs.flatMap((run) => [Math.max(start, run.start), Math.min(end, run.end)]).filter((at) => at > start && at < end)])].sort((a, b) => a - b);
  return boundaries.slice(0, -1).map((from, index) => {
    const to = boundaries[index + 1]!;
    const active = runs.filter((run) => run.start <= from && run.end >= to);
    const text = block.text.slice(from, to);
    if (!active.length) return text;
    const style: CSSProperties = {};
    if (active.some((run) => run.bold)) style.fontWeight = 700;
    if (active.some((run) => run.italic)) style.fontStyle = "italic";
    if (active.some((run) => run.underline)) style.textDecoration = "underline";
    const family = active.findLast((run) => run.fontFamily)?.fontFamily;
    if (family) style.fontFamily = FONTS[family];
    return <span key={from} style={style}>{text}</span>;
  });
}

/** As high and as small as a number that opens its note, and in line boxes of the same height. */
const RAISED: CSSProperties = { fontSize: "0.75em", lineHeight: 1 };

export function formattedText(block: Block, start = 0, end = block.text.length) {
  const refs = block.noteRefs?.length ? markersIn(block) : [];
  // "Calcutta.1 The" in a PDF whose notes were not found: the number is raised, so that it does not read as part of the text.
  const lone = block.type === "paragraph" || block.type === "heading"
    ? noteNumbers(block.text).filter((number) => !block.noteRefs?.some((ref) => ref.start < number.end && number.start < ref.end)) : [];
  if (!refs.length && !lone.length) return styledText(block, start, end);
  let from = start;
  const parts = [...refs.map((ref) => ({ ...ref, ref: ref.target ? ref : null })), ...lone.map((number) => ({ ...number, ref: null }))]
    .filter((part) => part.start >= start && part.end <= end).sort((a, b) => a.start - b.start).map((part) => {
      const before = styledText(block, from, part.start);
      from = part.end;
      const number = styledText(block, part.start, part.end);
      return <Fragment key={part.start}>{before}{part.ref ? <FootnoteMarker block={block} noteRef={part.ref}>{number}</FootnoteMarker> : <sup style={RAISED}>{number}</sup>}</Fragment>;
    });
  return <>{parts}{styledText(block, from, end)}</>;
}

/**
 * A block's nested text nodes together equal block.text, so typography never changes source offsets. Its id is the
 * block's, and `charsBefore` is how much chapter text precedes it, so progress needs no walk over the whole chapter.
 */
const BlockText = memo(function BlockText({ block, bookId, hasSourcePages, pageCount, pageLabels, tag, tabbable, charsBefore }: { hasSourcePages: boolean; pageCount: number; block: Block; bookId: string; pageLabels?: Record<string, string>; tag: ReturnType<typeof headingTags>[number]; tabbable: boolean; charsBefore: number }) {
  const tabIndex = tabbable ? 0 : -1;
  const style = typography(block.style);
  if (block.unread) return <UnreadPage id={block.id} page={block.page} bookId={bookId} pageCount={pageCount} pageLabels={pageLabels} />;
  if (block.type === "image") {
    const image = block.image;
    // Figures are private book assets, never remote URLs or executable document content.
    if (!image || !/^figures\/[a-f0-9]{64}\.png$/.test(image.src)) return null;
    const src = `/api/books/${encodeURIComponent(bookId)}/${image.src}`;
    const sized = Number.isInteger(image.width) && image.width > 0 && Number.isInteger(image.height) && image.height > 0;
    const widths = sized ? [480, 960, 1440].filter((width) => width < image.width) : [];
    const srcSet = widths.length ? [...widths.map((width) => `${src}?width=${width} ${width}w`), `${src} ${image.width}w`].join(", ") : undefined;
    const figureStyle = image.layout && sized ? { "--figure-width": `${image.width}px` } as CSSProperties : undefined;
    return (
      <figure className="book-figure" data-book-figure={block.id} data-fixed-size={sized ? "" : undefined} id={block.id} data-figure-layout={image.layout} style={figureStyle}>
        <img src={src} srcSet={srcSet} sizes={srcSet ? `auto, (max-width: 72rem) 100vw, ${image.width}px` : undefined}
          style={sized ? { width: image.layout ? undefined : `min(100%, ${image.width}px)`, aspectRatio: `${image.width} / ${image.height}` } : undefined}
          width={image.width} height={image.height} alt={image.alt} loading="lazy" decoding="async" />
      </figure>
    );
  }
  if (block.type === "table" && block.rows?.length && block.rows.map((row) => row.join("\t")).join("\n") === block.text) {
    let offset = 0;
    return (
      <div className="book-table" data-block={block.id} tabIndex={tabIndex} style={style} id={block.id} data-chars-before={charsBefore}>
        <table aria-label={hasSourcePages ? `Table on page ${pageName(block.page, pageLabels)}` : "Table"}><tbody>{block.rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, cellIndex) => {
          const start = offset;
          offset += cell.length;
          const separator = cellIndex < row.length - 1 ? "\t" : rowIndex < block.rows!.length - 1 ? "\n" : "";
          offset += separator.length;
          return <td key={cellIndex}>{formattedText(block, start, start + cell.length)}{separator && <span className="book-table-separator" aria-hidden="true">{separator}</span>}</td>;
        })}</tr>)}</tbody></table>
      </div>
    );
  }
  if (block.type === "code") {
    return <pre className="book-code" data-block={block.id} tabIndex={tabIndex} style={style} id={block.id} data-chars-before={charsBefore}>{formattedText(block)}</pre>;
  }
  if (block.type === "heading" && tag) {
    const Tag = tag;
    return (
      <Tag data-block={block.id} tabIndex={tabIndex} style={style} id={block.id} data-chars-before={charsBefore}>
        {formattedText(block)}
      </Tag>
    );
  }
  return (
    <p className={block.format === "list-item" ? "book-list-item" : block.format === "figure-text" ? "book-figure-text" : block.format === "caption" ? "book-caption" : undefined} data-block={block.id} tabIndex={tabIndex} style={style} id={block.id} data-chars-before={charsBefore}>
      {formattedText(block)}
    </p>
  );
});

type Translation = NonNullable<Props["translation"]>;

/** Prose is read in the reader's language alone. A table, code and the words in a figure keep the book's own layout. */
const readsAlone = (block: Block): boolean => block.type === "heading" || (block.type === "paragraph" && block.format !== "figure-text" && block.format !== "footnote");

/** What every ask's card in a chapter is given, the same object until the screen changes. `here` is the ribbon on a card's page edge (askHere). */
type AskRow = { actions: AskActions; inline: boolean; here: (note: AskNote) => number };

type ChunkProps = {
  hasSourcePages: boolean;
  pageCount: number;
  chunk: Chunk;
  pageLabels?: Record<string, string>;
  /** The chapter's heading tags, by block index (chunk.start + row). */
  tags: ReturnType<typeof headingTags>;
  /** Chapter text before each block, by block id. */
  charsBefore: Map<string, number>;
  /** The notes on this chunk's blocks, in the book's order. */
  notes: QuestionNote[];
  latestNoteId: string | undefined;
  /** The reader's own questions on this chunk's blocks, and what every card of them is given. */
  asks: AskNote[];
  ask: AskRow | undefined;
  /** The passage handed to a chat, when its block is in this chunk. */
  sent: SentPassage | null;
  /** What the page puts under one of this chunk's blocks, and the card it puts beside one. */
  under: UnderBlock | null;
  beside: UnderBlock | null;
  bookId: string;
  actions: TextActions;
  translation: Translation | undefined;
  /** The colour of the reader's highlight in a block that its translation cannot be painted with, by block id. */
  dabs: ReadonlyMap<string, HighlightColor>;
  /** The blocks translated since the chapter was last drawn in the same way: they are written in. */
  fresh: ReadonlySet<string>;
  /** The one block in the chapter that Tab stops on, when it is in this chunk. */
  tabbable: string | undefined;
  /** Chunks are block wrappers while far ones can be placeholders; on the desktop they stay out of the layout. */
  windowed: boolean;
  attach: (element: HTMLDivElement | null) => () => void;
};

/** Props equal for the rows they draw: a note or a translation arriving in another chunk leaves this one alone. */
function sameRows(previous: ChunkProps, next: ChunkProps): boolean {
  if (previous.hasSourcePages !== next.hasSourcePages || previous.chunk !== next.chunk || previous.tags !== next.tags || previous.charsBefore !== next.charsBefore) return false;
  if (previous.pageLabels !== next.pageLabels || previous.pageCount !== next.pageCount) return false;
  if (previous.bookId !== next.bookId || previous.actions !== next.actions || previous.tabbable !== next.tabbable || previous.windowed !== next.windowed || previous.attach !== next.attach) return false;
  if (previous.notes.length !== next.notes.length || previous.notes.some((note, at) => note !== next.notes[at])) return false;
  if (previous.ask !== next.ask || previous.asks.length !== next.asks.length || previous.asks.some((note, at) => note !== next.asks[at])) return false;
  if (previous.sent !== next.sent || previous.under !== next.under || previous.beside !== next.beside) return false;
  if ((previous.latestNoteId !== next.latestNoteId) && (next.notes.length > 0 || next.asks.length > 0)) return false;
  if (previous.dabs !== next.dabs && next.chunk.blocks.some((block) => previous.dabs.get(block.id) !== next.dabs.get(block.id))) return false;
  if (previous.translation === next.translation) return true;
  if (!previous.translation || !next.translation || previous.translation.lang !== next.translation.lang || previous.translation.view !== next.translation.view) return false;
  return next.chunk.blocks.every((block) => previous.translation!.blocks[block.id] === next.translation!.blocks[block.id]);
}

/** The rows of one chunk: each block, the notes on it, and its translation under it or in its place. */
const TextChunk = memo(function TextChunk({ chunk, hasSourcePages, pageCount, pageLabels, tags, charsBefore, notes, latestNoteId, asks, ask, sent, under, beside, bookId, actions, translation, dabs, fresh, tabbable, windowed, attach }: ChunkProps) {
  return (
    <div ref={attach} className="text-chunk" data-chunk={chunk.key} data-window={windowed ? "" : undefined}>
      {chunk.blocks.map((block, at) => {
        const translated = translation?.blocks[block.id];
        const tag = tags[chunk.start + at] ?? null;
        const alone = translation?.view === "only" && translated && readsAlone(block);
        const own = <BlockText hasSourcePages={hasSourcePages} pageCount={pageCount} block={block} bookId={bookId} pageLabels={pageLabels} tag={tag} tabbable={block.id === tabbable} charsBefore={charsBefore.get(block.id) ?? 0} />;
        return (
          <div className="row" key={block.id} style={rowScale(block.style)}>
            {notes
              .filter((note) => note.blockId === block.id)
              .map((note) => (
                <NoteCard key={note.id} note={note} bookId={bookId} latest={note.id === latestNoteId} actions={actions} />
              ))}
            {/* One list for drafts and kept asks, keyed by the id they share: the card of a draft is not made again when its first answer is kept. */}
            {ask &&
              asks
                .filter((note) => note.blockId === block.id)
                .map((note) => (
                  <AskCard key={note.id} note={note} bookId={bookId} inline={ask.inline} latest={note.id === latestNoteId} pages={ask.actions.pages} models={ask.actions.models} here={ask.here(note)} chapterTitle={ask.actions.titleOf}
                    onTurns={ask.actions.onTurns} onSave={ask.actions.onSave} onRemove={ask.actions.onRemove} onOpenSource={ask.actions.onOpenSource} onBusy={ask.actions.onBusy} />
                ))}
            {beside?.blockId === block.id && beside.node}
            {sent?.blockId === block.id && <HandoffCard sent={sent} onClose={actions.onCloseSent} onSave={actions.onSaveSent} />}
            {alone ? (
              <Alone blockId={block.id} text={translated} lang={translation.lang} tag={block.type === "heading" ? tag : null} listItem={block.format === "list-item"}
                dab={dabs.get(block.id)} arrived={fresh.has(block.id)} tabbable={block.id === tabbable}>{own}</Alone>
            ) : own}
            {/* Translations stay beside the block, so every source offset remains in the original book text. */}
            {translation?.view === "both" && translated ? (
              <p className="block-translation" lang={translation.lang} dir="auto" data-translation-of={block.id}>
                {translated}
              </p>
            ) : null}
            {block.format === "footnote" && <FootnoteBacklinks block={block} />}
            {/* Last, so it stands under the block on a wide screen; a small one's row puts it at its foot (.row-under). */}
            {under?.blockId === block.id && <div className="row-under" onClick={keepPress}>{under.node}</div>}
          </div>
        );
      })}
    </div>
  );
}, sameRows);

/**
 * The book's own words in a selection, a line per block. A translation or a note card the selection ran over is left
 * out, so what is explained, highlighted or quoted is always the book's text.
 */
function bookText(ranges: Range[]): string {
  const lines: string[] = [];
  for (const range of ranges) {
    const part = range.cloneContents();
    const blocks = part.querySelectorAll("[data-block]");
    // Within one block the copy is a piece of its text alone, with no element around it.
    if (blocks.length === 0) lines.push(part.textContent ?? "");
    else lines.push(...Array.from(blocks, (block) => block.textContent ?? ""));
  }
  return lines.join("\n");
}

/** The words a selection cuts in two are taken whole, in a copy: what the reader has marked, and a phone's handles, stay where they are. */
function inWholeWords(selected: Range): Range {
  const range = selected.cloneRange();
  const first = blockOf(range.startContainer);
  const last = blockOf(range.endContainer);
  const start = first ? offsetInBlock(first, range.startContainer, range.startOffset) : -1;
  const end = last ? offsetInBlock(last, range.endContainer, range.endOffset) : Infinity;
  const from = first && wholeWords(blockText(first), start, first === last ? end : Infinity).start;
  const to = last && wholeWords(blockText(last), first === last ? start : -1, end).end;
  const startAt = first && from !== null && from !== start ? textPosition(first, from) : null;
  const endAt = last && to !== null && to !== end ? textPosition(last, to) : null;
  if (startAt) range.setStart(startAt.node, startAt.offset);
  if (endAt) range.setEnd(endAt.node, endAt.offset);
  return range;
}

const EMPTY_NOTES: QuestionNote[] = [];
const EMPTY_ASKS: AskNote[] = [];
const EMPTY_HIGHLIGHTS: HighlightNote[] = [];
const NONE_FRESH: ReadonlySet<string> = new Set();

/**
 * The text of one chapter. A tap on a word looks it up; a selection offers explanations. Both work by keyboard too.
 * On a phone only the chunks of rows near the reader are on the page; the rest hold their place as empty boxes of the
 * same height (useChunkWindow), so a chapter of thousands of paragraphs costs what is near the reader.
 */
export function ChapterText({ blocks, allBlocks = blocks, hasSourcePages = true, pageCount = 0, pageLabels, notes, asks = EMPTY_ASKS, latestNoteId, askActions, bookId, chapterId, actions, translation, highlights = EMPTY_HIGHLIGHTS, openAt, ahead, sent = null, under = null, beside = null, side = false }: Props) {
  const { onWord, onSelect, onDismiss, onBlank } = actions;
  const container = useRef<HTMLDivElement>(null);
  const params = TIER_PARAMS[useDeviceTier()];
  // The cursor moves through the chapter's blocks in book order, so it can step into a chunk that is still a placeholder.
  const order = useMemo(() => ({ chapterId, blockIds: blocks.filter((block) => block.type !== "image").map((block) => block.id) }), [chapterId, blocks]);
  const cursor = useWordCursor(blocks.find((block) => block.type !== "image" && block.text.trim())?.id, (word) => ask(word, "keyboard"), order);
  const tags = useMemo(() => headingTags(blocks), [blocks]);
  const chunks = useMemo(() => chunksOf(blocks, params.rowsPerChunk, params.charsPerChunk), [blocks, params.rowsPerChunk, params.charsPerChunk]);
  // How much of the chapter's text comes before each block: the same count the server makes for the shelf.
  const charsBefore = useMemo(() => {
    const before = new Map<string, number>();
    let total = 0;
    for (const block of blocks) {
      if (block.type === "image") continue;
      before.set(block.id, total);
      total += block.text.length;
    }
    return before;
  }, [blocks]);
  const chunkOfBlock = useMemo(() => {
    const keyOf = new Map<string, string>();
    for (const chunk of chunks) for (const block of chunk.blocks) keyOf.set(block.id, chunk.key);
    return keyOf;
  }, [chunks]);
  const notesByChunk = useMemo(() => {
    const byChunk = new Map<string, QuestionNote[]>();
    for (const note of notes) {
      const key = chunkOfBlock.get(note.blockId);
      if (!key) continue;
      const list = byChunk.get(key) ?? [];
      list.push(note);
      byChunk.set(key, list);
    }
    return byChunk;
  }, [chunkOfBlock, notes]);
  // The asks about a passage of this chapter. One about the chapter as a whole has no quote, and its card is in the box
  // after the text (ChapterAsk), not in a row.
  const asksByChunk = useMemo(() => {
    const byChunk = new Map<string, AskNote[]>();
    for (const note of asks) {
      const key = note.chapterId === chapterId && note.quote ? chunkOfBlock.get(note.blockId) : undefined;
      if (!key) continue;
      const list = byChunk.get(key) ?? [];
      list.push(note);
      byChunk.set(key, list);
    }
    return byChunk;
  }, [chunkOfBlock, asks, chapterId]);
  // Phones show an ask in the text like every card; wider screens in the margin.
  const inline = useCompactReader();
  const askRow = useMemo<AskRow | undefined>(
    () => askActions && { actions: askActions, inline, here: (note) => askHere(askActions.pages, allBlocks, blocks, note) },
    [askActions, inline, allBlocks, blocks],
  );
  // The chunks with a card that is not saved yet stay on the page (it streams, and would ask again), the handed-off
  // passage's card like a note's, and an ask's draft, which holds what the reader has typed. A saved card is only text:
  // its chunk comes and goes with the window, which keeps a book with many notes as light as one without. (An ask whose
  // answer is coming is pinned by useAsks.) What the page puts under a block stays too: it is there to be found again.
  const sentChunk = sent ? chunkOfBlock.get(sent.blockId) : undefined;
  const underChunk = under ? chunkOfBlock.get(under.blockId) : undefined;
  const besideChunk = beside ? chunkOfBlock.get(beside.blockId) : undefined;
  const noteChunks = useMemo(() => {
    const keys = pinnedForNotes(notesByChunk);
    if (sentChunk) keys.add(sentChunk);
    if (underChunk) keys.add(underChunk);
    if (besideChunk) keys.add(besideChunk);
    for (const [key, list] of asksByChunk) if (list.some((note) => note.turns.length === 0)) keys.add(key);
    return keys;
  }, [notesByChunk, sentChunk, underChunk, besideChunk, asksByChunk]);
  const chunkWindow = useChunkWindow({ container, bookId, chapterId, chunks, noteChunks, params, openAt, ahead, tongue: translation ? `${translation.view}${side ? "-side" : ""}:${translation.lang}` : side ? "both-side" : "" });
  const marks = useMemo(() => marksAlone(blocks, highlights.filter((mark) => mark.chapterId === chapterId)), [blocks, highlights, chapterId]);
  // A browser that cannot paint words (Safari before 17.2) shows every highlight as a dab.
  const dabs = useMemo(() => (typeof CSS !== "undefined" && "highlights" in CSS ? marks.part : new Map([...marks.whole, ...marks.part])), [marks]);
  // What the last drawing had, to tell a paragraph that has just been translated from a page that has just been turned.
  const drawn = useRef(translation);
  const fresh = useMemo(() => {
    const before = drawn.current;
    if (!before || !translation || before.view !== translation.view || before.lang !== translation.lang) return NONE_FRESH;
    return new Set(Object.keys(translation.blocks).filter((id) => !before.blocks[id]));
  }, [translation]);
  useLayoutEffect(() => {
    const before = drawn.current;
    drawn.current = translation;
    // The book's paragraphs were drawn anew, into or out of their translation's cover: what is painted on them is too.
    if (before !== translation && (before?.view === "only" || translation?.view === "only")) bumpMounts();
  }, [translation]);

  /**
   * The book's paragraphs that words selected in a translation of this chapter stand for, whole: no word of a
   * translation is tied to a word of the book, only a paragraph to its paragraph. Null for the book's own words.
   */
  function pickedIn(range: Range): Passage | null {
    return container.current?.contains(range.startContainer) ? wholePassage(paragraphsIn(range), blocks) : null;
  }

  /** The bar opens about whole paragraphs of the book, picked in their translation: `range` is the translated words. */
  function pick(range: Range, passage: Passage, via: "mouse" | "keyboard" | "touch") {
    onSelect({ range, text: passage.text, chapterId, blockId: passage.ids[0]!, via, paragraphs: passage.ids });
  }

  /** Ask about the selected text if there is any, else about `word`; with neither, close what is open. */
  function ask(word: Range | null, via: "mouse" | "keyboard" | "touch") {
    const selection = window.getSelection();
    // Translated words always get the bar, however few: a word of them is no word of the book to look up or keep.
    const translated = selection && !selection.isCollapsed ? selection.getRangeAt(0).cloneRange() : null;
    const passage = translated && pickedIn(translated);
    if (translated && passage) return pick(translated, passage, via);
    const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, index) => inWholeWords(selection.getRangeAt(index))) : [];
    const selected = bookText(ranges).trim();
    if (selection && !selection.isCollapsed && selected) {
      const range = ranges[0]!;
      const block = blockOf(range.startContainer);
      // A selection that starts in another chapter belongs to that chapter, not this one.
      if (!block?.dataset.block || !container.current?.contains(block)) return;
      const blockId = block.dataset.block;
      // A word or a short term ("a priori") gets its meaning, like a tap; anything longer is a passage to explain.
      // Not by touch: a long-press selects one word first, and its handles must stay to drag over the rest.
      const term = blockOf(range.endContainer) === block && via !== "touch" ? termSpan(range.toString()) : null;
      if (term) {
        const from = offsetInBlock(block, range.startContainer, range.startOffset);
        const termRange = rangeWithin(block, from + term.start, from + term.end);
        if (!termRange) return;
        selection.removeAllRanges();
        onWord({ range: termRange, text: termRange.toString(), chapterId, blockId });
      } else {
        onSelect({ range, text: selected.slice(0, 1500), chapterId, blockId, via });
      }
      return;
    }
    const block = word && blockOf(word.startContainer);
    if (word && block?.dataset.block) onWord({ range: word, text: word.toString(), chapterId, blockId: block.dataset.block });
    else if (via === "mouse") onBlank();
    else onDismiss();
  }

  /**
   * A press on a paragraph in the reader's language alone opens the book's own words, or closes them. One highlighted
   * whole brings its highlight as well, as a press on highlighted words of the book does: the bar, about that paragraph.
   */
  function press(blockId: string, x: number, y: number) {
    toggleOriginal(blockId);
    if (openedOriginal() !== blockId || !marks.whole.has(blockId)) return;
    const range = pressedRange(blockId, x, y);
    const passage = wholePassage([blockId], blocks);
    if (range && passage) pick(range, passage, "mouse");
  }

  function handleMouseUp(event: MouseEvent<HTMLDivElement>) {
    // A selection dragged from the book text may end on a translation. One made in a translation is about its paragraphs.
    const target = event.target instanceof Element ? event.target : null;
    if (event.button !== 0 || !target?.closest("[data-block], [data-translation-of]")) return;
    const alone = target.closest<HTMLElement>(".translated")?.dataset.translationOf;
    if (target.closest(".footnote-marker, .connection-rings") && window.getSelection()?.isCollapsed !== false) return;
    const { clientX, clientY } = event;
    // Wait a tick: a plain click only clears an old selection after mouseup.
    setTimeout(() => {
      // In the reader's language alone a press opens the book's own words.
      if (alone && window.getSelection()?.isCollapsed !== false) return press(alone, clientX, clientY);
      const word = wordRangeAtPoint(clientX, clientY);
      if (word) cursor.placeAt(word);
      ask(word, "mouse");
    }, 0);
  }

  // A touch selection is made by a long-press and the handles, and neither sends a mouseup. So after a touch,
  // follow the selection itself: hide the bar while the handles move, and offer it again once they rest.
  // Mouse selections stay with mouseup, and keyboard ones with Enter, so neither pops the bar mid-selection.
  const askByTouch = useEffectEvent(() => ask(null, "touch"));
  // The paragraphs that translated words stand for are washed from the first word selected, by mouse or by touch, so
  // the reader sees what the bar will be about before it opens.
  const washPicked = useEffectEvent((selection: Selection | null) => {
    washParagraphs(container, selection && !selection.isCollapsed ? (pickedIn(selection.getRangeAt(0))?.ids ?? null) : null);
  });
  useEffect(() => {
    let touch = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onPointerDown = (event: PointerEvent) => {
      touch = event.pointerType !== "mouse";
    };
    // A key, or a mouseup (a pen, a double-tap), hands the selection back to the keyboard or the mouse.
    const onOtherInput = () => {
      touch = false;
      clearTimeout(timer);
    };
    const onSelectionChange = () => {
      clearTimeout(timer);
      const selection = window.getSelection();
      washPicked(selection);
      // A collapsed selection is a tap, which mouseup already handles.
      if (!touch || !selection || selection.isCollapsed || !container.current?.contains(selection.anchorNode)) return;
      onDismiss();
      timer = setTimeout(askByTouch, TOUCH_SETTLE_MS);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onOtherInput, true);
    document.addEventListener("mouseup", onOtherInput, true);
    document.addEventListener("selectionchange", onSelectionChange);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onOtherInput, true);
      document.removeEventListener("mouseup", onOtherInput, true);
      document.removeEventListener("selectionchange", onSelectionChange);
      washParagraphs(container, null);
    };
  }, [onDismiss]);

  const { mounted } = chunkWindow;
  const windowed = mounted !== "all";
  const content = (
    <div
      ref={container}
      className="chapter-text"
      // In two columns a selection keeps to the column the press began in (tongue/sideBySide.ts).
      onPointerDown={pickColumn}
      onMouseUp={handleMouseUp}
      onKeyDown={cursor.onKeyDown}
      // The keyboard selects from the paragraph it is on, which Tab reaches with no press before it.
      onFocus={(event) => {
        pickColumn(event);
        cursor.onFocus(event);
      }}
      onBlur={cursor.onBlur}
    >
      {chunks.map((chunk) =>
        windowed && !mounted.has(chunk.key) ? (
          // Holds the chunk's place at its measured (or estimated) height until the reader comes near.
          <div key={chunk.key} ref={chunkWindow.chunkRef(chunk.key)} className="text-chunk" data-chunk={chunk.key} data-window="" data-placeholder="" style={{ height: `${chunkWindow.heightFor(chunk)}px` }} />
        ) : (
          <TextChunk
            hasSourcePages={hasSourcePages}
            pageCount={pageCount}
            key={chunk.key}
            chunk={chunk}
            pageLabels={pageLabels}
            tags={tags}
            charsBefore={charsBefore}
            notes={notesByChunk.get(chunk.key) ?? EMPTY_NOTES}
            latestNoteId={latestNoteId}
            asks={asksByChunk.get(chunk.key) ?? EMPTY_ASKS}
            ask={askRow}
            sent={sentChunk === chunk.key ? sent : null}
            under={underChunk === chunk.key ? under : null}
            beside={besideChunk === chunk.key ? beside : null}
            bookId={bookId}
            actions={actions}
            translation={translation}
            dabs={dabs}
            fresh={fresh}
            tabbable={chunk.blocks.some((block) => block.id === cursor.tabbable) ? cursor.tabbable : undefined}
            windowed={windowed}
            attach={chunkWindow.chunkRef(chunk.key)}
          />
        ),
      )}
    </div>
  );
  return <ChapterFootnotes bookId={bookId} chapterId={chapterId} blocks={allBlocks} dismiss={onDismiss} onOpen={askActions?.onOpenSource}>{content}</ChapterFootnotes>;
}
