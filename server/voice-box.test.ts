// The voice box's HTTP side, with the voice and the MP3 encoder replaced by fakes (no model, no ffmpeg).
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VOICE_MAKE } from "../shared/speech-audio.ts";
import type { Speak } from "../shared/speech-audio.ts";
import { voiceBoxHandler } from "./voice-box.ts";

const TOKEN = "t".repeat(40);
const RATE = 1000;

describe("the voice box", () => {
  let close = () => {};
  afterEach(() => close());

  /** A voice box on a free port; each piece of text becomes `pieceLength` samples of sound with silence round them. */
  async function start(speak: Speak, maxQueue = 4) {
    const encoded: Float32Array[] = [];
    /** What became of each MP3 that was started, in the order they were. */
    const mp3s: ("started" | "made" | "dropped")[] = [];
    /** How many connections the box has seen close: answered, or left by the asker. */
    let closed = 0;
    /** How many requests the box has read to their end. */
    let arrived = 0;
    const handler = voiceBoxHandler({
        token: TOKEN,
        speak,
        startMp3: () => {
          const at = mp3s.push("started") - 1;
          return {
            of: async (audio) => ((mp3s[at] = "made"), encoded.push(audio), Buffer.from(`MP3 of ${audio.length} samples`)),
            drop: () => void (mp3s[at] = "dropped"),
          };
        },
        maxQueue,
        atOnce: 2,
    });
    const server = createServer((request, response) => {
      request.once("end", () => arrived++);
      response.once("close", () => closed++);
      return handler(request, response);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    close = () => server.close();
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const clip = (body: unknown, token = TOKEN, signal?: AbortSignal) =>
      fetch(`${url}/clip`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body), signal });
    return { url, clip, arrived: () => arrived, closed: () => closed, encoded, mp3s };
  }

  /** Sound for each piece: 100 ms of silence, then a sample per character, then 100 ms of silence. */
  const fakeVoice: Speak = async (text) => {
    const silence = new Float32Array(100);
    return { audio: Float32Array.from([...silence, ...Array.from(text, () => 0.5), ...silence]), sampleRate: RATE };
  };

  it("should read a sentence as one MP3, a long one in pieces, and say how it makes a clip sound", async () => {
    const asked: string[] = [];
    const box = await start(async (text, speed) => (asked.push(`${speed}:${text}`), fakeVoice(text, speed)));
    const long = `${"A clause that runs on, ".repeat(10)}and ends here. ${"Another clause follows it, ".repeat(10)}and stops.`;

    const response = await box.clip({ text: long, speed: 1.25 });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("x-voice-make")).toBe(VOICE_MAKE);
    // How many it makes at once, so DeepRead sends it no more.
    expect(response.headers.get("x-voice-places")).toBe("2");
    expect(asked.length).toBeGreaterThan(1);
    expect(asked.every((one) => one.startsWith("1.25:"))).toBe(true);
    expect(asked.map((one) => one.slice(5)).join(" ")).toBe(long);
    // One clip holds the sound of every piece (how they are trimmed and joined: speech-audio.test.ts).
    expect(box.encoded).toHaveLength(1);
    expect(box.encoded[0]?.length).toBeGreaterThan(asked.reduce((sum, one) => sum + one.length - 5, 0));
    expect(await response.text()).toBe(`MP3 of ${box.encoded[0]?.length} samples`);
  });

  it("should answer only DeepRead, with its token, and only a sentence it can read", async () => {
    const box = await start(fakeVoice);
    expect((await box.clip({ text: "Hello.", speed: 1 }, "w".repeat(40))).status).toBe(401);
    expect((await fetch(`${box.url}/clip`, { method: "POST", body: "{}" })).status).toBe(401);
    expect((await box.clip({ text: "", speed: 1 })).status).toBe(400);
    expect((await box.clip({ text: "x".repeat(1201), speed: 1 })).status).toBe(400);
    expect((await box.clip({ text: "Hello.", speed: 9 })).status).toBe(400);
    expect((await fetch(`${box.url}/health`)).status).toBe(200);
    expect(box.encoded).toEqual([]);
  });

  it("should say it is busy rather than keep a sentence waiting behind a full queue", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => void (release = resolve));
    const box = await start(async (text, speed) => (await held, fakeVoice(text, speed)), 1);

    const first = box.clip({ text: "First.", speed: 1 });
    // The first is being read; nothing more may wait.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const refused = await box.clip({ text: "Second.", speed: 1 });
    expect(refused.status).toBe(503);
    expect(refused.headers.get("x-voice-places")).toBe("2");
    release();
    expect((await first).status).toBe(200);
    expect((await box.clip({ text: "Third.", speed: 1 })).status).toBe(200);
  });

  it("should make two sentences at the same time, and the next one when one of them is done", async () => {
    const asked: string[] = [];
    const release = new Map<string, () => void>();
    const box = await start(async (text, speed) => {
      asked.push(text);
      await new Promise<void>((resolve) => release.set(text, resolve));
      return fakeVoice(text, speed);
    });

    const first = box.clip({ text: "First.", speed: 1 });
    await vi.waitFor(() => expect(asked).toEqual(["First."]));
    const second = box.clip({ text: "Second.", speed: 1 });
    await vi.waitFor(() => expect(asked).toEqual(["First.", "Second."]));
    const third = box.clip({ text: "Third.", speed: 1 });
    // The third has arrived and waits: both places are taken.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(asked).toEqual(["First.", "Second."]);

    release.get("Second.")?.();
    expect((await second).status).toBe(200);
    await vi.waitFor(() => expect(asked).toEqual(["First.", "Second.", "Third."]));
    release.get("First.")?.();
    release.get("Third.")?.();
    expect((await first).status).toBe(200);
    expect((await third).status).toBe(200);
  });

  it("should not make a sentence whose asker has gone before it began, and finish one that had begun", async () => {
    const asked: string[] = [];
    const release = new Map<string, () => void>();
    const box = await start(async (text, speed) => {
      asked.push(text);
      await new Promise<void>((resolve) => release.set(text, resolve));
      return fakeVoice(text, speed);
    });
    const begun = new AbortController();
    const waiting = new AbortController();

    const first = box.clip({ text: "First.", speed: 1 }, TOKEN, begun.signal);
    await vi.waitFor(() => expect(asked).toEqual(["First."]));
    const second = box.clip({ text: "Second.", speed: 1 });
    await vi.waitFor(() => expect(asked).toEqual(["First.", "Second."]));
    const third = box.clip({ text: "Third.", speed: 1 }, TOKEN, waiting.signal);
    const fourth = box.clip({ text: "Fourth.", speed: 1 });
    // Both have arrived and wait: the two places are taken.
    await vi.waitFor(() => expect(box.arrived()).toBe(4));
    expect(asked).toEqual(["First.", "Second."]);

    // DeepRead closes the connection of the first, which is being made, and of the third, which waits.
    begun.abort();
    waiting.abort();
    await expect(first).rejects.toThrow();
    await expect(third).rejects.toThrow();
    await vi.waitFor(() => expect(box.closed()).toBe(2));

    // The first is finished all the same, and its place goes to the fourth: the third is not in the line any more.
    release.get("First.")?.();
    await vi.waitFor(() => expect(asked).toEqual(["First.", "Second.", "Fourth."]));
    release.get("Second.")?.();
    release.get("Fourth.")?.();
    expect((await second).status).toBe(200);
    expect((await fourth).status).toBe(200);
    expect(asked).toEqual(["First.", "Second.", "Fourth."]);
    expect(box.mp3s).toEqual(["made", "made", "made"]);
  });

  it("should have the MP3 started by the time the voice reads, and let it go when the voice fails", async () => {
    let fail = false;
    const startedWhenRead: number[] = [];
    const box = await start(async (text, speed) => {
      startedWhenRead.push(box.mp3s.length);
      if (fail) throw new Error("the voice broke");
      return fakeVoice(text, speed);
    });

    expect((await box.clip({ text: "Hello.", speed: 1 })).status).toBe(200);
    expect(startedWhenRead).toEqual([1]);
    expect(box.mp3s).toEqual(["made"]);

    fail = true;
    expect((await box.clip({ text: "Hello again.", speed: 1 })).status).toBe(500);
    expect(box.mp3s).toEqual(["made", "dropped"]);
    // The box goes on reading after it.
    fail = false;
    expect((await box.clip({ text: "And again.", speed: 1 })).status).toBe(200);
    expect(box.mp3s).toEqual(["made", "dropped", "made"]);
  });
});
