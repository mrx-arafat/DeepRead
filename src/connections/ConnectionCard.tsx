// What a line is connected with: a card in the margin beside it, and a sheet at the foot of a phone.
import { Blend, X } from "lucide-react";
import { useId, useLayoutEffect, useRef } from "react";
import type { CSSProperties, MouseEvent, ReactElement } from "react";
import { Link } from "wouter";
import { CONNECTIONS_PATH } from "../library/KeptHead.tsx";
import { scrollBehavior } from "../motion.ts";
import { marginNow } from "../reader/cardDock.ts";
import { footTop, inPages, pageFrame } from "../reader/paging.ts";
import { trackPanel, updatePanels } from "../reader/panelMax.ts";
import { topbarBottom } from "../reader/readerViewport.ts";
import { connectedWith, LinkedPassages } from "./ConnectionParts.tsx";
import type { LinksProps } from "./ConnectionParts.tsx";
import { useKeyboardRoom } from "./useKeyboardRoom.ts";
import "./connect.css";

type Props = LinksProps & { onClose: () => void };

/** The tallest the margin card gets, in rem (connect.css has the same): two passages with their thoughts fit. */
const CARD_REM = 38;
/** What the card leaves free above and below it, in px. */
const GAP_PX = 12;
/** The least of the card that shows, in px: the page moves for that much, even when its line then leaves the window. */
const LEAST_PX = 200;
/** What stays in the window above `down`, in px, so that the last rows of the card's line can still be read. */
const LINE_PX = 40;

/** Where the text begins in the window: under the top bar, or in pages at the page's own top, below its strip. */
const textTop = (): number => (inPages() ? pageFrame().top : topbarBottom() + GAP_PX);

/**
 * Stands a card beside the text high enough for all of it to show, so the page stays where it is being read. It keeps
 * that place beside its paragraph, but gives way to the cards above it as they open, grow and close.
 */
function standBeside(panel: HTMLElement, row: Element): () => void {
  const topOf = (box: Element): number => box.getBoundingClientRect().top;
  // Everything in the margin goes under what comes before it in the text.
  const above = (): Element[] => [...document.querySelectorAll(".note, .tip")].filter((other) => other.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING);
  const { top, bottom } = panel.getBoundingClientRect();
  const over = Math.max(0, bottom - (footTop(true) - GAP_PX));
  const wanted = Math.max(textTop(), top - over) - topOf(row);
  let lifted = 0;
  const place = (): void => {
    const highest = Math.max(topOf(row) + wanted, ...above().map((other) => other.getBoundingClientRect().bottom + GAP_PX));
    const lift = Math.max(0, Math.round(topOf(panel) + lifted - highest));
    if (lift !== lifted) panel.style.setProperty("--lift", `${lift}px`);
    lifted = lift;
    // A card above that grew has moved this one, lifted or not: how tall it may be is another matter then.
    updatePanels();
  };
  place();
  const known = new WeakSet<Element>();
  // Told of a card when it is first watched, when its size changes, and when it leaves the page.
  const sizes = new ResizeObserver(place);
  const watch = (): void => {
    for (const other of above()) {
      if (known.has(other)) continue;
      known.add(other);
      sizes.observe(other);
    }
  };
  watch();
  const cards = new MutationObserver(watch);
  const page = panel.closest("main.page");
  if (page) cards.observe(page, { childList: true, subtree: true });
  return () => {
    sizes.disconnect();
    cards.disconnect();
  };
}

/** Brings a card under its paragraph into the window, but only as far as the line it belongs to can stay there too: the rest of the card scrolls. */
function bringUp(panel: HTMLElement, row: Element, down: number): void {
  const box = panel.getBoundingClientRect();
  const foot = footTop(true) - GAP_PX;
  const line = row.getBoundingClientRect().top + down - LINE_PX;
  const by = Math.max(Math.min(box.bottom - foot, line - textTop()), box.top + LEAST_PX - foot);
  if (by > 0) window.scrollBy({ top: by, behavior: scrollBehavior() });
}

function Head({ id, count, onClose }: { id: string; count: number; onClose: () => void }): ReactElement {
  return (
    <header className="connected-head">
      <h2 id={id}>
        <Blend size={18} aria-hidden /> {connectedWith(count)}
      </h2>
      <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
        <X size={18} aria-hidden />
      </button>
    </header>
  );
}

const seeAll = (count: number) =>
  count > 1 && (
    <Link href={CONNECTIONS_PATH} className="connected-all">
      See all my connections
    </Link>
  );

/** `down`: how far the line's end is below the top of its paragraph, in px, so the card starts beside the line in a long one. */
export function ConnectionCard({ onClose, down, ...links }: Props & { down: number }): ReactElement {
  const card = useRef<HTMLElement>(null);
  const title = useId();
  const count = links.links.length;
  useLayoutEffect(() => {
    const panel = card.current;
    const row = panel?.closest(".row");
    if (!panel || !row) return;
    const untrack = trackPanel(panel, true, CARD_REM);
    let leave: (() => void) | undefined;
    // Beside the text only where the page has a margin: not in two columns, wide as the window may be (cardDock.ts).
    if (marginNow()) {
      leave = standBeside(panel, row);
      const { top } = panel.getBoundingClientRect();
      // Under other cards it can still start below the window; in pages it stands on the page of its line.
      if (!inPages() && (top < topbarBottom() || footTop() - top < LEAST_PX)) panel.scrollIntoView({ block: "center", behavior: scrollBehavior() });
    } else if (!inPages()) bringUp(panel, row, down);
    updatePanels();
    return () => {
      leave?.();
      untrack();
    };
  }, []);
  return (
    <aside ref={card} className="note connected-card" aria-labelledby={title} style={{ "--beside": `${down}px` } as CSSProperties} onKeyDown={(event) => event.key === "Escape" && onClose()}>
      <Head id={title} count={count} onClose={onClose} />
      <div className="connected-body">
        <LinkedPassages {...links} />
        {seeAll(count)}
      </div>
    </aside>
  );
}

export function ConnectionSheet({ onClose, ...links }: Props): ReactElement {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const count = links.links.length;
  useKeyboardRoom(dialog, true);
  // Closed before it leaves the page: only then does the browser give the keyboard back to where it was.
  useLayoutEffect(() => {
    const box = dialog.current;
    box?.showModal();
    return () => {
      if (box?.open) box.close();
    };
  }, []);
  // The sheet fills its own box, so a press on the dialog itself is one on the page behind it.
  const closeOnBackdrop = (event: MouseEvent<HTMLDialogElement>): void => {
    if (event.target === event.currentTarget) onClose();
  };
  return (
    <dialog
      ref={dialog}
      className="connected-sheet"
      aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={closeOnBackdrop}
    >
      <div className="connected-sheet-page">
        <Head id={title} count={count} onClose={onClose} />
        <LinkedPassages {...links} />
        {seeAll(count)}
      </div>
    </dialog>
  );
}
