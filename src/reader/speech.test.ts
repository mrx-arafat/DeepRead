import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A stand-in for the browser's speech engine: it says what it is told and reports a replaced utterance as interrupted. */
class FakeUtterance {
  voice: unknown = null;
  lang = "";
  rate = 1;
  onstart: (() => void) | null = null;
  onboundary: ((event: { name: string; charIndex: number; charLength?: number }) => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}

function installEngine() {
  const queue: FakeUtterance[] = [];
  const engine = {
    queue,
    /** The device paused the engine itself. As the standard has it, cancel() leaves it so and nothing is heard. */
    paused: false,
    resume: () => void (engine.paused = false),
    getVoices: () => [],
    addEventListener: () => {},
    speak: (utterance: FakeUtterance) => void queue.push(utterance),
    // Like Chrome: the utterance being spoken is reported as interrupted, the rest are dropped.
    cancel: () => {
      const current = queue.shift();
      queue.length = 0;
      if (current) queueMicrotask(() => current.onerror?.({ error: "interrupted" }));
    },
  };
  vi.stubGlobal("window", { speechSynthesis: engine });
  vi.stubGlobal("speechSynthesis", engine);
  vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
  return engine;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("speak", () => {
  let engine: ReturnType<typeof installEngine>;

  beforeEach(() => {
    vi.resetModules();
    engine = installEngine();
  });

  afterEach(() => {
    vi.doUnmock("./naturalPlayer.ts");
    vi.unstubAllGlobals();
  });

  it("should tell the interrupted reader to wait, and say when the voice is free, when a word is spoken over a sentence", async () => {
    const { speak, whenVoiceFree } = await import("./speech.ts");
    const events: string[] = [];
    speak("A whole sentence.", {
      onEnd: () => events.push("ended"),
      onInterrupted: () => events.push("interrupted"),
      onError: () => events.push("error"),
    });

    speak("difficult");
    await settle();
    whenVoiceFree(() => events.push("free"));
    expect(events).toEqual(["interrupted"]);

    engine.queue[0]?.onend?.();
    expect(events).toEqual(["interrupted", "free"]);
  });

  it("should end normally and free the voice when nothing interrupts it", async () => {
    const { speak, whenVoiceFree } = await import("./speech.ts");
    const events: string[] = [];
    speak("A whole sentence.", { onEnd: () => events.push("ended") });

    engine.queue[0]?.onend?.();
    whenVoiceFree(() => events.push("free"));
    expect(events).toEqual(["ended", "free"]);
  });

  it("should stay quiet when the reader stops it themselves", async () => {
    const { speak } = await import("./speech.ts");
    const events: string[] = [];
    const stop = speak("A whole sentence.", {
      onEnd: () => events.push("ended"),
      onInterrupted: () => events.push("interrupted"),
      onError: () => events.push("error"),
    });

    stop();
    await settle();
    expect(events).toEqual([]);
  });

  it("should report an engine failure when nobody interrupted it", async () => {
    const { speak } = await import("./speech.ts");
    const events: string[] = [];
    speak("A whole sentence.", { onError: (message) => events.push(message) });

    engine.queue[0]?.onerror?.({ error: "synthesis-failed" });
    expect(events).toEqual(["Reading aloud stopped unexpectedly. Press Play to try again."]);
  });

  it("should say so when the device's voice never starts, and free the voice", async () => {
    vi.useFakeTimers();
    try {
      const { speak, whenVoiceFree } = await import("./speech.ts");
      const events: string[] = [];
      speak("A whole sentence.", { onError: (message) => events.push(message) });
      await vi.advanceTimersByTimeAsync(8_000);
      expect(events).toEqual(["This device's voice did not start. Press Play to try again."]);
      // Whoever waits for the voice is not left waiting for one that says nothing.
      whenVoiceFree(() => events.push("free"));
      expect(events.at(-1)).toBe("free");
    } finally {
      vi.useRealTimers();
    }
  });

  it("should say so when the device's voice stops in the middle, and leave a slow one alone", async () => {
    vi.useFakeTimers();
    try {
      const { speak } = await import("./speech.ts");
      const stopped = "The voice stopped. Press Play to go on.";
      const events: string[] = [];
      const options = { onError: (message: string) => events.push(message), onWord: () => {} };
      const word = (charIndex: number) => engine.queue.at(-1)?.onboundary?.({ name: "word", charIndex, charLength: 4 });
      // Real voices took 12.3 s over this number, and 24.9 s over four such in a row without a word of where they were.
      speak("777,777,777,777,777", options);
      engine.queue[0]?.onstart?.();
      await vi.advanceTimersByTimeAsync(13_000);
      speak("1,234,567,890 9,876,543,210 1,357,924,680 2,468,013,579", options);
      engine.queue[0]?.onstart?.();
      await vi.advanceTimersByTimeAsync(26_000);
      expect(events).toEqual([]);

      const text = "He owed much money to them.";
      speak(text, options);
      engine.queue[0]?.onstart?.();
      word(0);
      word(3);
      await vi.advanceTimersByTimeAsync(7_000);
      expect(events).toEqual([stopped]);

      // A voice that tells no words, or only the first, has the time of the whole sentence.
      speak(text, options);
      engine.queue[0]?.onstart?.();
      word(0);
      await vi.advanceTimersByTimeAsync(13_000);
      expect(events).toEqual([stopped]);
      await vi.advanceTimersByTimeAsync(7_000);
      expect(events).toEqual([stopped, stopped]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("should not call the device's voice stopped because the page was asleep", async () => {
    vi.useFakeTimers();
    try {
      const { speak } = await import("./speech.ts");
      const events: string[] = [];
      speak("A whole sentence.", { onError: (message) => events.push(message), onEnd: () => events.push("ended") });
      engine.queue[0]?.onstart?.();
      // The phone slept for ten minutes: the page's clock goes off at once, before the engine's news arrives.
      vi.setSystemTime(Date.now() + 600_000);
      await vi.advanceTimersByTimeAsync(11_000);
      expect(events).toEqual([]);
      engine.queue[0]?.onend?.();
      expect(events).toEqual(["ended"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("should be heard again after the device paused its speech engine", async () => {
    const { speak } = await import("./speech.ts");
    engine.paused = true;
    speak("A whole sentence.");
    expect(engine.paused).toBe(false);
  });

  it("should read on with the device's voice until the natural one has answered again, unless the reader pressed Play", async () => {
    let answers = false;
    const played: string[] = [];
    vi.doMock("./natural.ts", () => ({
      naturalReady: () => true,
      naturalAnswers: () => answers,
      naturalAway: () => "The natural voice cannot be reached.",
      enableNatural: () => Promise.resolve(),
    }));
    vi.doMock("./naturalPlayer.ts", () => ({
      quiet: () => {},
      setSpeed: () => {},
      read: (line: { text: string }) => (played.push(line.text), () => {}),
    }));
    const { speak, setNaturalVoiceWanted } = await import("./speech.ts");
    setNaturalVoiceWanted(true);

    speak("Goes on by itself.", { silence: 450 });
    expect(played).toEqual([]);
    await vi.waitFor(() => expect(engine.queue.map((utterance) => utterance.text)).toEqual(["Goes on by itself."]));
    speak("The reader pressed Play.");
    expect(played).toEqual(["The reader pressed Play."]);
    answers = true;
    speak("It is back.", { silence: 450 });
    expect(played.at(-1)).toBe("It is back.");
  });

  it("should read a sentence with the natural voice once it is chosen and ready, and still say a single word with the device's", async () => {
    const played: string[] = [];
    let finish = () => {};
    vi.doMock("./natural.ts", () => ({ naturalReady: () => true }));
    vi.doMock("./naturalPlayer.ts", () => ({
      quiet: () => {},
      setSpeed: () => {},
      read: (line: { text: string }, _clip: unknown, handlers: { onEnd: () => void }) => {
        played.push(line.text);
        finish = handlers.onEnd;
        return () => {};
      },
    }));
    const { speak, setNaturalVoiceWanted } = await import("./speech.ts");
    setNaturalVoiceWanted(true);
    const events: string[] = [];

    speak("A whole sentence.", { onEnd: () => events.push("ended"), onInterrupted: () => events.push("interrupted") });
    await settle();
    expect(played).toEqual(["A whole sentence."]);
    expect(engine.queue).toHaveLength(0);
    finish();
    expect(events).toEqual(["ended"]);

    // A word from its card is said at once by the device voice, over the sentence, which is told to wait.
    speak("Another sentence.", { onEnd: () => events.push("second ended"), onInterrupted: () => events.push("interrupted") });
    await settle();
    speak("difficult", { engine: "device" });
    expect(engine.queue.map((utterance) => utterance.text)).toEqual(["difficult"]);
    expect(events).toEqual(["ended", "interrupted"]);
  });

  it("should start the natural voice when a sentence is read before it has loaded, and not for a single word", async () => {
    const enableNatural = vi.fn(() => Promise.resolve());
    vi.doMock("./natural.ts", () => ({ naturalReady: () => false, naturalAway: () => null, enableNatural }));
    const { speak, setNaturalVoiceWanted } = await import("./speech.ts");
    setNaturalVoiceWanted(true);

    speak("difficult", { engine: "device" });
    expect(enableNatural).not.toHaveBeenCalled();
    speak("A whole sentence.");
    expect(enableNatural).toHaveBeenCalledOnce();
    // The device voice reads until the natural one is ready.
    expect(engine.queue.map((utterance) => utterance.text)).toEqual(["A whole sentence."]);
  });

  it("should make the coming sentences the moment the natural voice is ready, so it takes over without a silence", async () => {
    let ready = false;
    let finishLoading = () => {};
    const made: string[] = [];
    let madeAt = 0;
    const after = (text: string) => ({ text, silence: 450 });
    vi.doMock("./natural.ts", () => ({
      naturalReady: () => ready,
      naturalAway: () => null,
      enableNatural: () => new Promise<void>((resolve) => void (finishLoading = resolve)),
      prepare: (texts: string[]) => {
        made.push(...texts);
        madeAt = readingSpeed();
      },
    }));
    const { prepareSpeech, setNaturalVoiceWanted, speak } = await import("./speech.ts");
    const { readingSpeed } = await import("./naturalPlayer.ts");
    setNaturalVoiceWanted(true);

    // The device voice reads two sentences while the natural one loads; each names the sentences after it.
    speak("The first sentence.", { rate: 1.5 });
    prepareSpeech([after("The second sentence."), after("The third sentence.")]);
    prepareSpeech([after("The third sentence."), after("The fourth sentence.")]);
    // A word said from its card has a speed of its own, which is not the reader's.
    speak("difficult", { engine: "device" });
    expect(made).toEqual([]);
    ready = true;
    finishLoading();
    await settle();
    // Only those still to come: the second is already being read.
    expect(made).toEqual(["The third sentence.", "The fourth sentence."]);
    expect(madeAt).toBe(1.5);
  });

  it("should ask for the sentence again at a new speed only from the device voice, from the word it is on", async () => {
    const { changeRate, speak } = await import("./speech.ts");
    const words: number[] = [];
    expect(changeRate(1.2)).toBe(true);
    speak("A whole sentence.", { rate: 1.2, from: 2, onWord: (start) => words.push(start) });
    engine.queue[0]?.onboundary?.({ name: "word", charIndex: 6, charLength: 9 });
    expect(engine.queue[0]).toMatchObject({ text: "whole sentence.", rate: 1.2 });
    expect(words).toEqual([8]);
    expect(changeRate(1.5)).toBe(false);
  });

  it("should read the sentence with the device voice when the natural voice cannot make it, without stopping", async () => {
    vi.stubGlobal("AudioContext", class { currentTime = 0; state = "running"; });
    vi.doMock("./natural.ts", () => ({
      naturalReady: () => true,
      naturalAway: () => "The natural voice cannot be reached.",
      enableNatural: () => Promise.resolve(),
      synthesize: () => Promise.reject(new Error("503")),
    }));
    const { speak, setNaturalVoiceWanted } = await import("./speech.ts");
    setNaturalVoiceWanted(true);
    const events: string[] = [];

    speak("A whole sentence.", {
      onEnd: () => events.push("ended"),
      onError: (message) => events.push(message),
      onInstead: (why) => events.push(why),
    });
    await settle();
    expect(engine.queue.map((utterance) => utterance.text)).toEqual(["A whole sentence."]);
    engine.queue[0]?.onend?.();
    expect(events).toEqual(["The natural voice cannot be reached.", "ended"]);
  });
});
