import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react", () => ({ useSyncExternalStore: (_subscribe: unknown, get: () => unknown) => get() }));

/** The DeepRead server's answers: whether it reads the voice, and each clip it was asked for. */
const server = vi.hoisted(() => ({
  reads: false,
  /** Answers that the voice cannot be reached (503), as when the voice box is down. */
  failing: false,
  /** Answers that the sentence is not the book's (422): the voice itself is there. */
  refusing: false,
  /** Takes the question and never answers, as when the connection is gone. */
  silent: false,
  /** Answers nothing at all any more, not even whether it reads the voice. */
  gone: false,
  /** How long a sentence takes to come, in ms. */
  takes: 5,
  asked: [] as Array<{ bookId: string; text: string; speed: number }>,
  /** How many sentences were being made at once, at most. */
  most: 0,
  making: 0,
  /** Whether it knows the address for the coming sentences, how often it was asked there, and what it was told. */
  knowsAhead: true,
  aheadAsks: 0,
  told: [] as Array<{ bookId: string; texts: string[]; speed: number }>,
}));
const refusal = (message: string, status: number, code: string) => Object.assign(new Error(message), { status, code });
vi.mock("../api.ts", () => ({
  api: {
    voice: async () => {
      if (server.gone) throw refusal("DeepRead is not answering.", 0, "unreachable");
      return { server: server.reads };
    },
    voiceClip: async (bookId: string, text: string, speed: number, signal: AbortSignal) => {
      server.asked.push({ bookId, text, speed });
      server.most = Math.max(server.most, ++server.making);
      try {
        if (server.silent) await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
        await new Promise((resolve, reject) => {
          setTimeout(resolve, server.takes);
          signal.addEventListener("abort", () => reject(signal.reason));
        });
      } finally {
        server.making--;
      }
      if (server.failing) throw refusal("The natural voice cannot be reached just now.", 503, "voice_unavailable");
      if (server.refusing) throw refusal("Only the book's own text is read aloud.", 422, "not_in_book");
      return new ArrayBuffer(8);
    },
    voiceAhead: async (bookId: string, texts: string[], speed: number) => {
      server.aheadAsks++;
      if (!server.knowsAhead) throw refusal("Not found.", 404, "not_found");
      server.told.push({ bookId, texts, speed });
      return { queued: texts.length };
    },
  },
}));

/** Decodes any MP3 into half a second of sound at the rate it was asked for. */
class FakeOfflineAudioContext {
  readonly sampleRate: number;
  constructor(_channels: number, _length: number, sampleRate: number) {
    this.sampleRate = sampleRate;
  }
  async decodeAudioData() {
    const samples = new Float32Array(this.sampleRate / 2);
    return { sampleRate: this.sampleRate, length: samples.length, getChannelData: () => samples };
  }
}

/** Speakers that run at another rate than the voice, as most do. */
class FakeAudioContext {
  readonly sampleRate = 48000;
  readonly state = "running";
}

/** A stand-in for the voice's worker: it keeps what it is asked and answers when the test says so. */
class FakeWorker {
  static made: FakeWorker[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  terminated = false;
  readonly asked: Array<{ type: string; id?: number }> = [];
  constructor() {
    FakeWorker.made.push(this);
  }
  postMessage(message: { type: string; id?: number }) {
    this.asked.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  answer(data: unknown) {
    this.onmessage?.({ data });
  }
}

const KEY = "deepread.naturalVoice";
let stored: Map<string, string>;
/** The locks other pages of DeepRead hold now: a page loading the voice holds one under the voice's name. */
let heldElsewhere: string[];

/** A page: the same storage as the visit before, and nothing else kept. */
async function openPage() {
  vi.resetModules();
  return import("./natural.ts");
}

beforeEach(() => {
  server.reads = false;
  server.failing = false;
  server.refusing = false;
  server.silent = false;
  server.gone = false;
  server.takes = 5;
  server.asked = [];
  server.most = 0;
  server.making = 0;
  server.knowsAhead = true;
  server.aheadAsks = 0;
  server.told = [];
  vi.stubGlobal("OfflineAudioContext", FakeOfflineAudioContext);
  vi.stubGlobal("AudioContext", FakeAudioContext);
  FakeWorker.made = [];
  stored = new Map();
  vi.stubGlobal("Worker", FakeWorker);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
  heldElsewhere = [];
  vi.stubGlobal("navigator", {
    locks: {
      query: async () => ({ held: heldElsewhere.map((name) => ({ name })) }),
      request: (_name: string, _options: unknown, hold: () => Promise<void>) => hold(),
    },
  });
  vi.stubGlobal("document", { visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the natural voice", () => {
  it("should stay off a device that was too slow for it, on this visit and the next", async () => {
    const first = await openPage();
    const loading = first.enableNatural();
    await vi.waitFor(() => expect(FakeWorker.made[0]?.asked).toEqual([{ type: "load" }]));
    FakeWorker.made[0]?.answer({ type: "slow" });
    await loading;
    // The voice's memory goes with its worker.
    expect(FakeWorker.made[0]?.terminated).toBe(true);
    await first.enableNatural();

    const next = await openPage();
    await next.enableNatural();
    expect(FakeWorker.made).toHaveLength(1);
    expect(next.useNaturalState().status).toBe("slow");
    expect(next.naturalReady()).toBe(false);
  });

  it("should not load again after loading it stopped the page", async () => {
    stored.set(KEY, "loading");
    const page = await openPage();
    await page.enableNatural();
    expect(FakeWorker.made).toHaveLength(0);
    expect(page.useNaturalState().status).toBe("crashed");
    expect(stored.get(KEY)).toBe("crashed");
  });

  it("should not take the voice loading in another tab for a page that stopped", async () => {
    stored.set(KEY, "loading");
    heldElsewhere = [KEY];
    const page = await openPage();
    void page.enableNatural();
    await vi.waitFor(() => expect(FakeWorker.made).toHaveLength(1));
    expect(page.useNaturalState().status).toBe("downloading");
  });

  it("should not load again by itself after a load failed, so a sentence read aloud does not restart it", async () => {
    const page = await openPage();
    const loading = page.enableNatural();
    await vi.waitFor(() => expect(FakeWorker.made).toHaveLength(1));
    FakeWorker.made[0]?.answer({ type: "failed", message: "Failed to fetch" });
    await loading;
    await page.enableNatural();
    expect(FakeWorker.made).toHaveLength(1);
    expect(page.useNaturalState()).toMatchObject({ status: "failed", message: "The natural voice could not be loaded. Choose This device, then Natural, to try again." });
    // Nothing is remembered: the next visit tries again.
    expect(stored.has(KEY)).toBe(false);
  });

  it("should free the voice and try afresh when the reader goes back to the device voice and chooses it again", async () => {
    const page = await openPage();
    const loading = page.enableNatural();
    await vi.waitFor(() => expect(FakeWorker.made).toHaveLength(1));
    FakeWorker.made[0]?.answer({ type: "slow" });
    await loading;

    page.disableNatural();
    expect(page.useNaturalState().status).toBe("off");
    void page.enableNatural();
    await vi.waitFor(() => expect(FakeWorker.made).toHaveLength(2));
    FakeWorker.made[1]?.answer({ type: "ready" });
    expect(page.naturalReady()).toBe(true);

    page.disableNatural();
    expect(FakeWorker.made[1]?.terminated).toBe(true);
    expect(page.naturalReady()).toBe(false);
  });

  it("should make a sentence's audio in the worker", async () => {
    const page = await openPage();
    void page.enableNatural();
    await vi.waitFor(() => expect(FakeWorker.made).toHaveLength(1));
    const worker = FakeWorker.made[0];
    worker?.answer({ type: "ready" });

    (await import("./naturalPlayer.ts")).setSpeed(1.25);
    const clip = page.synthesize("Call me Ishmael.");
    const request = worker?.asked.at(-1);
    expect(request).toEqual({ type: "clip", id: request?.id, text: "Call me Ishmael.", speed: 1.25 });
    worker?.answer({ type: "clip", id: request?.id, audio: new Float32Array(12000), sampleRate: 24000 });
    // Changed to the rate of the speakers before it is played: a browser that does it while playing dulls the voice.
    expect(await clip).toMatchObject({ sampleRate: 48000, speed: 1.25 });
  });

  it("should be ready at once, loading nothing on this device, when the DeepRead server reads the voice", async () => {
    server.reads = true;
    const page = await openPage();
    await page.enableNatural();
    expect(page.naturalReady()).toBe(true);
    expect(page.useNaturalState()).toMatchObject({ status: "ready", server: true });
    expect(FakeWorker.made).toHaveLength(0);
    expect(stored.has(KEY)).toBe(false);
  });

  it("should get a sentence of the book from the server, as sound to play", async () => {
    server.reads = true;
    const page = await openPage();
    page.setNaturalBook("heart-of-darkness-fb9585e9");
    await page.enableNatural();

    const { setSpeed } = await import("./naturalPlayer.ts");
    setSpeed(1.5);
    const clip = await page.synthesize("The Nellie swung to her anchor.");
    expect(server.asked).toEqual([{ bookId: "heart-of-darkness-fb9585e9", text: "The Nellie swung to her anchor.", speed: 1.5 }]);
    expect(clip).toMatchObject({ sampleRate: 48000, speed: 1.5 });
    // The same clip does for another speed: it is played at that one, not made again.
    setSpeed(1.2);
    expect(await page.synthesize("The Nellie swung to her anchor.")).toBe(clip);
    expect(server.asked).toHaveLength(1);
  });

  it("should make the coming sentences one at a time in their order, after the sentence wanted now", async () => {
    server.reads = true;
    const page = await openPage();
    page.setNaturalBook("heart-of-darkness-fb9585e9");
    await page.enableNatural();

    const now = page.synthesize("The Nellie swung to her anchor.");
    page.prepare(["The flood had made.", "The wind was nearly calm.", "The only thing for it was to come to and wait."]);
    await now;
    await vi.waitFor(() => expect(server.asked).toHaveLength(4));
    expect(server.asked.map((ask) => ask.text)).toEqual([
      "The Nellie swung to her anchor.",
      "The flood had made.",
      "The wind was nearly calm.",
      "The only thing for it was to come to and wait.",
    ]);
    // One at a time: a sentence the reader wants now, after Next say, waits behind one sentence at most.
    expect(server.most).toBe(1);
    // Made already, so reading them asks for nothing more.
    await page.synthesize("The flood had made.");
    expect(server.asked).toHaveLength(4);
  });

  it("should ask the server again a few seconds after it said the voice cannot be reached, not a minute later", async () => {
    server.reads = true;
    const page = await openPage();
    page.setNaturalBook("heart-of-darkness-fb9585e9");
    await page.enableNatural();

    vi.useFakeTimers();
    try {
      server.failing = true;
      const failed = expect(page.synthesize("The sea-reach of the Thames.")).rejects.toThrow();
      page.prepare(["A haze rested on the low shores."]);
      await vi.advanceTimersByTimeAsync(10);
      await failed;
      expect(page.naturalReady()).toBe(false);
      expect(page.naturalAway()).toBe("The natural voice cannot be reached.");

      server.failing = false;
      await vi.advanceTimersByTimeAsync(3_900);
      expect(page.naturalReady()).toBe(false);
      expect(server.asked).toHaveLength(1);
      // Asked again by itself, for the sentence that comes next: whoever reads meanwhile does not have to ask.
      await vi.advanceTimersByTimeAsync(200);
      expect(server.asked.map((ask) => ask.text)).toEqual(["The sea-reach of the Thames.", "A haze rested on the low shores."]);
      expect(page.naturalReady()).toBe(true);
      expect(page.naturalAnswers()).toBe(true);
      expect(page.naturalAway()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("should wait for a late sentence while the server is there, and give it up once the server answers nothing at all", async () => {
    server.reads = true;
    const page = await openPage();
    page.setNaturalBook("heart-of-darkness-fb9585e9");
    await page.enableNatural();

    server.silent = true;
    vi.useFakeTimers();
    try {
      let gaveUp = false;
      page.synthesize("The sea-reach of the Thames.").catch(() => void (gaveUp = true));
      // A minute, six times what a sentence used to be given: the server says it is there, so the sentence is late, not lost.
      await vi.advanceTimersByTimeAsync(60_000);
      expect(gaveUp).toBe(false);
      expect(page.naturalReady()).toBe(true);
      expect(page.naturalAway()).toBeNull();

      server.gone = true;
      await vi.advanceTimersByTimeAsync(11_000);
      expect(gaveUp).toBe(true);
      expect(page.naturalReady()).toBe(false);
      expect(page.naturalAway()).toBe("The natural voice cannot be reached.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("should not take a sentence the server will not read for a voice that is away", async () => {
    server.reads = true;
    const page = await openPage();
    page.setNaturalBook("heart-of-darkness-fb9585e9");
    await page.enableNatural();

    server.refusing = true;
    await expect(page.synthesize("A sentence that is not the book's.")).rejects.toThrow();
    expect(page.naturalReady()).toBe(true);
    expect(page.naturalAnswers()).toBe(true);
    expect(page.naturalAway()).toBeNull();
  });

  it("should have the first sentences made before Listen is pressed, for a reader who has listened here before", async () => {
    server.reads = true;
    const page = await openPage();
    page.setNaturalBook("heart-of-darkness-fb9585e9");
    await page.enableNatural();
    const place = ["The sea-reach of the Thames.", "A haze rested on the low shores.", "The air was dark above Gravesend."];

    // Someone who never listens: opening a book asks nothing of the voice.
    page.warm(place);
    expect(server.asked).toEqual([]);
    expect(server.told).toEqual([]);

    await page.synthesize("The flood had made.");
    page.warm(place);
    // The three sentences are named to the server, and the first is fetched.
    expect(server.told.at(-1)?.texts).toEqual(place);
    expect(server.asked.map((ask) => ask.text)).toEqual(["The flood had made.", place[0]]);
    page.warm(place);
    expect(server.asked).toHaveLength(2);

    // Listen: the sentence is in hand, and not asked for a second time.
    await vi.waitFor(() => expect(server.making).toBe(0));
    await expect(page.synthesize(place[0]!)).resolves.toBeTruthy();
    expect(server.asked).toHaveLength(2);
  });

  it("should let go of a sentence the reader has gone on from, so the one wanted now does not wait behind it", async () => {
    server.reads = true;
    const page = await openPage();
    page.setNaturalBook("heart-of-darkness-fb9585e9");
    await page.enableNatural();

    server.silent = true;
    const skipped = page.synthesize("The sea-reach of the Thames.");
    server.silent = false;
    const wanted = page.synthesize("A haze rested on the low shores.");
    await expect(skipped).rejects.toThrow();
    await expect(wanted).resolves.toBeTruthy();
    // Let go by the reader, not lost by the voice: nothing is said of a voice that is away.
    expect(page.naturalReady()).toBe(true);
    expect(page.naturalAway()).toBeNull();
  });

  it("should keep fetching a sentence that reading has caught up with, when the ones after it are named", async () => {
    server.reads = true;
    const page = await openPage();
    page.setNaturalBook("heart-of-darkness-fb9585e9");
    await page.enableNatural();

    // Fetched ahead, and not here yet when the voice reaches it.
    server.silent = true;
    void page.prepare(["The sea-reach of the Thames.", "A haze rested on the low shores."], 2);
    await vi.waitFor(() => expect(server.asked).toHaveLength(1));
    const now = page.synthesize("The sea-reach of the Thames.");
    let lost = false;
    now.catch(() => (lost = true));
    void page.prepare(["A haze rested on the low shores."], 1);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(lost).toBe(false);
    expect(page.naturalAway()).toBeNull();
  });

  it("should name the coming sentences to the server once for a stretch of reading, fetch only the next few, and take them back when reading stops", async () => {
    server.reads = true;
    const page = await openPage();
    page.setNaturalBook("heart-of-darkness-fb9585e9");
    await page.enableNatural();
    const book = Array.from({ length: 46 }, (_, at) => `Sentence number ${at + 1} of the book.`);
    const tooLong = "x".repeat(1201);

    page.prepare([...book.slice(0, 39), tooLong], 3);
    await vi.waitFor(() => expect(server.asked).toHaveLength(3));
    // One the server would refuse for its length is left out, so the list is not refused with it.
    expect(server.told).toEqual([{ bookId: "heart-of-darkness-fb9585e9", texts: book.slice(0, 39), speed: 1 }]);
    expect(server.asked.map((ask) => ask.text)).toEqual(book.slice(0, 3));

    // Reading moves on by a sentence: the server has the list, and is not sent it again at every sentence.
    page.prepare(book.slice(1, 41), 3);
    await vi.waitFor(() => expect(server.asked).toHaveLength(4));
    expect(server.told).toHaveLength(1);
    // Until it has fewer than twenty of them left to make.
    page.prepare(book.slice(21, 46), 3);
    expect(server.told.at(-1)?.texts).toEqual(book.slice(21, 46));
    // The reader goes elsewhere in the book: the new place at once.
    page.prepare(["Somewhere else in the book."], 1);
    expect(server.told.at(-1)?.texts).toEqual(["Somewhere else in the book."]);
    page.prepare([]);
    expect(server.told.at(-1)?.texts).toEqual([]);
    expect(server.told).toHaveLength(4);
  });

  it("should read as before with a server that does not know the address for the coming sentences", async () => {
    server.reads = true;
    server.knowsAhead = false;
    const page = await openPage();
    page.setNaturalBook("heart-of-darkness-fb9585e9");
    await page.enableNatural();

    page.prepare(["The flood had made.", "The wind was nearly calm."]);
    await vi.waitFor(() => expect(server.asked).toHaveLength(2));
    page.prepare(["Being bound down the river.", "The only thing for it was to come to."]);
    await vi.waitFor(() => expect(server.asked).toHaveLength(4));
    // Asked once: a server from before the address is not asked at every sentence.
    expect(server.aheadAsks).toBe(1);
  });

  it("should tell what a sentence costs the voice from those that came, and how long to wait so that reading does not stop again", async () => {
    const { costOf, holdFor } = await openPage();
    // The live voice box on 30 Dec 2026: seconds of speech, and the seconds each took to come.
    const cost = costOf([
      { seconds: 2.6, took: 4.5 },
      { seconds: 5.6, took: 6.6 },
      { seconds: 9.5, took: 7.9 },
      { seconds: 13.2, took: 12.8 },
      { seconds: 17.4, took: 12.3 },
    ]);
    expect(cost?.start).toBeCloseTo(3.2, 1);
    expect(cost?.perSecond).toBeCloseTo(0.58, 2);
    // One sentence tells no line. The voice box's start is worth about four seconds of speech (measured at 2.9 s and
    // 0.55, and at 1.0 s and 0.35), so a short first sentence that came slowly does not make every sentence look slow.
    const first = costOf([{ seconds: 4.74, took: 6 }]);
    expect(first?.start).toBeCloseTo(2.75, 2);
    expect(first?.perSecond).toBeCloseTo(0.69, 2);
    // Each sentence is here before the one before it has been heard: reading starts at once.
    expect(holdFor([{ seconds: 10, readyIn: 0 }, { seconds: 10, readyIn: 9 }, { seconds: 10, readyIn: 18 }])).toBe(0);
    // The third takes 27 s to come and is wanted after 14 s of reading: 13 s later, reading does not stop for it.
    expect(holdFor([{ seconds: 6.3, readyIn: 0 }, { seconds: 7.7, readyIn: 7 }, { seconds: 30.5, readyIn: 27 }])).toBeCloseTo(13);
  });

  it("should hold a sentence back for sentences that come slower than they are heard, but for four seconds at most", async () => {
    server.reads = true;
    const page = await openPage();
    page.setNaturalBook("heart-of-darkness-fb9585e9");
    await page.enableNatural();
    const coming = Array.from({ length: 10 }, (_, at) => `Sentence number ${at + 1} of the book.`);

    vi.useFakeTimers();
    try {
      // Every clip is half a second of sound here, and takes three seconds to come.
      server.takes = 3_000;
      const first = page.synthesize("The sea-reach of the Thames.");
      page.prepare(coming, 3);
      await vi.advanceTimersByTimeAsync(3_000);
      await first;
      expect(page.steadyIn("The sea-reach of the Thames.")).toBeCloseTo(4, 1);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(page.steadyIn("The sea-reach of the Thames.")).toBeCloseTo(2, 1);
      await vi.advanceTimersByTimeAsync(7_000);
      expect(page.steadyIn("The sea-reach of the Thames.")).toBe(0);

      // The silences between the sentences are time the voice has too: with long ones nothing is held back for it.
      const next = page.synthesize("A haze rested on the low shores.");
      page.prepare(coming, 3, coming.map(() => 3));
      await vi.advanceTimersByTimeAsync(3_000);
      await next;
      expect(page.steadyIn("A haze rested on the low shores.")).toBe(0);
      page.prepare(coming, 3);
      expect(page.steadyIn("A haze rested on the low shores.")).toBeCloseTo(4, 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("should load the voice on this device, as before, when the server does not read it", async () => {
    const page = await openPage();
    const loading = page.enableNatural();
    await vi.waitFor(() => expect(FakeWorker.made).toHaveLength(1));
    expect(page.useNaturalState()).toMatchObject({ status: "downloading", server: false });
    FakeWorker.made[0]?.answer({ type: "ready" });
    await loading;
    expect(server.asked).toEqual([]);
  });
});
