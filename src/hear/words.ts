// Where spoken words go: into the box after what was typed, never over it, and never past what the box holds.

/** How many characters of speech still fit in a box that holds `typed` and takes `max`. */
export function roomAfter(typed: string, max: number): number {
  return Math.max(0, max - typed.length - (typed === "" || /\s$/.test(typed) ? 0 : 1));
}

/** What the box holds once `said` is put in. Words that do not fit are left out whole: none is cut in half. */
export function withSaid(typed: string, said: string, max: number): string {
  const words = said.trim().replace(/\s+/g, " ");
  const room = roomAfter(typed, max);
  if (!words || room === 0) return typed;
  const gap = typed === "" || /\s$/.test(typed) ? "" : " ";
  if (words.length <= room) return typed + gap + words;
  // The character after the room is looked at too: a space there means the last word ends just in time.
  const end = words.slice(0, room + 1).lastIndexOf(" ");
  return typed + gap + (end > 0 ? words.slice(0, end) : words.slice(0, room));
}

/** Seconds as a clock shows them: 0:07, 1:30. */
export const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
