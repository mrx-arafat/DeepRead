import { autoUpdate, flip, inline, offset, shift, useFloating } from "@floating-ui/react";
import { Bookmark, ChevronDown, Eraser, Gift, Headphones, Highlighter, Languages, Layers, Lightbulb, Link as LinkIcon, MessageCircleQuestion, MessagesSquare, PencilLine, Share2 } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { LANGUAGES, type ExplainMode, type LangCode } from "../../shared/types.ts";
import { useHelperCredit } from "./aiStatusStore.ts";
import type { HandoffLink, HandoffTarget } from "./handoff.ts";
import { HandoffControl } from "./HandoffControl.tsx";
import { HighlightGroup, type HighlightChoice } from "./HighlightGroup.tsx";
import { canSpeak } from "./speech.ts";
import { blockOf } from "./textRanges.ts";
import { useDock } from "./useDock.ts";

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
  /** Absent when the selection's words could not be placed in the book's text. */
  onBookmark?: () => void;
  onCopyLink: () => void;
  onShare: () => void;
  /** Highlighting the selection; absent when its words could not be found in the book's text to paint. */
  highlight?: HighlightChoice;
  /** Handing the selection to an outside chat (Open in ChatGPT); absent when the admin turned it off. */
  handoff?: HandoffLink | null;
  onSent?: (link: HandoffLink, copied: Promise<boolean>) => void;
  onChooseHandoff?: (target: HandoffTarget) => void;
};

// The end handle hangs about 24px below the last selected line on Android and iOS.
const TOUCH_HANDLE_CLEARANCE = 32;
// A phone's bar while it shows only its first row, with a little air.
const BAR_ROOM = 88;

/** Left and Right move between the buttons, as in any toolbar. The chat link is one of them. */
function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>("button, a[href]")].filter((button) => !button.closest('[hidden], [role="menu"]'));
  const at = buttons.indexOf(document.activeElement as HTMLElement);
  const next = buttons[(at + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length];
  next?.focus();
  event.preventDefault();
}

/** The small bar that appears over selected text: how do you want this explained, or highlighted? */
export function SelectionBar({ range, compact, lang, autoFocus, touch, onExplain, onAsk, onListen, onReflect, onBookmark, onCopyLink, onShare, highlight, handoff, onSent, onChooseHandoff }: Props) {
  // For a reader the admin shared an AI with: whose it is, where they choose to use it. Sharing is caring.
  const credit = useHelperCredit();
  const [expanded, setExpanded] = useState(false);
  const actionsId = useId();
  const { refs, floatingStyles } = useFloating({
    placement: touch ? "bottom" : "top",
    middleware: [
      inline(),
      offset(touch ? TOUCH_HANDLE_CLEARANCE : 8),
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
    BAR_ROOM,
  );
  // Opened up, the bar may lie over the passage: the reader has chosen it, and asked for the rest of the list.
  const docked = dock && { ...dock.style, maxHeight: undefined };
  useLayoutEffect(() => {
    refs.setPositionReference({
      getBoundingClientRect: () => range.getBoundingClientRect(),
      getClientRects: () => range.getClientRects(),
    });
  }, [refs, range]);

  // Ask opens a card with a box to write in, and the keyboard goes there, not back to the paragraph.
  const asked = useRef(false);
  // Closing the bar from inside (Escape, or a choice made) hands focus back to the paragraph.
  useLayoutEffect(() => {
    const bar = refs.floating.current;
    if (autoFocus) bar?.querySelector("button")?.focus({ preventScroll: true });
    return () => {
      if (asked.current || !bar?.contains(document.activeElement)) return;
      // React ignores focus events while it commits, so the paragraph takes focus once the bar is gone.
      const block = blockOf(range.startContainer);
      queueMicrotask(() => block?.focus({ preventScroll: true }));
    };
  }, [refs, range, autoFocus]);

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
      {compact && (
        <button type="button" aria-expanded={expanded} aria-controls={actionsId} onClick={() => setExpanded(!expanded)}>
          More <ChevronDown className="selection-chevron" size={16} aria-hidden />
        </button>
      )}
      <div id={actionsId} className="selection-extra" hidden={compact && !expanded}>
        <button type="button" onClick={() => onExplain("deep")}>
          {compact && <Layers size={18} aria-hidden />} Deep dive
        </button>
        <button type="button" onClick={() => onExplain("example")}>
          {compact && <Lightbulb size={18} aria-hidden />} Example
        </button>
        <button type="button" onClick={() => onExplain("native")}>
          {compact && <Languages size={18} aria-hidden />} In {LANGUAGES[lang]}
        </button>
        {handoff && onSent && onChooseHandoff && <HandoffControl link={handoff} where="bar" onChoose={onChooseHandoff} onSent={onSent} />}
        {canSpeak && (
          <button type="button" aria-label="Listen from here" title="Listen from here" onClick={onListen}>
            <Headphones size={16} aria-hidden /> Listen
          </button>
        )}
        {onReflect && <button type="button" onClick={onReflect}><PencilLine size={16} aria-hidden /> Reflect</button>}
        {onBookmark && <button type="button" onClick={onBookmark}><Bookmark size={16} aria-hidden /> Bookmark</button>}
        <button type="button" onClick={onCopyLink}><LinkIcon size={16} aria-hidden /> Copy link</button>
        <button type="button" onClick={onShare}><Share2 size={16} aria-hidden /> Share</button>
        {highlight && <HighlightGroup {...highlight} quickAction={!compact} removable={!compact} />}
        {credit && (
          <p className="selection-credit">
            <Gift size={13} aria-hidden /> {credit}
          </p>
        )}
      </div>
    </div>
  );
}
