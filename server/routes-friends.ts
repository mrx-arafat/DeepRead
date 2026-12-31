import { Hono } from "hono";
import type { Context } from "hono";
import { isHighlight } from "../shared/notes.ts";
import type { Friend, FriendMark, Note, ParsedBook } from "../shared/types.ts";
import { quoteSpans } from "../src/reader/quoteSource.ts";
import type { AppEnv } from "./app-env.ts";
import type { Accounts } from "./deps.ts";
import { apiError, bookNotFound, invalidBody, invalidId, readJsonObject } from "./http.ts";
import { isBookId } from "./library.ts";
import { publicProfile } from "./profiles.ts";
import { profileNotFound } from "./routes-session.ts";
import { FRIEND_CHOICES, parseSharedBookId, sharedBookId } from "./shares.ts";
import type { FriendChoice, Share } from "./shares.ts";

/** The most highlights of one friend a page is given. */
const MAX_HIGHLIGHTS = 2_000;

/**
 * The words the highlights among `notes` mark, in the order of the book and cut from the book itself. A note's quote is
 * whatever the browser that kept it sent, so it only says where to look: no word of it goes to anybody else, and one
 * that is not in the book where the note says it starts is left out.
 */
function marksIn(book: ParsedBook, notes: Note[]): FriendMark[] {
  const highlights = notes.filter(isHighlight).slice(0, MAX_HIGHLIGHTS);
  return book.chapters.flatMap((chapter) => {
    const here = highlights.filter((note) => note.chapterId === chapter.id);
    if (!here.length) return [];
    const blocks = chapter.blocks.filter((block) => block.hidden !== true);
    const at = new Map(blocks.map((block, index) => [block.id, { index, text: block.text }]));
    const placed = here.flatMap((note) => {
      const spans = quoteSpans(blocks, note.blockId, note.quote, note.offset);
      return spans[0]?.span.start === note.offset ? spans : [];
    });
    return placed
      .sort((a, b) => (at.get(a.blockId)?.index ?? 0) - (at.get(b.blockId)?.index ?? 0) || a.span.start - b.span.start)
      .map(({ blockId, span: { start, end } }) => ({ chapterId: chapter.id, blockId, start, end, text: at.get(blockId)?.text.slice(start, end) ?? "" }));
  });
}

/** The one or two choices a body makes, or null when it says anything else: it can name neither a reader nor a yes of somebody else. */
function readChoice(body: Record<string, unknown> | null): FriendChoice | null {
  const said = Object.entries(body ?? {});
  const known = said.every(([key, value]) => FRIEND_CHOICES.some((choice) => choice === key) && typeof value === "boolean");
  return said.length > 0 && known ? (body as FriendChoice) : null;
}

/**
 * Friends' highlights in a shared book, between its owner and each reader it is shared with. Nobody's are sent before
 * they said yes themself, for that book and that person, and only to somebody who asked to see them. The yes is part of
 * the share (shares.ts), so it ends with it.
 */
export function friendsRoutes(accounts: Accounts): Hono<AppEnv> {
  const { profiles } = accounts;
  const { shares } = profiles;
  const routes = new Hono<AppEnv>();

  /**
   * Who asks, or the refusal. The admin reading as someone can neither say yes for them nor see what a friend shows them.
   * Asked in each route and not for all of `routes`: they are mounted at /api, where that would refuse every other address.
   */
  function reader(c: Context<AppEnv>): string | Response {
    const { session } = c.var;
    // readerGuard lets nobody through without a session when profiles are on, and these routes exist only then.
    if (!session) throw new Error("friends' highlights need someone signed in");
    if (session.actor.id !== session.profile.id) {
      return apiError(c, 403, "highlights_private", "Only the reader can choose who sees their highlights, and see what a friend shows them.");
    }
    return session.profile.id;
  }

  /** The live shares of the book `id` that `me` is a side of, or the refusal when it is not a book of theirs. */
  async function sharesOf(c: Context<AppEnv>, me: string, id: string): Promise<Share[] | Response> {
    const shared = parseSharedBookId(id);
    if (shared) {
      const share = await shares.find(shared.ownerId, shared.bookId, me);
      return share ? [share] : bookNotFound(c);
    }
    if (!isBookId(id)) return invalidId(c);
    if (!(await profiles.library(me).detail(id))) return bookNotFound(c);
    return (await shares.list()).filter((share) => share.ownerId === me && share.bookId === id);
  }

  const otherOf = (share: Share, me: string): string => (share.ownerId === me ? share.recipientId : share.ownerId);
  const open = (share: Share, me: string): boolean => share.looking.includes(me) && share.showing.includes(otherOf(share, me));

  async function marksOf({ ownerId, bookId }: Share, other: string): Promise<FriendMark[]> {
    const [book, notes] = await Promise.all([
      profiles.library(ownerId).book(bookId),
      other === ownerId ? profiles.library(ownerId).notes(bookId) : profiles.shelf(other).notes(sharedBookId(ownerId, bookId)),
    ]);
    return book && notes ? marksIn(book, notes) : [];
  }

  /** The other side of each of `mine`, with their highlights where they show them and `me` wants to see them. */
  async function friendsIn(mine: Share[], me: string): Promise<Friend[]> {
    const read = await Promise.all(
      mine.map(async (share) => {
        const other = otherOf(share, me);
        const profile = await profiles.find(other);
        return profile && { share, other, profile, marks: open(share, me) ? await marksOf(share, other) : [] };
      }),
    );
    // Asked again with nothing left to wait for: a yes taken back while the highlights were read is a no by now.
    const now = await shares.list();
    return read.flatMap((found) => {
      const share = found && now.find((each) => each.ownerId === found.share.ownerId && each.bookId === found.share.bookId && each.recipientId === found.share.recipientId);
      if (!found || !share) return [];
      return [{
        profile: publicProfile(found.profile),
        showing: share.showing.includes(me),
        looking: share.looking.includes(me),
        shown: share.showing.includes(found.other),
        marks: open(share, me) ? found.marks : [],
      }];
    });
  }

  // Never kept by a browser: once a yes is taken back, nothing of it is to be found on a friend's device.
  const answer = (c: Context<AppEnv>, body: Friend | Friend[]): Response => c.json(body, 200, { "Cache-Control": "no-store" });

  routes.get("/books/:id/friends", async (c) => {
    const me = reader(c);
    if (typeof me !== "string") return me;
    const mine = await sharesOf(c, me, c.req.param("id"));
    return Array.isArray(mine) ? answer(c, await friendsIn(mine, me)) : mine;
  });

  routes.put("/books/:id/friends/:profileId", async (c) => {
    const me = reader(c);
    if (typeof me !== "string") return me;
    const mine = await sharesOf(c, me, c.req.param("id"));
    if (!Array.isArray(mine)) return mine;
    // Someone the book is not shared with is answered like someone who does not exist, so an id tells nothing about them.
    const share = mine.find((each) => otherOf(each, me) === c.req.param("profileId"));
    if (!share) return profileNotFound(c);
    const choice = readChoice(await readJsonObject(c));
    if (!choice) return invalidBody(c, "Send showing, looking or both, each true or false.");
    const chosen = await shares.choose(share, me, choice);
    const [friend] = chosen ? await friendsIn([chosen], me) : [];
    return friend ? answer(c, friend) : profileNotFound(c);
  });

  return routes;
}
