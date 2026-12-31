import { autoUpdate, flip, inline, offset, shift, size, useFloating } from "@floating-ui/react";
import { Blend, Bookmark, ChevronDown, Eraser, Gift, Headphones, Highlighter, Languages, Layers, Lightbulb, Link as LinkIcon, MessageCircleQuestion, MessagesSquare, PencilLine, Share2 } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { LANGUAGES, type ExplainMode, type LangCode } from "../../shared/types.ts";
import { overlayOpen } from "../overlayOpen.ts";
import { namesOf } from "./friends/FriendsRow.tsx";
import { useHelperCredit } from "./aiStatusStore.ts";
import type { HandoffLink, HandoffTarget } from "./handoff.ts";
import { HandoffControl } from "./HandoffControl.tsx";
import { HighlightGroup, type HighlightChoice } from "./HighlightGroup.tsx";
import { blockOf } from "./textRanges.ts";
import { useDock } from "./useDock.ts";
import { useCanListen } from "./useNaturalVoice.ts";

type Props = {
  range: Range;
  compact: boolean;
  lang: LangCode;
  /** Opened from the keyboard: move focus to the first button. */
  autoFocus?: boolean;
  /** Selected by touch: the phone's own Copy menu sits above the text, so the bar goes below, clear of the handle. */
  touch?: boolean;
  onExplain: (mode: ExplainMode) => void;
  /** Opens a card to ask the reader's own question about the selection; absent when its words could not be placed in the book's text. */
  onAsk?: () => void;
  onListen: () => void;
  onReflect?: () => void;
  /** Connecting the selection with another passage; absent, as Bookmark, when its words could not be placed in the book's text. */
  onConnect?: () => void;
  /** Absent when the selection's words could not be placed in the book's text. */
  onBookmark?: () => void;
  onCopyLink: () => void;
  onShare: () => void;
  /** Highlighting the selection; absent when its words could not be found in the book's text to paint. */
  highlight?: HighlightChoice;
  /** The friends who highlighted any of these words, by name. */
  markedBy?: readonly string[];
  /** Handing the selection to an outside chat (Open in ChatGPT); absent when the admin turned it off. */
  handoff?: HandoffLink | null;
  onSent?: (link: HandoffLink, copied: Promise<boolean>) => void;
  onChooseHandoff?: (target: HandoffTarget) => void;
};

// The end handle hangs about 24px below the last selected line on Android and iOS.
const TOUCH_HANDLE_CLEARANCE = 32;
/** Room for the line next to the selection, which the reader may want to take in too, and a little air. */
const lineClearance = (range: Range): number => {
  const block = blockOf(range.startContainer);
  return (block ? parseFloat(getComputedStyle(block).lineHeight) || 0 : 0) + 8;
};
// A phone's bar while it shows only its first row, with a little air.
const BAR_ROOM = 88;
// The line that says who marked the words, under that row.
const MARKED_BY_ROOM = 32;

const MENU = ".selection-menu";

/**
 * Left and Right move between the buttons, as in any toolbar. The chat link is one of them. On a wide screen the list
 * under More is a column of its own: Up and Down move through it too, and the row does not run into it.
 */
function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  const menu = (event.target as Element).closest<HTMLElement>(MENU);
  const step = event.key === "ArrowRight" || (menu && event.key === "ArrowDown") ? 1 : event.key === "ArrowLeft" || (menu && event.key === "ArrowUp") ? -1 : 0;
  if (step === 0) return;
  const buttons = [...(menu ?? event.currentTarget).querySelectorAll<HTMLElement>("button, a[href]")].filter(
    (button) => !button.closest('[hidden], [role="menu"]') && (menu !== null || !button.closest(MENU)),
  );
  const at = buttons.indexOf(document.activeElement as HTMLElement);
  const next = buttons[(at + step + buttons.length) % buttons.length];
  next?.focus();
  event.preventDefault();
}

/**
 * The small bar that appears over selected text: how do you want this explained, or highlighted? One short row of what
 * is used most, no wider than the text itself, and the rest under More: a menu on a wide screen, a list in the bar on a
 * phone.
 */
export function SelectionBar({ range, compact, lang, autoFocus, touch, onExplain, onAsk, onListen, onReflect, onConnect, onBookmark, onCopyLink, onShare, highlight, markedBy = [], handoff, onSent, onChooseHandoff }: Props) {
  // For a reader the admin shared an AI with: whose it is, where they choose to use it. Sharing is caring.
  const credit = useHelperCredit();
  const canListen = useCanListen();
  const [expanded, setExpanded] = useState(false);
  // Another passage selected with the mouse while the bar is up: it starts from the short row again.
  const [shownFor, setShownFor] = useState(range);
  if (shownFor !== range) {
    setShownFor(range);
    setExpanded(false);
  }
  const actionsId = useId();
  const clearance = useRef(0);
  const { refs, floatingStyles, placement } = useFloating({
    placement: touch ? "bottom" : "top",
    middleware: [
      inline(),
      offset(() => clearance.current),
      flip({ padding: 64, crossAxis: false }),
      shift({ crossAxis: compact, padding: compact ? { top: 60, bottom: 12, left: 12, right: 12 } : 12 }),
    ],
    whileElementsMounted: autoUpdate,
  });
  const dock = useDock(
    compact,
    () => {
      const box = range.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom + (touch ? TOUCH_HANDLE_CLEARANCE : 0) };
    },
    () => [],
    BAR_ROOM + (markedBy.length > 0 ? MARKED_BY_ROOM : 0),
  );
  // Opened up, the bar may lie over the passage: the reader has chosen it, and asked for the rest of the list.
  const docked = dock && { ...dock.style, maxHeight: undefined };
  // The menu opens away from the passage, so what is being asked about stays in view while the reader chooses.
  const menu = useFloating({
    placement: placement.startsWith("top") ? "top-end" : "bottom-end",
    middleware: [
      offset(8),
      flip({ padding: { top: 64, bottom: 12 } }),
      shift({ padding: 12 }),
      size({
        padding: { top: 64, bottom: 12 },
        // Folded it has no height, so any side seems to fit: a limit set then would cut it short on that side once open.
        apply: ({ availableHeight, elements }) => {
          elements.floating.style.maxHeight = elements.floating.hidden ? "" : `${Math.max(0, availableHeight)}px`;
        },
      }),
    ],
    whileElementsMounted: autoUpdate,
  });
  const more = menu.refs.domReference;
  const menuOpen = expanded && !compact;
  // Escape folds the menu first and leaves the bar. Heard before the page's own Escape, which would close both.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || overlayOpen()) return;
      event.stopImmediatePropagation();
      const inside = refs.floating.current?.contains(document.activeElement);
      setExpanded(false);
      if (inside) (more.current as HTMLElement | null)?.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [menuOpen, more, refs]);

  function onMoreKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (compact || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
    event.preventDefault();
    flushSync(() => setExpanded(true));
    refs.floating.current?.querySelector<HTMLElement>(`${MENU} button`)?.focus({ preventScroll: true });
  }

  /** Tabbing out of the menu folds it; a press inside it (no related target) does not. */
  function blurred(event: FocusEvent<HTMLDivElement>) {
    const to = event.relatedTarget;
    if (!compact && to && to !== more.current && !event.currentTarget.contains(to)) setExpanded(false);
  }

  useLayoutEffect(() => {
    clearance.current = Math.max(touch ? TOUCH_HANDLE_CLEARANCE : 0, lineClearance(range));
    refs.setPositionReference({
      getBoundingClientRect: () => range.getBoundingClientRect(),
      getClientRects: () => range.getClientRects(),
    });
  }, [refs, range, touch]);

  // Ask opens a card with a box to write in, and the keyboard goes there, not back to the paragraph.
  const asked = useRef(false);
  // Closing the bar from inside (Escape, or a choice made) hands focus back to the paragraph.
  useLayoutEffect(() => {
    const bar = refs.floating.current;
    if (autoFocus) bar?.querySelector("button")?.focus({ preventScroll: true });
    return () => {
      if (asked.current || !bar?.contains(document.activeElement)) return;
      // React ignores focus events while it commits, so the paragraph takes focus once the bar is gone.
      // Words picked in a translation are no block of the book: the keyboard's place there is the button that shows
      // the paragraph's English, or the English itself where it stands above its translation.
      const start = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
      const block = blockOf(range.startContainer) ?? start?.closest(".row")?.querySelector<HTMLElement>(".see-original, [data-block]");
      queueMicrotask(() => block?.focus({ preventScroll: true }));
    };
  }, [refs, range, autoFocus]);

  // On a wide screen these two stand in the row; on a phone, which has room for four words, in the list.
  const native = (
    <button type="button" onClick={() => onExplain("native")}>
      {compact && <Languages size={18} aria-hidden />} In {LANGUAGES[lang]}
    </button>
  );
  const listen = canListen && (
    <button type="button" aria-label="Listen from here" title="Listen from here" onClick={onListen}>
      {compact && <Headphones size={18} aria-hidden />} Listen
    </button>
  );

  return (
    <div
      ref={refs.setFloating}
      style={docked ?? floatingStyles}
      className="popover selection-bar"
      data-dock={dock?.side}
      // A phone's first row: Explain, Ask and Highlight when the words can be placed in the book, and More.
      data-choices={compact ? 2 + (onAsk ? 1 : 0) + (highlight ? 1 : 0) : undefined}
      role="toolbar"
      aria-label={onReflect ? "Explain, highlight, or reflect on selected text" : highlight ? "Explain or highlight selected text" : "Explain selected text"}
      // Keep the text selected while a button is pressed.
      onMouseDown={(event) => event.preventDefault()}
      onKeyDown={moveFocus}
    >
      <button type="button" onClick={() => onExplain("simple")}>
        {compact && <MessageCircleQuestion size={18} aria-hidden />} Explain
      </button>
      {/* The reader's own question stands beside Explain: on a phone in the first row, not in the list under More. */}
      {onAsk && (
        <button
          type="button"
          onClick={() => {
            asked.current = true;
            onAsk();
          }}
        >
          {compact && <MessagesSquare size={18} aria-hidden />} Ask
        </button>
      )}
      {!compact && native}
      {!compact && listen}
      {!compact && highlight && <HighlightGroup {...highlight} quickAction={false} showPen={false} />}
      {compact && highlight && !highlight.editing && (
        <button type="button" aria-label={`Highlight in ${highlight.color}`} onClick={() => highlight.onPick(highlight.color)}>
          <Highlighter size={18} aria-hidden /> Highlight
        </button>
      )}
      {compact && highlight?.editing && (
        <button type="button" aria-label="Remove highlight" onClick={highlight.onRemove}>
          <Eraser size={18} aria-hidden /> Remove
        </button>
      )}
      <button
        ref={menu.refs.setReference}
        type="button"
        aria-expanded={expanded}
        aria-controls={actionsId}
        onClick={() => setExpanded(!expanded)}
        onKeyDown={onMoreKey}
      >
        More <ChevronDown className="selection-chevron" size={16} aria-hidden />
      </button>
      <div
        ref={compact ? undefined : menu.refs.setFloating}
        id={actionsId}
        className={compact ? "selection-extra" : "popover selection-menu"}
        style={compact ? undefined : menu.floatingStyles}
        hidden={!expanded}
        onBlur={blurred}
      >
        <button type="button" onClick={() => onExplain("deep")}>
          <Layers size={18} aria-hidden /> Deep dive
        </button>
        <button type="button" onClick={() => onExplain("example")}>
          <Lightbulb size={18} aria-hidden /> Example
        </button>
        {compact && native}
        {handoff && onSent && onChooseHandoff && <HandoffControl link={handoff} where="bar" onChoose={onChooseHandoff} onSent={onSent} />}
        {compact && listen}
        {!compact && (onReflect || onConnect || onBookmark) && <hr />}
        {onReflect && <button type="button" onClick={onReflect}><PencilLine size={18} aria-hidden /> Write a note</button>}
        {onConnect && <button type="button" onClick={onConnect}><Blend size={18} aria-hidden /> Connect</button>}
        {onBookmark && <button type="button" onClick={onBookmark}><Bookmark size={18} aria-hidden /> Bookmark</button>}
        {!compact && <hr />}
        <button type="button" onClick={onCopyLink}><LinkIcon size={18} aria-hidden /> Copy link</button>
        <button type="button" onClick={onShare}><Share2 size={18} aria-hidden /> Share</button>
        {compact && highlight && <HighlightGroup {...highlight} quickAction={false} removable={false} />}
        {credit && (
          <p className="selection-credit">
            <Gift size={13} aria-hidden /> {credit}
          </p>
        )}
      </div>
      {markedBy.length > 0 && <p className="selection-friends">Highlighted by {namesOf(markedBy)}</p>}
    </div>
  );
}
