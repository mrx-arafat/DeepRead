import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiFailure } from "../api.ts";
import { LastTime } from "./LastTime.tsx";
import { askLastTime, type LastTime as Last, type LeftBook } from "./lastTime.ts";

vi.mock("../prefs.ts", () => ({ usePrefs: () => ({}), useReadingLayout: () => "scroll" }));

const DAY = 86_400_000;
const left = (days: number): LeftBook => ({
  id: "book", title: "Book",
  progress: { chapterId: "c1", chapterTitle: "One", blockId: "b9", offset: 12, updatedAt: new Date(Date.now() - days * DAY).toISOString(), percent: 10 },
});
const RECAP = { text: "Mara sold her house. [[1]]", sources: [{ chapterId: "c1", blockId: "b2", offset: 5, quote: "sold her house", before: "Mara ", after: " for", part: 1 }] };
const NOTHING = { text: "", sources: [] };

async function ask(days: number, { view = null as "both" | "only" | null, again = false } = {}): Promise<Last[]> {
  const said: Last[] = [];
  const prefs = { lang: "bn", translation: view !== null, translationView: view ?? "both" } as const;
  await askLastTime(left(days), { reader: "me", prefs, again }, (next) => said.push(next), new AbortController().signal);
  return said;
}
afterEach(() => vi.restoreAllMocks());

describe("askLastTime", () => {
  it("says a recap is being written only when one is: after two days away, with none kept and enough read", async () => {
    const reminder = vi.spyOn(api, "reminder").mockResolvedValueOnce({ ...NOTHING, writable: true }).mockResolvedValueOnce(RECAP);
    expect(await ask(2)).toEqual([{ status: "writing" }, { status: "done", ...RECAP, fresh: true }]);
    const place = { bookId: "book", chapterId: "c1", lang: "bn", own: false, at: { blockId: "b9", start: 12 } };
    expect(reminder.mock.calls.map(([sent]) => sent)).toEqual([{ ...place, keptOnly: true }, place]);
    reminder.mockResolvedValue(RECAP);
    expect(await ask(9)).toEqual([{ status: "done", ...RECAP }]);
    reminder.mockResolvedValue(NOTHING);
    expect(await ask(9)).toEqual([{ status: "none" }]);
    reminder.mockResolvedValue({ ...NOTHING, writable: true });
    expect(await ask(1)).toEqual([{ status: "none" }]);
    reminder.mockClear();
    await ask(1, { again: true });
    expect(reminder.mock.calls.map(([sent]) => sent)).toEqual([{ ...place, refresh: true }]);
  });

  it("is in the reader's language when the page is, under the English too, unless the admin does not translate for them", async () => {
    const reminder = vi.spyOn(api, "reminder").mockResolvedValue(RECAP);
    const translates = vi.spyOn(api, "translationSettings").mockResolvedValue({ enabled: true } as Awaited<ReturnType<typeof api.translationSettings>>);
    await ask(5, { view: "both" });
    expect(reminder.mock.lastCall?.[0].own).toBe(true);
    translates.mockResolvedValue({ enabled: false } as Awaited<ReturnType<typeof api.translationSettings>>);
    await ask(5, { view: "both" });
    expect(reminder.mock.lastCall?.[0].own).toBe(false);
  });

  it("says why none could be written, and offers to try again only when that can help", async () => {
    const reminder = vi.spyOn(api, "reminder");
    const failing = (code: string, message: string) => reminder.mockResolvedValueOnce({ ...NOTHING, writable: true }).mockRejectedValueOnce(new ApiFailure(code, message, 500));
    failing("ai_limit", "You have used today's 100 requests.");
    expect((await ask(5)).at(-1)).toEqual({ status: "failed", message: "No AI requests left for today", again: false });
    failing("ai_timeout", "Too slow.");
    expect((await ask(5)).at(-1)).toMatchObject({ status: "failed", again: true });
  });
});

describe("LastTime", () => {
  const html = (last: Last) => renderToStaticMarkup(<LastTime last={last} onAgain={() => {}} onOpen={() => {}} />);

  it("gives each sentence a mark for its line and says who wrote it, and is not there without a recap", () => {
    const done = html({ status: "done", ...RECAP });
    expect(done).toContain("Last time you read");
    expect(done).toContain('aria-label="The line in the book: sold her house"');
    expect(done).toContain("Written by your AI helper");
    expect(done).not.toContain("[[");
    expect(html({ status: "none" })).toBe("");
    // Written while the book's words are being read: it opens when the reader presses, and moves nothing before.
    const fresh = html({ status: "done", ...RECAP, fresh: true });
    expect(fresh).toContain("Read it");
    expect(fresh).not.toContain("Mara");
  });
});
