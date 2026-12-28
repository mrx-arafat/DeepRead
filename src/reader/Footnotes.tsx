import { autoUpdate, flip, offset, shift, useFloating } from "@floating-ui/react";
import { X } from "lucide-react";
import { createContext, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { noteRefsIn, type NoteRef } from "../../shared/footnotes.ts";
import type { Block } from "../../shared/types.ts";
import { ensureMounted } from "./mountRegistry.ts";
import { uncover } from "./tongue/covered.ts";
import { inPages, showOnPage } from "./paging.ts";

type Reference = { blockId: string; markerId: string };
type Note = { block: Block; references: Reference[] };
const ChapterNotes = createContext<{ chapterId: string; notes: Map<string, Note>; dismiss: () => void } | null>(null);
const markerId = (blockId: string, start: number) => `footnote-ref-${blockId}-${start}`;

export function ChapterFootnotes({ chapterId, blocks, dismiss, children }: {
  chapterId: string; blocks: Block[]; dismiss: () => void; children: ReactNode;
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
    return { chapterId, notes, dismiss };
  }, [blocks, chapterId, dismiss]);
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

function FootnotePopover({ anchor, chapterId, note, label, close }: {
  anchor: HTMLButtonElement; chapterId: string; note: Block; label: string; close: () => void;
}) {
  const { refs, floatingStyles } = useFloating({
    elements: { reference: anchor }, strategy: "fixed", placement: "bottom-start",
    middleware: [offset(8), flip({ padding: 12 }), shift({ padding: 12 })], whileElementsMounted: autoUpdate,
  });
  useLayoutEffect(() => {
    const panel = refs.floating.current;
    panel?.showPopover?.();
    panel?.focus({ preventScroll: true });
  }, [refs]);
  // Safari before iOS 17 has no popovers: the note is then a plain floating box, taken away by closing it here.
  const dismiss = () => (refs.floating.current?.hidePopover ? refs.floating.current.hidePopover() : close());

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
      <p>{note.text}</p>
      <a href={`#${note.id}`} onClick={(event) => {
        event.preventDefault();
        dismiss();
        jumpTo(chapterId, note.id);
      }}>Jump to note</a>
    </div>, document.body
  );
}

export function FootnoteMarker({ block, noteRef, children }: { block: Block; noteRef: NoteRef; children: ReactNode }) {
  const chapter = useContext(ChapterNotes);
  const note = chapter?.notes.get(noteRef.target);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  if (!note || !chapter) return children;
  const id = markerId(block.id, noteRef.start);
  const label = `Footnote ${block.text.slice(noteRef.start, noteRef.end)}`;
  return <>
    <button type="button" id={id} className="footnote-marker" aria-label={label} aria-haspopup="dialog"
      aria-expanded={Boolean(anchor)} aria-controls={anchor ? `${id}-note` : undefined} onClick={(event) => {
        if (event.detail && window.getSelection()?.isCollapsed === false) return;
        chapter.dismiss();
        event.currentTarget.focus({ preventScroll: true });
        setAnchor(event.currentTarget);
      }}>{children}</button>
    {anchor && <FootnotePopover anchor={anchor} chapterId={chapter.chapterId} note={note.block} label={label} close={() => setAnchor(null)} />}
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
