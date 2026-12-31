import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Friend, FriendMark } from "../../../shared/types.ts";
import { ApiFailure, NOT_REACHABLE } from "../../api.ts";
import { createFriendsSync, type FriendsState } from "./friendsSync.ts";

const mark: FriendMark = { chapterId: "c1", blockId: "b1", start: 0, end: 5, text: "Human" };
const mina = (over: Partial<Friend> = {}): Friend => ({
  profile: { id: "mina", name: "Mina", avatar: { preset: "cat-rose", photo: null }, admin: false, badge: null },
  showing: false, looking: true, shown: true, marks: [mark], ...over,
});
const lost = () => new ApiFailure("unreachable", NOT_REACHABLE, 0);

/** An answer the test gives when it likes. */
function later<T>() {
  let give!: (value: T) => void;
  let fail!: (error: unknown) => void;
  const answer = new Promise<T>((resolve, reject) => ((give = resolve), (fail = reject)));
  return { answer, give, fail };
}

describe("friends' highlights on the page", () => {
  let state: FriendsState;
  const load = vi.fn<() => Promise<Friend[]>>();
  const choose = vi.fn<(id: string, choice: object) => Promise<Friend>>();
  const open = () => createFriendsSync({ load, choose, inView: () => true, onChange: (next) => (state = next) });
  const marks = () => state.friends.flatMap((friend) => friend.marks);
  const settle = () => vi.advanceTimersByTimeAsync(0);

  beforeEach(() => {
    vi.useFakeTimers();
    load.mockReset().mockImplementation(async () => [mina()]);
    choose.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it("should let the marks go a minute after the last answer, and at once when DeepRead refuses them", async () => {
    const sync = open();
    await settle();
    expect(marks()).toEqual([mark]);
    // One question fails and one is never answered: the marks still go when the minute is over, and come back with an answer.
    load.mockRejectedValueOnce(lost()).mockImplementation(() => new Promise(() => {}));
    await vi.advanceTimersByTimeAsync(59_000);
    expect(marks()).toEqual([mark]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(marks()).toEqual([]);
    load.mockImplementation(async () => [mina()]);
    sync.refresh();
    await settle();
    expect(marks()).toEqual([mark]);

    // Timers stand still while a laptop sleeps: woken with no network, the page drops them before it asks.
    load.mockImplementation(() => new Promise(() => {}));
    vi.setSystemTime(Date.now() + 3_600_000);
    sync.refresh();
    expect(marks()).toEqual([]);

    load.mockRejectedValue(new ApiFailure("book_not_found", "That book is not here.", 404));
    sync.refresh();
    await settle();
    expect(state.friends).toEqual([]);
    sync.close();
  });

  it("should turn a switch only when DeepRead has answered, and never on an older answer that comes in after it", async () => {
    const sync = open();
    await settle();
    const asked = later<Friend[]>();
    load.mockReturnValueOnce(asked.answer);
    sync.refresh();
    const put = later<Friend>();
    choose.mockReturnValueOnce(put.answer);
    sync.choose("mina", { showing: true });
    expect(state).toMatchObject({ changing: true, friends: [{ showing: false }] });
    put.give(mina({ showing: true }));
    await settle();
    expect(state).toMatchObject({ changing: false, unsure: false, friends: [{ showing: true }] });
    asked.give([mina()]);
    await settle();
    expect(state.friends[0]!.showing).toBe(true);
    sync.close();
  });

  it("should not know a choice nobody answered for, until DeepRead says how it stands", async () => {
    const sync = open();
    await settle();
    choose.mockRejectedValueOnce(lost());
    load.mockRejectedValue(lost());
    sync.choose("mina", { showing: true });
    await settle();
    expect(state).toMatchObject({ unsure: true, changing: false });
    load.mockImplementation(async () => [mina({ showing: true })]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(state).toMatchObject({ unsure: false, friends: [{ showing: true }] });

    choose.mockRejectedValueOnce(new ApiFailure("highlights_private", "Only the reader can choose.", 403));
    sync.choose("mina", { showing: false });
    await settle();
    expect(state).toMatchObject({ unsure: false, error: "Only the reader can choose.", friends: [{ showing: true }] });
    sync.close();
  });

  it("should take a friend's marks off the page as the reader stops looking, and ask no more once nobody is looked at", async () => {
    const sync = open();
    await settle();
    const put = later<Friend>();
    choose.mockReturnValueOnce(put.answer);
    sync.choose("mina", { looking: false });
    expect(marks()).toEqual([]);
    put.give(mina({ looking: false, marks: [] }));
    await settle();
    load.mockClear();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(load).not.toHaveBeenCalled();
    sync.close();
  });
});
