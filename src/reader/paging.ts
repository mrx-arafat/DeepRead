// Pages: the book's one scroll, moved a screen at a time so that every page starts on a whole line and no line is
// ever shown cut. The page is the part of the window between the top margin and the strip over its bottom edge.

export type Box = { top: number; bottom: number };

/** Chapters whose laid-out bounds intersect a page's measurement band. */
export function chaptersIn<T extends { getBoundingClientRect(): Box }>(chapters: T[], from: number, to: number): T[] {
  return chapters.filter((chapter) => {
    const box = chapter.getBoundingClientRect();
    return box.bottom >= from && box.top <= to;
  });
}

/** The pieces of text that share a line (a word in another font, a highlighted span) as one line, top to bottom. */
export function mergeLines(pieces: Box[]): Box[] {
  const lines: Box[] = [];
  for (const piece of [...pieces].sort((a, b) => a.top - b.top)) {
    const last = lines.at(-1);
    const overlap = last ? Math.min(last.bottom, piece.bottom) - Math.max(last.top, piece.top) : 0;
    if (last && overlap > 0.5 * Math.min(last.bottom - last.top, piece.bottom - piece.top)) {
      last.top = Math.min(last.top, piece.top);
      last.bottom = Math.max(last.bottom, piece.bottom);
    } else {
      lines.push({ ...piece });
    }
  }
  return lines;
}

/**
 * Where the page that starts at `top` ends: at the first line that does not fit whole above `bottom`, which the
 * strip then hides. At `bottom` when every line fits, or when that line starts at the top (taller than a page).
 * Sooner where a chapter starts (`breaks`), so each chapter opens on a page of its own, as in a printed book.
 */
export function pageEnd(lines: Box[], top: number, bottom: number, breaks: number[] = []): number {
  const cut = lines.find((line) => line.bottom > bottom + 0.5);
  const end = cut && cut.top > top + 0.5 ? Math.min(cut.top, bottom) : bottom;
  return Math.min(end, ...breaks.filter((at) => at > top + 0.5));
}

/** How far to move a page whose top edge cuts a line, so that line starts the page (negative: back up). */
export function snapShift(lines: Box[], top: number): number {
  const cut = lines.find((line) => line.top < top - 0.5 && line.bottom > top + 0.5);
  return cut ? cut.top - top : 0;
}

/**
 * Where the page before the one starting at `current` starts, all in document coordinates: on the first whole line
 * that leaves room to reach `current`, so that page ends where this one begins. A chapter start (`breaks`) within
 * that reach starts it instead, at the chapter's top edge: no page runs across one, and a chapter's first page
 * looks the same turned to from either side.
 */
export function previousPageTop(lines: Box[], current: number, top: number, bottom: number, breaks: number[] = []): number {
  const earliest = current - (bottom - top);
  const chapters = breaks.filter((at) => at >= earliest - 0.5 && at < current - 0.5);
  if (chapters.length > 0) return Math.max(0, ...chapters);
  if (earliest <= 0) return 0;
  return lines.find((line) => line.top >= earliest - 0.5 && line.top < current)?.top ?? earliest;
}

/**
 * A page the reader turned back to, `full` being where its last whole line ends and `cameFrom` where the page they left
 * starts. Turning on again starts there (`next`), so on and back show the same pages, and the page is shown down to there
 * (`shown`). But where a card or a picture did not fit above it, most of the page would be blank: then it runs on to its
 * full length, and those lines come again on the next page.
 */
export function pageBack({ top, bottom }: Box, full: number, cameFrom: number): { shown: number; next: number } {
  const next = Math.min(full, cameFrom);
  return { shown: bottom - next > (bottom - top) / 4 ? full : next, next };
}

/** Whole pages after this one, up to `contentBottom`, for a page that ends at `end`. */
export function pagesLeft(contentBottom: number, end: number, top: number, bottom: number): number {
  return contentBottom <= end + 0.5 ? 0 : Math.ceil((contentBottom - end) / (bottom - top));
}

/**
 * Whether the reader can turn on from a page that ends at `end`: something of the book, which ends at `bookBottom`, is
 * hidden below it, and the window, at `scroll`, can still move. The last turn may be shorter than a page.
 */
export function hasNextPage(bookBottom: number, end: number, scroll: number, max: number): boolean {
  return bookBottom > end + 0.5 && scroll < max - 1;
}

/**
 * Whether the top bar is away after a press in the top margin. A finger brings it and sends it away again. A mouse has
 * brought it just by coming there, so its press, which was meant for the bar, always leaves it shown.
 */
export function barAwayAfterPress(away: boolean, mouse: boolean): boolean {
  return !mouse && !away;
}

// What follows reads the page as it is laid out.

/** The reader is in a book, turning pages. */
export function inPages(): boolean {
  return document.documentElement.dataset.layout === "pages" && document.querySelector(".reader") !== null;
}

const FOOT = ".listen-bar, .reading-footer, .find-bar";

/**
 * Where the free part of the window ends: at the footer, the player or the search, whichever is highest. With `strip`,
 * also at the strip over a page's cut line, for what stands beside the text; the cut itself is worked out without it.
 */
export function footTop(strip = false): number {
  const tops = [...document.querySelectorAll(strip ? `${FOOT}, .page-mask-bottom` : FOOT)].map((box) => box.getBoundingClientRect().top);
  return Math.min(window.innerHeight, ...tops);
}

/** Where nothing covers the page any more: at its foot, or above a phone's tools while they are there. Not for cutting a book into pages, which must not change as the tools come and go. */
export function clearBottom(): number {
  return Math.min(footTop(), document.querySelector(".reader-dock")?.getBoundingClientRect().top ?? Infinity);
}

/** Where the page is in the window: under the top margin, down to what stands at its foot. */
export function pageFrame(): Box {
  // The stylesheet puts the page's top margin in scroll-padding-top, so a jump to a chapter lands on it too.
  const top = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
  // A little paper between the last line and the footer, as on a printed page.
  return { top, bottom: footTop() - 10 };
}

/** How tall a piece one page can show whole. */
export function pageRoom(): number {
  const { top, bottom } = pageFrame();
  return bottom - top;
}

/**
 * One point of a chapter's summary (recap/Recap.tsx) as a piece no page cuts, or null when it is taller than `room` and
 * runs on like the text. The first point of a part takes the part's name with it, and the first of all the top of the
 * box, so neither is left alone at the foot of a page. `line`: only so much of it is kept with that name, for a
 * paragraph, which runs on over the pages.
 */
export function pointPiece(point: Element, room: number, line = Infinity): Box | null {
  const { top, bottom: end } = point.getBoundingClientRect();
  const bottom = Math.min(end, top + line);
  const leads = [point.closest(".aid"), point.closest(".recap-part")].filter((lead) => lead?.querySelector("[data-recap-line]") === point);
  const from = [...leads.map((lead) => lead!.getBoundingClientRect().top), top].find((start) => bottom - start <= room);
  return from === undefined ? null : { top: from, bottom };
}

/**
 * The lines of the book's column that reach into `from` to `to` (window coordinates): every line of text, in
 * paragraphs, headings and the boxes between them, but not the notes beside the column on a wide screen.
 */
export function linesIn(from: number, to: number): Box[] {
  const page = document.querySelector("main.page");
  if (!page) return [];
  // Chapters are the units the flow loads and the page boundaries respect. Starting a walker at each overlapping
  // chapter prevents a turn from traversing all the chapters already loaded above and below the page.
  const chapters = chaptersIn([...page.querySelectorAll<HTMLElement>("[data-chapter]")], from, to);
  const first = chapters[0];
  const column = first?.getBoundingClientRect();
  if (!column) return [];
  const pieces: Box[] = [];
  const range = document.createRange();
  const pagesMode = inPages();
  for (const chapter of chapters) {
    const walker = document.createTreeWalker(chapter, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node instanceof Element) {
          // The book's own words under a translation read alone are laid out but not seen (tongue/covered.ts), and a card at
          // the edge of the screen stands over the page (useDock.ts).
          if (node.matches(".original[inert], .see-original, [data-dock]")) return NodeFilter.FILTER_REJECT;
          // A figure has no text node, but occupies a whole piece of the page like an open note.
          if (node.matches("[data-book-figure]")) {
            const box = node.getBoundingClientRect();
            if (box.bottom >= from && box.top <= to) pieces.push({ top: box.top, bottom: box.bottom });
            return NodeFilter.FILTER_REJECT;
          }
          // On a phone an answer or a preview runs on over the pages like the text (data-inline); its buttons stay whole.
          if (pagesMode && node.matches(":is(.run-card, .pause) :is(button, textarea), .aid:not([data-closed], [data-inline]), .note:not([data-folded], [data-inline]), :is(.aid, .note)[data-inline] :is(button, .handoff)")) {
            const box = node.getBoundingClientRect();
            const visible = box.bottom >= from && box.top <= to && box.right > column.left && box.left < column.right;
            if (visible) pieces.push({ top: box.top, bottom: box.bottom });
            return NodeFilter.FILTER_REJECT;
          }
          if (pagesMode && node.matches("[data-recap-line]")) {
            const prose = node.matches(".recap-words");
            const point = pointPiece(node, pageRoom(), prose ? parseFloat(getComputedStyle(node).lineHeight) : undefined);
            if (point && point.bottom >= from && point.top <= to) pieces.push(point);
            if (point && !prose) return NodeFilter.FILTER_REJECT;
          }
          const box = node.getBoundingClientRect();
          // The card after a run of speed reading and the pause after a chapter are whole too, if a page has room for it. A longer one runs on over the
          // pages like the text, or no turn would get past it; its buttons stay whole.
          if (pagesMode && node.matches(".run-card, .pause") && box.bottom >= from && box.top <= to && box.bottom - box.top <= pageRoom()) {
            pieces.push({ top: box.top, bottom: box.bottom });
            return NodeFilter.FILTER_REJECT;
          }
          // An element with no box of its own (display: contents) may still hold laid-out text.
          if (box.width === 0 && box.height === 0) return NodeFilter.FILTER_SKIP;
          const outside = box.bottom < from || box.top > to || box.right <= column.left || box.left >= column.right;
          return outside ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
        }
        return node.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        // A few px is text hidden for screen readers only, not a line anyone sees.
        if (rect.height >= 4 && rect.bottom >= from && rect.top <= to) pieces.push({ top: rect.top, bottom: rect.bottom });
      }
    }
  }
  return mergeLines(pieces);
}

/** Where each chapter after the first on the page starts, in px from the window top. */
export function chapterStarts(): number[] {
  return [...document.querySelectorAll("[data-chapter]")].slice(1).map((chapter) => chapter.getBoundingClientRect().top);
}

// Where the page on screen ends, as the strip over its bottom edge shows it; kept by usePages.
let shownEnd: number | null = null;

export function setShownEnd(end: number | null): void {
  shownEnd = end;
}

/**
 * Turns to the page that shows `box` (window coordinates), with its first line at the top, unless it is already
 * all on the page. Returns whether it turned. For whatever follows the reader's place by itself: the voice reading
 * aloud, the word cursor. With `onward` it never turns back, for a page that follows the voice without being asked.
 */
export function showOnPage(box: Box, onward = false): boolean {
  const frame = pageFrame();
  if (onward && box.top < frame.top - 0.5) return false;
  if (box.top >= frame.top - 0.5 && box.bottom <= (shownEnd ?? frame.bottom) + 0.5) return false;
  window.scrollTo({ top: window.scrollY + box.top - frame.top, behavior: "instant" });
  return true;
}
