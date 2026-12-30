import { CONNECTIONS_PATH, WORDS_PATH } from "./KeptHead.tsx";

export const SHARING_PATH = "/sharing";
export const READING_PATH = "/reading";
export const ADMIN_PATH = "/admin";

/** What the library's frame (the sidebar and the top bar) holds at an address. The Collections window lies over the shelf. */
export type FramePage = { page: "shelf" | "words" | "connections" | "reading" | "sharing" | "admin" } | { page: "edition"; bookId: string };

const PAGES = new Map<string, FramePage>([
  [WORDS_PATH, { page: "words" }],
  [CONNECTIONS_PATH, { page: "connections" }],
  [READING_PATH, { page: "reading" }],
  [SHARING_PATH, { page: "sharing" }],
  [ADMIN_PATH, { page: "admin" }],
]);
const SHELF: FramePage = { page: "shelf" };

export function framePage(path: string): FramePage {
  const bookId = /^\/edition\/([^/]+)\/?$/i.exec(path)?.[1];
  return bookId ? { page: "edition", bookId } : (PAGES.get(path.toLowerCase().replace(/(.)\/$/, "$1")) ?? SHELF);
}
