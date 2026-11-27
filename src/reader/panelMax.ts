// How tall an open card (a question's answer, a chapter's preview or recap) may be: what the window leaves below its top,
// above the footer (styles.css: max-height: min(28rem, var(--panel-max))). Every open card follows the scroll, and a
// book can have dozens of them, so they share one listener and one pass per frame: every read comes before any write
// (a write between two reads makes the second lay the whole page out again), the footer is looked up once, and a card
// is written only when its value changes. Above 28rem the card's own cap rules and the value no longer matters, so it
// is clamped there: only the few cards near the bottom of the window change as the page moves.

/** The tallest cap any card has (the answer cards' 28rem; the chapter companions' is 26rem), in rem. */
const CAP_REM = 28;
/** Keeps a card from collapsing to nothing at the foot of the window. */
const MIN_PX = 48;
/** The gap left above the footer, in px. */
const MARGIN_PX = 12;

const panels = new Set<HTMLElement>();
const followers = new Set<HTMLElement>();
const written = new WeakMap<HTMLElement, number>();
let frame: number | undefined;
let listening = { resize: false, scroll: false };

/** Measures every tracked card and writes the `--panel-max` of those whose value changed. */
export function updatePanels(): void {
  if (frame !== undefined) {
    cancelAnimationFrame(frame);
    frame = undefined;
  }
  if (panels.size === 0) return;
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const cap = Math.ceil(CAP_REM * rem);
  const footerTop = document.querySelector(".reading-footer")?.getBoundingClientRect().top ?? window.innerHeight;
  const bottom = Math.min(window.innerHeight, footerTop) - MARGIN_PX;
  const changed: Array<[HTMLElement, number]> = [];
  for (const panel of panels) {
    const value = Math.min(cap, Math.max(MIN_PX, bottom - panel.getBoundingClientRect().top));
    if (written.get(panel) !== value) changed.push([panel, value]);
  }
  for (const [panel, value] of changed) {
    written.set(panel, value);
    panel.style.setProperty("--panel-max", `${value}px`);
  }
}

/** One measuring pass at the next frame, however many events ask for it. */
function schedule(): void {
  frame ??= requestAnimationFrame(updatePanels);
}

function listen(): void {
  if (panels.size > 0 && !listening.resize) {
    window.addEventListener("resize", schedule);
    listening.resize = true;
  }
  if (followers.size > 0 && !listening.scroll) {
    window.addEventListener("scroll", schedule, { passive: true });
    listening.scroll = true;
  }
}

function unlisten(): void {
  if (followers.size === 0 && listening.scroll) {
    window.removeEventListener("scroll", schedule);
    listening.scroll = false;
  }
  if (panels.size === 0) {
    if (listening.resize) window.removeEventListener("resize", schedule);
    listening.resize = false;
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  }
}

/**
 * Keeps `panel`'s `--panel-max` right until `stop` is called: measured at the next frame (in time for the first paint of
 * the commit that mounted it, together with the other cards of that commit), when the window resizes and, with
 * `followScroll`, as the page scrolls. The light tier does not follow the scroll: its cards change with the window alone.
 */
export function trackPanel(panel: HTMLElement, followScroll: boolean): () => void {
  panels.add(panel);
  if (followScroll) followers.add(panel);
  listen();
  schedule();
  return () => {
    panels.delete(panel);
    followers.delete(panel);
    written.delete(panel);
    unlisten();
  };
}
