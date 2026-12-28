// A reader hurrying through the book is offered the rest of the way: to the end or the start of the chapter, in one press.
import { ArrowDownToLine, ArrowUpToLine, CornerUpLeft } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { scrollBehavior } from "../../motion.ts";
import { blockElement, ensureMounted, pin } from "../mountRegistry.ts";
import { gestureTaken } from "../usePages.ts";
import { type Burst, burstAfter, fastWay, type Way } from "./fastScroll.ts";
import "./jump.css";

type Offer = Way | "back";
/** Where the reader was: a paragraph, and how far down the window it stood. */
type Spot = { chapterId: string; blockId: string; top: number };

const OFFERS = {
  end: { icon: <ArrowDownToLine size={18} aria-hidden />, text: "End of chapter", label: "Go to the end of this chapter" },
  start: { icon: <ArrowUpToLine size={18} aria-hidden />, text: "Start of chapter", label: "Go to the start of this chapter" },
  back: { icon: <CornerUpLeft size={18} aria-hidden />, text: "Back to where you were", label: "Back to where you were" },
} as const;

/** How long the way there stays once the reader has slowed down, and the way back once they have arrived. */
const OFFER_MS = 2400;
const BACK_MS = 8000;
/** After this long without the reader's hand, a scroll is the page's own: following the voice, going to a found word. */
const HAND_MS = 250;
/** A second press this soon was meant for the first offer, not for the one that took its place. */
const DOUBLE_MS = 450;
/** Rows near the end are measured only once they are on the page, which moves it: the place is put right after these. */
const SETTLE_MS = [600, 1000];
/** Where the chapter's last line lands, of the window's height: the end is in view, and so is what comes after it. */
const END_LINE = 0.6;
/** Less than this left, of the window's height, is no way to be spared. */
const NEAR = 0.75;
const SCROLL_KEYS = new Set([" ", "PageDown", "PageUp", "ArrowDown", "ArrowUp"]);
const OWNER = "chapter-jump";

/** The chapter across the middle of the window. */
function chapterHere(): HTMLElement | null {
  const middle = window.innerHeight / 2;
  const sections = document.querySelectorAll<HTMLElement>("main.page [data-chapter]");
  return [...sections].findLast((section) => section.getBoundingClientRect().top <= middle) ?? null;
}

/** Where the window has to scroll to for the start or the end of a chapter's text. */
function placeOf(section: HTMLElement, way: Way): number {
  const most = document.documentElement.scrollHeight - window.innerHeight;
  // The text alone: a recap, the Ask box and the pause come after it.
  const text = section.querySelector(".chapter-text") ?? section;
  const at =
    way === "start"
      ? section.getBoundingClientRect().top - (Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0)
      : text.getBoundingClientRect().bottom - window.innerHeight * END_LINE;
  return Math.min(Math.max(window.scrollY + at, 0), most);
}

/** How far the reader has to go for it, against the way when they are past it already. */
const leftTo = (section: HTMLElement, way: Way): number => (way === "end" ? 1 : -1) * (placeOf(section, way) - window.scrollY);

/** The first paragraph in view, to come back to. */
function spotHere(): Spot | null {
  for (const block of document.querySelectorAll<HTMLElement>("main.page [data-chapter] [data-block]")) {
    const box = block.getBoundingClientRect();
    const chapterId = block.closest<HTMLElement>("[data-chapter]")?.dataset.chapter;
    if (box.bottom > 0 && chapterId && block.dataset.block) return { chapterId, blockId: block.dataset.block, top: box.top };
  }
  return null;
}

/**
 * One button over the foot of the page, only while it is of use: it comes with a fast scroll, says where it goes, and
 * leaves when the reader reads on. It works by the reader's own hand, never by the page moving itself. After the jump
 * it is the way back, so a press that was not meant costs nothing.
 */
export function ChapterJump({ on }: { on: boolean }) {
  const button = useRef<HTMLButtonElement>(null);
  const [offer, setOffer] = useState<Offer | null>(null);
  // What the button said last, for as long as it fades.
  const [said, setSaid] = useState<Offer>("end");
  // The same as `offer`, for the listeners: they outlive a render, and a scroll brings several between two.
  const offered = useRef<Offer | null>(null);
  const spot = useRef<Spot | null>(null);
  const hiding = useRef<number>(undefined);
  const settling = useRef<number[]>([]);
  const jumpedAt = useRef(-Infinity);

  const show = useCallback((next: Offer | null, forMs = 0) => {
    window.clearTimeout(hiding.current);
    if (next !== "back") {
      spot.current = null;
      pin(OWNER, []);
    }
    offered.current = next;
    setOffer(next);
    if (!next) return;
    setSaid(next);
    const leave = () => {
      const element = button.current;
      // Not from under the pointer or the keyboard. A finger leaves :hover behind it, so only a mouse counts.
      const held = element?.matches(":focus-visible") || (window.matchMedia("(hover: hover)").matches && element?.matches(":hover"));
      if (held) hiding.current = window.setTimeout(leave, 800);
      else show(null);
    };
    hiding.current = window.setTimeout(leave, forMs);
  }, []);

  const stopSettling = useCallback(() => {
    for (const timer of settling.current) window.clearTimeout(timer);
    settling.current = [];
  }, []);

  useEffect(() => {
    if (!on) return;
    let burst: Burst = [{ at: performance.now(), y: window.scrollY }];
    let handAt = -Infinity;
    let scrolledAt = -Infinity;
    // The scroll going on now was begun by the reader's hand, also once the finger is up and the page glides on.
    let theirs = false;
    const hand = () => {
      theirs = true;
      handAt = performance.now();
      stopSettling();
    };
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !gestureTaken(event.target)) hand();
    };
    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length === 1 && !gestureTaken(event.target)) hand();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key) && !event.defaultPrevented && !gestureTaken(event.target)) hand();
    };
    const onPointerDown = (event: PointerEvent) => {
      // Nothing but the scrollbar is pressed on the root itself.
      if (event.target === document.documentElement) hand();
    };
    const onScroll = () => {
      const now = performance.now();
      if (now - Math.max(handAt, scrolledAt) > HAND_MS) theirs = false;
      scrolledAt = now;
      if (!theirs) {
        burst = [{ at: now, y: window.scrollY }];
        return;
      }
      burst = burstAfter(burst, { at: now, y: window.scrollY }, window.innerHeight);
      const way = fastWay(burst, window.innerHeight);
      const section = way || offered.current ? chapterHere() : null;
      if (!section) return;
      if (way) {
        // Already shown, it stays through the short stretch between one chapter and the next.
        if (offered.current === way || leftTo(section, way) > window.innerHeight * NEAR) show(way, OFFER_MS);
      } else if (offered.current && offered.current !== "back" && leftTo(section, offered.current) <= window.innerHeight * NEAR) show(null);
    };
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("scroll", onScroll);
      stopSettling();
      show(null);
    };
  }, [on, show, stopSettling]);

  /** Goes to where `find` says, and there again once the rows around it have their real height, unless the reader has moved on. */
  function goTo(find: () => number | null, behavior: ScrollBehavior): void {
    stopSettling();
    const to = find();
    if (to === null) return;
    window.scrollTo({ top: to, behavior });
    settling.current = SETTLE_MS.map((wait) =>
      window.setTimeout(() => {
        const now = find();
        if (now !== null && Math.abs(now - window.scrollY) > 2) window.scrollTo({ top: now, behavior: "instant" });
      }, wait),
    );
  }

  function jump(way: Way): void {
    const section = chapterHere();
    const chapterId = section?.dataset.chapter;
    if (!section || !chapterId) return show(null);
    const from = spotHere();
    const last = section.dataset.lastBlock;
    if (way === "end" && last) ensureMounted(chapterId, last);
    // Almost there at once, and the rest in sight: a long chapter would otherwise rush by, and each of its rows be drawn.
    const to = placeOf(section, way);
    const short = window.innerHeight * 0.6;
    if (Math.abs(to - window.scrollY) > short) window.scrollTo({ top: way === "end" ? to - short : to + short, behavior: "instant" });
    goTo(() => (section.isConnected ? placeOf(section, way) : null), scrollBehavior());
    if (!from) return show(null);
    show("back", BACK_MS);
    spot.current = from;
    // Its row and its chapter stay on the page for as long as there is a way back to them.
    pin(OWNER, [from]);
  }

  function goBack(): void {
    const from = spot.current;
    if (from && ensureMounted(from.chapterId, from.blockId)) {
      goTo(() => {
        const block = blockElement(from.blockId);
        return block ? window.scrollY + block.getBoundingClientRect().top - from.top : null;
      }, "instant");
    }
    show(null);
  }

  function press(): void {
    const now = performance.now();
    if (now - jumpedAt.current < DOUBLE_MS || !offer) return;
    jumpedAt.current = now;
    if (offer === "back") goBack();
    else jump(offer);
  }

  const { icon, text, label } = OFFERS[offer ?? said];
  return (
    <button
      ref={button}
      type="button"
      className="chapter-jump"
      data-shown={offer !== null || undefined}
      aria-label={label}
      // A mouse leaves the focus where it was: Space goes on scrolling the book, and does not press this again.
      onMouseDown={(event) => event.preventDefault()}
      onClick={press}
    >
      {icon}
      <span>{text}</span>
    </button>
  );
}
