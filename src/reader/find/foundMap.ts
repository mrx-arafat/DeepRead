// The book as one line, from its first page (0) to its last (1), and where on it a passage lies. Every chapter takes the
// share of the line its text takes of the book, front and back matter too: a search finds words there as well.
import { MARK_PARTS } from "../../../shared/search.ts";
import type { ChapterSummary } from "../../../shared/types.ts";

/** One chapter's stretch of the line. */
export type Stretch = { id: string; title: string; start: number; end: number };

export function stretchesOf(chapters: readonly Pick<ChapterSummary, "id" | "title" | "wordCount">[]): Stretch[] {
  const lengths = chapters.map(({ wordCount }) => Math.max(1, wordCount));
  const whole = lengths.reduce((sum, length) => sum + length, 0);
  let above = 0;
  return chapters.map(({ id, title }, index) => {
    const start = above / whole;
    above += lengths[index]!;
    return { id, title, start, end: above / whole };
  });
}

/** Where on the line a place is that lies `within` (0 to 1) its chapter. */
export function spotOf(stretches: readonly Stretch[], chapterId: string, within: number): number {
  const stretch = stretches.find(({ id }) => id === chapterId);
  return stretch ? stretch.start + (stretch.end - stretch.start) * within : 0;
}

/** Which of the spots, in order along the line, is closest to `at`; -1 when there are none. */
export function nearestTo(spots: readonly number[], at: number): number {
  return spots.reduce((best, spot, index) => (best < 0 || Math.abs(spot - at) < Math.abs(spots[best]! - at) ? index : best), -1);
}

/** The first spot reached from `at` going forward (1) or back (-1), round the end of the book when none is left. */
export function firstFrom(spots: readonly number[], at: number, way: 1 | -1): number {
  if (way === 1) {
    const ahead = spots.findIndex((spot) => spot >= at);
    return ahead < 0 && spots.length > 0 ? 0 : ahead;
  }
  const ahead = spots.findIndex((spot) => spot >= at);
  return ahead < 0 ? spots.length - 1 : ahead === 0 ? spots.length - 1 : ahead - 1;
}

/** The parts of a book that hold a match, as spots on its line: the middle of each. */
export const partSpots = (marks: readonly number[]): number[] => [...marks].sort((a, b) => a - b).map((part) => (part + 0.5) / MARK_PARTS);

/** How finely marks are drawn: two closer than this are one line on any screen. */
export const LINE_UNITS = 2_000;

/** One path with a mark at every spot, so a thousand places are one thing to draw. */
export function marksPath(spots: readonly number[]): string {
  return [...new Set(spots.map((spot) => Math.round(spot * LINE_UNITS)))].map((x) => `M${x} 0V1`).join("");
}
