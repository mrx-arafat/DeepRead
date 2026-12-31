import { autoUpdate, flip, offset, shift, useFloating } from "@floating-ui/react";
import { X } from "lucide-react";
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { noteRefsIn, type NoteRef } from "../../shared/footnotes.ts";
import type { AskSource, Block } from "../../shared/types.ts";
import { unreachable } from "../api.ts";
import { cachedChapter, loadChapter } from "./chapterCache.ts";
import { ensureMounted } from "./mountRegistry.ts";
import { uncover } from "./tongue/covered.ts";
import { inPages, showOnPage } from "./paging.ts";
import { aPanel } from "./panel.ts";
import { passageHref } from "./passageLink.ts";

type Reference = { blockId: string; markerId: string };
type Note = { block: Block; references: Reference[] };
/** Opens a line in another chapter of the book, with the way back to the reader's page. */
type OpenElsewhere = (source: AskSource) => void;
const ChapterNotes = createContext<{ bookId: string; chapterId: string; notes: Map<string, Note>; dismiss: () => void; onOpen?: OpenElsewhere } | null>(null);
/** The chapter a block is in, by its id ("c9-b4"). */
const chapterOf = (blockId: string): string | null => /^(.+)-b\d+$/.exec(blockId)?.[1] ?? null;
const markerId = (blockId: string, start: number) => `footnote-ref-${blockId}-${start}`;

export function ChapterFootnotes({ bookId, chapterId, blocks, dismiss, onOpen, children }: {
  bookId: string; chapterId: string; blocks: Block[]; dismiss: () => void; onOpen?: OpenElsewhere; children: ReactNode;
}) {
  const value = useMemo(() => {
    const notes = new Map<string, Note>();
    for (const block of blocks) {
      if (block.format === "footnote") notes.set(block.id, { block, references: [] });
    }
    for (const block of blocks) {
      if (!block.noteRefs) continue;
      for (const ref of noteRefsIn(block)) {
        notes.get(ref.target)?.references.push({ blockId: block.id, markerId: markerId(block.id, ref.start) });
      }
    }
    return { bookId, chapterId, notes, dismiss, onOpen };
  }, [blocks, bookId, chapterId, dismiss, onOpen]);
  return <ChapterNotes.Provider value={value}>{children}</ChapterNotes.Provider>;
}

function jumpTo(chapterId: string, blockId: string, id = blockId) {
  const block = ensureMounted(chapterId, blockId);
  uncover(block);
  const element = id === blockId ? block : document.getElementById(id);
  if (!element) return;
  element.focus({ preventScroll: true });
  if (inPages()) showOnPage(element.getBoundingClientRect());
  else element.scrollIntoView({ block: "center" });
}

/** The words of a note in another chapter, which may have to be asked for first. */
function NoteElsewhere({ bookId, chapterId, blockId, onJump }: { bookId: string; chapterId: string; blockId: string; onJump?: (note: Block) => void }) {
  const [note, setNote] = useState(() => cachedChapter(bookId, chapterId)?.blocks.find((block) => block.id === blockId));
  const [failed, setFailed] = useState<{ why: string; again: boolean } | null>(null);
  const asking = !note && !failed;
  useEffect(() => {
    if (!asking) return;
    const leaving = new AbortController();
    loadChapter(bookId, chapterId, leaving.signal).then(
      (chapter) => {
        if (leaving.signal.aborted) return;
        const found = chapter.blocks.find((block) => block.id === blockId);
        if (found) setNote(found);
        else setFailed({ why: "This note is not in the book any more.", again: false });
      },
      (error: unknown) => {
        if (!leaving.signal.aborted) setFailed({ why: unreachable(error) ? (error as Error).message : "The note could not be opened.", again: true });
      },
    );
    return () => leaving.abort();
  }, [asking, bookId, chapterId, blockId]);
  if (failed) return <p role="alert">{failed.why} {failed.again && <button type="button" className="link-button" onClick={() => setFailed(null)}>Try again</button>}</p>;
  if (!note) return <p role="status">Opening the note...</p>;
  return <>
    <p>{note.text}</p>
    {onJump && <a href={passageHref(bookId, chapterId, blockId)} onClick={(event) => {
      event.preventDefault();
      onJump(note);
    }}>Jump to note</a>}
  </>;
}

function FootnotePopover({ anchor, label, close, children }: {
  anchor: HTMLButtonElement; label: string; close: () => void; children: (dismiss: () => void) => ReactNode;
}) {
  const { refs, floatingStyles } = useFloating({
    elements: { reference: anchor }, strategy: "fixed", placement: "bottom-start",
    middleware: [offset(8), flip({ padding: 12 }), shift({ padding: 12 })], whileElementsMounted: autoUpdate,
  });
  useLayoutEffect(() => {
    const panel = refs.floating.current;
    const leave = aPanel(panel);
    panel?.showPopover();
    panel?.focus({ preventScroll: true });
    return leave;
  }, [refs]);
  const dismiss = () => refs.floating.current?.hidePopover();

  return createPortal(
    <div ref={refs.setFloating} id={`${anchor.id}-note`} popover="auto" role="dialog" aria-label={label}
      className="popover footnote-popover" tabIndex={-1} style={floatingStyles}
      onToggle={(event) => { if (event.newState === "closed") close(); }}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) dismiss();
      }}>
      <div className="word-head">
        <strong className="word-term">{label}</strong>
        <button type="button" className="icon-button" aria-label="Close footnote" onClick={dismiss}>
          <X size={18} aria-hidden />
        </button>
      </div>
      {children(dismiss)}
    </div>, document.body
  );
}

export function FootnoteMarker({ block, noteRef, children }: { block: Block; noteRef: NoteRef; children: ReactNode }) {
  const chapter = useContext(ChapterNotes);
  const note = chapter?.notes.get(noteRef.target);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const elsewhere = note ? null : chapterOf(noteRef.target);
  if (!chapter || (!note && (!elsewhere || elsewhere === chapter.chapterId))) return children;
  const id = markerId(block.id, noteRef.start);
  const label = `Footnote ${block.text.slice(noteRef.start, noteRef.end)}`;
  return <>
    <button type="button" id={id} className="footnote-marker" aria-label={label} aria-haspopup="dialog"
      aria-expanded={Boolean(anchor)} aria-controls={anchor ? `${id}-note` : undefined} onClick={(event) => {
        if (event.detail && window.getSelection()?.isCollapsed === false) return;
        chapter.dismiss();
        event.currentTarget.focus({ preventScroll: true });
        // Its own number closes an open note. Before iOS 17 the focus above may just have done so: set again it would stay shut.
        setAnchor(anchor ? null : event.currentTarget);
      }}>{children}</button>
    {anchor && <FootnotePopover anchor={anchor} label={label} close={() => setAnchor(null)}>{(dismiss) => note ? <>
      <p>{note.block.text}</p>
      <a href={`#${note.block.id}`} onClick={(event) => {
        event.preventDefault();
        dismiss();
        jumpTo(chapter.chapterId, note.block.id);
      }}>Jump to note</a>
    </> : <NoteElsewhere bookId={chapter.bookId} chapterId={elsewhere!} blockId={noteRef.target} onJump={chapter.onOpen && (({ id: blockId, text: quote }) => {
      dismiss();
      chapter.onOpen!({ chapterId: elsewhere!, blockId, offset: 0, quote, before: "", after: "", part: 1 });
    })} />}</FootnotePopover>}
  </>;
}

export function FootnoteBacklinks({ block }: { block: Block }) {
  const chapter = useContext(ChapterNotes);
  const references = chapter?.notes.get(block.id)?.references;
  if (!chapter || !references?.length) return null;
  return <div className="footnote-backlinks">{references.map((reference, i) =>
    <a key={reference.markerId} href={`#${reference.markerId}`} onClick={(event) => {
      event.preventDefault();
      jumpTo(chapter.chapterId, reference.blockId, reference.markerId);
    }}>Back to reference{references.length > 1 && ` ${i + 1}`}</a>
  )}</div>;
}
