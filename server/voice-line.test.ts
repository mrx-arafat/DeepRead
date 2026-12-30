// The line to the voice box on its own: a box that holds each sentence until the test lets it go, and a plain map
// where clips are kept.
import { describe, expect, it, vi } from "vitest";
import { createVoiceLine, VoiceOverLimit } from "./voice-line.ts";
import type { Sentence } from "./voice-line.ts";
import { VoiceUnavailable, VoiceUnreachable } from "./voice.ts";
import type { Voice, VoiceClip } from "./voice.ts";

const sentence = (text: string): Sentence => ({ name: text, text, speed: 1 });
const sentences = (...texts: string[]): Sentence[] => texts.map(sentence);
/** A reader whose book is still on their shelf and who may have sentences made. */
const reader = { reads: async () => true, pay: () => true };
/** Long enough for the line to do everything it can without the box answering. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

/** `places`: how many sentences the box says it makes at once. */
function setUp(places = 1) {
  const asked: string[] = [];
  const held: Array<{ answer(clip: VoiceClip): void; fail(error: Error): void }> = [];
  let atOnce = 0;
  let mostAtOnce = 0;
  const voice: Voice = {
    clip: (text) =>
      new Promise<VoiceClip>((resolve, reject) => {
        asked.push(text);
        mostAtOnce = Math.max(mostAtOnce, ++atOnce);
        held.push({ answer: resolve, fail: reject });
      }).finally(() => atOnce--),
  };
  /** The sentence the box has had longest, once it has one. */
  const oldest = async () => {
    await vi.waitFor(() => expect(held.length).toBeGreaterThan(0));
    return { text: asked[asked.length - held.length]!, ...held.shift()! };
  };
  const kept = new Map<string, Buffer>();
  const made: string[] = [];
  const line = createVoiceLine<Sentence>({ voice, kept: async (wanted) => kept.get(wanted.name) ?? null, made: (wanted) => made.push(wanted.text) > 0 });
  return {
    line,
    asked,
    kept,
    made,
    mostAtOnce: () => mostAtOnce,
    /** Waits until the box has been asked for `count` sentences in all. */
    askedFor: (count: number) => vi.waitFor(() => expect(asked).toHaveLength(count)),
    answer: async () => {
      const { text, answer } = await oldest();
      answer({ mp3: Buffer.from(text), make: "2", places });
    },
    fail: async (error: Error) => (await oldest()).fail(error),
  };
}

describe("the line to the voice box", () => {
  it("should send one sentence at a time: the one wanted now first, then the readers' lists in turns", async () => {
    const { line, asked, askedFor, answer, mostAtOnce } = setUp();
    line.ahead("ann", sentences("ann 1", "ann 2", "ann 3"), reader);
    line.ahead("ben", sentences("ben 1", "ben 2"), reader);
    // The box has Ann's first sentence when a reader comes to one that is not made yet.
    await askedFor(1);
    const now = line.now(sentence("wanted now"));
    for (let turn = 0; turn < 6; turn++) await answer();

    expect(await now).toEqual({ mp3: Buffer.from("wanted now"), from: "made" });
    expect(asked).toEqual(["ann 1", "wanted now", "ben 1", "ann 2", "ben 2", "ann 3"]);
    expect(mostAtOnce()).toBe(1);
  });

  it("should keep a place free for the sentence wanted now when the box makes two at once", async () => {
    const { line, asked, askedFor, answer, mostAtOnce } = setUp(2);
    line.ahead("ann", sentences("ann 1", "ann 2", "ann 3"), reader);
    // A box that has not said how many it makes at once is sent one.
    await askedFor(1);
    await settled();
    expect(asked).toEqual(["ann 1"]);
    // Its answer says two: the list has one place, and the other stays free.
    await answer();
    await askedFor(2);
    await settled();
    expect(asked).toEqual(["ann 1", "ann 2"]);

    // The first sentence wanted now is sent at once. The second waits for a place, and gets it before the list does.
    const now = line.now(sentence("wanted now"));
    const also = line.now(sentence("also wanted now"));
    await settled();
    expect(asked).toEqual(["ann 1", "ann 2", "wanted now"]);
    for (let turn = 0; turn < 4; turn++) await answer();

    expect((await now).mp3.toString()).toBe("wanted now");
    expect((await also).mp3.toString()).toBe("also wanted now");
    expect(asked).toEqual(["ann 1", "ann 2", "wanted now", "also wanted now", "ann 3"]);
    expect(mostAtOnce()).toBe(2);
  });

  it("should make a sentence once however many ask, and never one that nobody wants any more", async () => {
    const { line, asked, made, askedFor, answer } = setUp();
    line.ahead("ann", sentences("at the box", "wanted twice", "left behind 1", "left behind 2"), reader);
    await askedFor(1);
    const one = line.now(sentence("wanted twice"));
    const two = line.now(sentence("wanted twice"));
    const reading = new AbortController();
    const skipped = line.now(sentence("skipped"), { signal: reading.signal });
    await settled();

    // The reader pressed Next, and their page sent the list from the new place.
    reading.abort(new Error("the reader went on"));
    await expect(skipped).rejects.toThrow("the reader went on");
    line.ahead("ann", sentences("wanted twice"), reader);
    await answer();
    await answer();
    await settled();

    expect((await one).mp3.toString()).toBe("wanted twice");
    expect((await two).mp3.toString()).toBe("wanted twice");
    expect(asked).toEqual(["at the box", "wanted twice"]);
    // What the box already had is finished and kept: closing the connection would not stop the box.
    expect(made).toEqual(["at the box", "wanted twice"]);
  });

  it("should count a new sentence against the one who has it made, and nothing for a kept one or one being made", async () => {
    const { line, asked, kept, askedFor, answer } = setUp();
    kept.set("kept", Buffer.from("a kept clip"));
    const overLimit = { pay: () => false };

    expect(await line.now(sentence("kept"), overLimit)).toEqual({ mp3: Buffer.from("a kept clip"), from: "kept" });
    await expect(line.now(sentence("new"), overLimit)).rejects.toBeInstanceOf(VoiceOverLimit);
    const paid = vi.fn(() => true);
    const first = line.now(sentence("new"), { pay: paid });
    await askedFor(1);
    const joined = line.now(sentence("new"), overLimit);
    await answer();

    expect((await first).mp3.toString()).toBe("new");
    expect((await joined).mp3.toString()).toBe("new");
    expect(paid).toHaveBeenCalledTimes(1);
    expect(asked).toEqual(["new"]);
  });

  it("should tell everyone waiting at once when the box cannot be reached, and fail one sentence alone when the box says no to it", async () => {
    const { line, asked, askedFor, answer, fail } = setUp();
    const one = line.now(sentence("one"));
    await askedFor(1);
    const two = line.now(sentence("two"));
    const three = line.now(sentence("three"));
    line.ahead("ann", sentences("ann 1", "ann 2"), reader);
    await settled();

    await fail(new VoiceUnreachable("no connection in 3 s"));
    for (const waiting of [one, two, three]) await expect(waiting).rejects.toBeInstanceOf(VoiceUnreachable);
    await settled();
    // Nobody waited three seconds each in turn, and nothing is made ahead on a box that is not there.
    expect(asked).toEqual(["one"]);

    // The next reader to ask finds out whether it is back. A box that is there and cannot make one sentence makes the next.
    const again = line.now(sentence("two"));
    const after = line.now(sentence("three"));
    await fail(new VoiceUnavailable("the voice box answered 500"));
    await expect(again).rejects.toBeInstanceOf(VoiceUnavailable);
    await answer();
    expect((await after).mp3.toString()).toBe("three");
    expect(asked).toEqual(["one", "two", "three"]);
  });
});
