import { BookMinus, Download, Ellipsis, Info, Pencil, Pin, PinOff, ScanText, Share2, Trash2 } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { FocusEvent, KeyboardEvent, RefObject } from "react";
import { Link } from "wouter";
import { DeviceActions } from "./OnDevice.tsx";
import type { DeviceActionsProps } from "./OnDevice.tsx";

type Props = {
  bookId: string;
  title: string;
  disabled: boolean;
  /** The "more" button, so the row can hand focus back to it when an edit or a removal question closes. */
  triggerRef: RefObject<HTMLButtonElement | null>;
  /** Whether the book is pinned to the top of the shelf, which turns the first action into its undoing. */
  pinned: boolean;
  /** Pins the book, or unpins it when it is pinned. Every book has it, the reader's own and the ones shared with them. */
  onPin: () => void;
  /** Absent for a book shared with the reader: only its owner changes it. */
  onEdit?: () => void;
  /** Absent where the book cannot be shared: without profiles, or a book someone else shared. */
  onShare?: () => void;
  /** Absent where there is no PDF of the reader's own to read again. */
  onReadAgain?: () => void;
  /** The PDF was read before the import knew what it knows now: said under Fix broken text, and only there. */
  oldReading?: true;
  /** Absent where a book cannot be kept on this device. */
  device?: DeviceActionsProps;
  onRemove: () => void;
  /** A book someone shared with the reader, which Remove only takes off their shelf. */
  shared?: boolean;
  /** An EPUB says who translated it, where it came from and on what terms: a page of its own shows that. */
  edition?: boolean;
};

/** Place the panel on the side with room for both actions when it cannot fit below the trigger. */
export function menuOpensAbove(triggerTop: number, triggerBottom: number, panelHeight: number, viewportHeight: number): boolean {
  const roomBelow = viewportHeight - triggerBottom;
  return roomBelow < panelHeight + 8 && triggerTop > roomBelow;
}

/**
 * What can be done to a book besides reading it. A disclosure, not a menu role: its buttons follow the "more"
 * button in tab order, and Escape, a click elsewhere or tabbing away folds them back in. The panel is laid over the shelf by the
 * stylesheet, across the width of the book it belongs to.
 */
export function BookMenu({ bookId, title, disabled, triggerRef, pinned, onPin, onEdit, onShare, onReadAgain, oldReading, device, onRemove, shared = false, edition = false }: Props) {
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [above, setAbove] = useState(false);
  const [room, setRoom] = useState<number | undefined>();

  useLayoutEffect(() => {
    if (!open) return;
    function position() {
      const trigger = triggerRef.current?.getBoundingClientRect();
      // Its whole height, also while it is cut short below.
      const height = panel.current?.scrollHeight;
      if (!trigger || !height) return;
      const up = menuOpensAbove(trigger.top, trigger.bottom, height, window.innerHeight);
      setAbove(up);
      // A phone on its side has room for only some of the actions either way: the rest are scrolled to inside the panel.
      setRoom(Math.max(0, (up ? trigger.top : window.innerHeight - trigger.bottom) - 12));
    }
    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [open, triggerRef]);

  useEffect(() => {
    if (!open) return;
    function closeOnOutsideClick(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", closeOnOutsideClick);
    return () => document.removeEventListener("pointerdown", closeOnOutsideClick);
  }, [open]);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape" || !open) return;
    // The row's own Escape handling (closing a question) must not also run.
    event.stopPropagation();
    setOpen(false);
    triggerRef.current?.focus();
  }

  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    // Safari does not focus a button when it is pressed, so a null target is a press inside the panel, not Tab leaving.
    if (event.relatedTarget && !root.current?.contains(event.relatedTarget)) setOpen(false);
  }

  function choose(action: () => void) {
    setOpen(false);
    action();
  }

  return (
    <div className="shelf-menu" ref={root} onKeyDown={handleKeyDown} onBlur={handleBlur}>
      <button
        ref={triggerRef}
        type="button"
        className="icon-button"
        aria-label={`More actions for ${title}`}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        disabled={disabled}
        onClick={() => setOpen((was) => !was)}
      >
        <Ellipsis size={20} aria-hidden />
      </button>
      {open && (
        <div className="shelf-menu-panel" id={panelId} ref={panel} data-above={above || undefined} style={{ maxHeight: room }}>
          {pinned ? (
            <button type="button" aria-label={`Unpin ${title}`} onClick={() => choose(onPin)}>
              <PinOff size={18} aria-hidden /> Unpin
            </button>
          ) : (
            <button type="button" aria-label={`Pin ${title} to top`} onClick={() => choose(onPin)}>
              <Pin size={18} aria-hidden /> Pin to top
            </button>
          )}
          {onEdit && (
            <button type="button" aria-label={`Edit ${title}`} onClick={() => choose(onEdit)}>
              <Pencil size={18} aria-hidden /> Edit
            </button>
          )}
          {onShare && (
            <button type="button" aria-label={`Share ${title}`} onClick={() => choose(onShare)}>
              <Share2 size={18} aria-hidden /> Share
            </button>
          )}
          {device && (
            <DeviceActions
              {...device}
              title={title}
              id={panelId}
              onDevice={(action) => {
                choose(() => device.onDevice(action));
                triggerRef.current?.focus();
              }}
            />
          )}
          {onReadAgain && (
            <button type="button" className="shelf-menu-told" aria-label={`Fix broken text in ${title}`} aria-describedby={`${panelId}-fix`} onClick={() => choose(onReadAgain)}>
              <ScanText size={18} aria-hidden />
              <span>
                Fix broken text
                <small id={`${panelId}-fix`}>
                  {oldReading && <span>DeepRead reads PDFs better now.</span>}
                  Joins cut words, finds chapters, links note numbers. Your place and notes stay.
                </small>
              </span>
            </button>
          )}
          {edition && (
            <Link href={`/edition/${encodeURIComponent(bookId)}`} aria-label={`Edition and sources of ${title}`}>
              <Info size={18} aria-hidden /> Edition and sources
            </Link>
          )}
          {!shared && (
            <a href={`/api/books/${encodeURIComponent(bookId)}/export.epub`} download onClick={() => {
              setOpen(false);
              triggerRef.current?.focus();
            }}>
              <Download size={18} aria-hidden /> Download EPUB
            </a>
          )}
          {shared ? (
            <button type="button" aria-label={`Remove ${title} from my library`} onClick={() => choose(onRemove)}>
              <BookMinus size={18} aria-hidden /> Remove
            </button>
          ) : (
            <button type="button" className="danger" aria-label={`Remove ${title}`} onClick={() => choose(onRemove)}>
              <Trash2 size={18} aria-hidden /> Remove
            </button>
          )}
        </div>
      )}
    </div>
  );
}
