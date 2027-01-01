// The hearing box's HTTP side and its threads, with the speech engine replaced by fakes (no model, no WebAssembly).
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEngines, EngineFailed, hearBoxHandler, modelsOf } from "./hear-box.ts";
import type { HearPhrase } from "./hear-box.ts";

const TOKEN = "t".repeat(40);
/** A second of sound. */
const sound = (bytes = 32_000): Uint8Array<ArrayBuffer> => new Uint8Array(bytes);

describe("the hearing box", () => {
  let close = () => {};
  afterEach(() => close());

  /** A hearing box on a free port that hears two phrases at once and lets two more wait. */
  async function start(hear: HearPhrase) {
    /** How many connections the box has seen close: answered, or left by the asker. */
    let closed = 0;
    /** How many requests the box has read to their end. */
    let arrived = 0;
    const handler = hearBoxHandler({ token: TOKEN, languages: ["en", "bn"], hear, atOnce: 2, maxWaiting: 2 });
    const server = createServer((request, response) => {
      request.once("end", () => arrived++);
      response.once("close", () => closed++);
      return handler(request, response);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    close = () => (server.closeAllConnections(), server.close());
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const say = (lang: string, body: Uint8Array<ArrayBuffer> = sound(), options: { token?: string; signal?: AbortSignal } = {}) =>
      fetch(`${url}/hear?lang=${lang}`, { method: "POST", headers: { authorization: `Bearer ${options.token ?? TOKEN}` }, body, signal: options.signal });
    return { url, say, arrived: () => arrived, closed: () => closed };
  }

  /** An engine that holds each phrase until the test lets it go; a phrase is known by how many samples it has. */
  function heldEngine() {
    const begun: number[] = [];
    const release = new Map<number, () => void>();
    const hear: HearPhrase = async (lang, samples) => {
      begun.push(samples.length);
      await new Promise<void>((resolve) => release.set(samples.length, resolve));
      return `${lang} ${samples.length}`;
    };
    return { hear, begun, letGo: (samples: number) => release.get(samples)?.() };
  }
  /** A phrase of `samples` samples. */
  const of = (samples: number): Uint8Array<ArrayBuffer> => sound(samples * 2);

  it("should understand the languages whose model file it has", () => {
    expect(modelsOf((file) => file === "bn" || file === "hi-mr-ur")).toEqual({ bn: "bn", hi: "hi-mr-ur", ur: "hi-mr-ur" });
    expect(modelsOf(() => false)).toEqual({});
  });

  it("should answer only DeepRead, with its token, and only a phrase it can hear", async () => {
    const heard: Array<{ lang: string; samples: number[] }> = [];
    const box = await start(async (lang, samples) => (heard.push({ lang, samples: [...samples] }), "Why does he go to the woods?"));

    expect((await box.say("en", sound(), { token: "w".repeat(40) })).status).toBe(401);
    expect((await fetch(`${box.url}/hear`)).status).toBe(401);
    expect(await (await fetch(`${box.url}/hear`, { headers: { authorization: `Bearer ${TOKEN}` } })).json()).toEqual({ languages: ["en", "bn"] });
    expect((await fetch(`${box.url}/health`)).status).toBe(200);
    expect((await box.say("fr")).status).toBe(400);
    expect((await box.say("en", new Uint8Array(0))).status).toBe(400);
    // Half a sample.
    expect((await box.say("en", sound(2001))).status).toBe(400);
    // A sample more than 15 s.
    expect((await box.say("en", sound(480_002))).status).toBe(413);
    expect(heard).toEqual([]);

    // Samples come low byte first: 1, then 256, then -2.
    const answer = await box.say("bn", Uint8Array.from([1, 0, 0, 1, 254, 255]));
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ text: "Why does he go to the woods?" });
    expect(heard).toEqual([{ lang: "bn", samples: [1, 256, -2] }]);
    expect((await box.say("en", sound(480_000))).status).toBe(200);
  });

  it("should hear two phrases at once, keep a short line, and say it is busy past that", async () => {
    const engine = heldEngine();
    const box = await start(engine.hear);

    const answers = [1, 2, 3, 4].map((samples) => box.say("en", of(samples)));
    await vi.waitFor(() => expect(box.arrived()).toBe(4));
    // Two are heard and two wait: there is no room for a fifth, which is told at once.
    expect([...engine.begun].sort()).toEqual([1, 2]);
    expect((await box.say("en", of(5))).status).toBe(503);

    engine.letGo(2);
    await vi.waitFor(() => expect(engine.begun).toHaveLength(3));
    for (const samples of [1, 3, 4]) {
      await vi.waitFor(() => expect(engine.begun).toContain(samples));
      engine.letGo(samples);
    }
    expect(await Promise.all(answers.map(async (answer) => ((await (await answer).json()) as { text: string }).text))).toEqual(["en 1", "en 2", "en 3", "en 4"]);
    // The line is empty again.
    engine.letGo(0);
    const after = box.say("bn", of(6));
    await vi.waitFor(() => expect(engine.begun).toContain(6));
    engine.letGo(6);
    expect((await after).status).toBe(200);
  });

  it("should not begin a phrase whose asker has gone before its turn, and finish one that had begun", async () => {
    const engine = heldEngine();
    const box = await start(engine.hear);
    const begun = new AbortController();
    const waiting = new AbortController();

    const first = box.say("en", of(1), { signal: begun.signal });
    await vi.waitFor(() => expect(engine.begun).toEqual([1]));
    const second = box.say("en", of(2));
    await vi.waitFor(() => expect(engine.begun).toEqual([1, 2]));
    const third = box.say("en", of(3), { signal: waiting.signal });
    await vi.waitFor(() => expect(box.arrived()).toBe(3));
    const fourth = box.say("en", of(4));
    await vi.waitFor(() => expect(box.arrived()).toBe(4));

    // DeepRead closes the connection of the first, which is being heard, and of the third, which waits.
    begun.abort();
    waiting.abort();
    await expect(first).rejects.toThrow();
    await expect(third).rejects.toThrow();
    await vi.waitFor(() => expect(box.closed()).toBe(2));

    // The first is finished all the same, and its place goes to the fourth: the third is not in the line any more.
    engine.letGo(1);
    await vi.waitFor(() => expect(engine.begun).toEqual([1, 2, 4]));
    engine.letGo(2);
    engine.letGo(4);
    expect((await second).status).toBe(200);
    expect((await fourth).status).toBe(200);
    expect(engine.begun).toEqual([1, 2, 4]);
  });

  it("should fail only the phrase the engine failed on, and log why without anything that was said", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      let failing: Error | null = new EngineFailed("the speech engine failed (RuntimeError)");
      const box = await start(async () => {
        if (failing) throw failing;
        return "words";
      });

      expect((await box.say("en")).status).toBe(500);
      // An error that is not the engine's own may quote what was heard: its words are not logged.
      failing = new SyntaxError('Unexpected token, "the reader\'s words" is not valid JSON');
      expect((await box.say("en")).status).toBe(500);
      failing = null;
      expect(await (await box.say("en")).json()).toEqual({ text: "words" });
      expect(logged.mock.calls.map((call) => call.join(" "))).toEqual([
        "could not hear a phrase: the speech engine failed (RuntimeError)",
        "could not hear a phrase: an error of another kind",
      ]);
    } finally {
      logged.mockRestore();
    }
  });
});

describe("the hearing box's threads", () => {
  /**
   * A thread that loads at once and answers a phrase with its language and how many samples it has. The language also
   * says what goes wrong: "fail" is the engine failing on the phrase, "stop" the thread ending in the middle of it,
   * "stuck" no answer ever, and "leave" an answer after which the thread ends by itself.
   */
  const FAKE_THREAD = `
    const { parentPort } = require("node:worker_threads");
    parentPort.postMessage({ ready: true });
    parentPort.on("message", ({ lang, samples }) => {
      if (lang === "fail") return parentPort.postMessage({ failed: "RuntimeError" });
      if (lang === "stop") process.exit(1);
      if (lang === "stuck") for (;;);
      parentPort.postMessage({ text: lang + " " + samples.length });
      if (lang === "leave") setTimeout(() => process.exit(0), 5);
    });
  `;
  let closing: Array<() => Promise<void>> = [];
  afterEach(async () => {
    await Promise.all(closing.map((end) => end()));
    closing = [];
  });

  function engines(threads: number, code = FAKE_THREAD, stuckMs?: number) {
    let started = 0;
    const made = createEngines({ threads, start: () => (started++, new Worker(code, { eval: true })), stuckMs });
    closing.push(made.close);
    return { ...made, started: () => started };
  }
  const samples = (count: number): Int16Array => new Int16Array(count);

  it("should hear a phrase on each thread at the same time", async () => {
    const two = engines(2);
    await two.ready;
    expect(await Promise.all([two.hear("en", samples(3)), two.hear("bn", samples(5))])).toEqual(["en 3", "bn 5"]);
    expect(await two.hear("en", samples(7))).toBe("en 7");
    expect(two.started()).toBe(2);
  });

  it("should fail only the phrase of a thread that fails, stops or is stuck, and put a new thread in its place", async () => {
    const one = engines(1, FAKE_THREAD, 200);
    await one.ready;

    await expect(one.hear("fail", samples(1))).rejects.toThrow(new EngineFailed("the speech engine failed (RuntimeError)"));
    expect(await one.hear("en", samples(2))).toBe("en 2");
    await expect(one.hear("stop", samples(1))).rejects.toThrow(new EngineFailed("a thread of the speech engine stopped"));
    expect(await one.hear("en", samples(3))).toBe("en 3");
    await expect(one.hear("stuck", samples(1))).rejects.toThrow(new EngineFailed("the speech engine was stuck on a phrase for 0.2 s"));
    expect(await one.hear("en", samples(4))).toBe("en 4");
    // One thread at the start, and one for each that was ended.
    expect(one.started()).toBe(4);

    // A thread that ends while no phrase is with it costs no phrase: the next one waits for the new thread.
    expect(await one.hear("leave", samples(5))).toBe("leave 5");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await one.hear("en", samples(6))).toBe("en 6");
    expect(one.started()).toBe(5);
  });

  it("should not be ready, and say why, when a thread cannot load its models", async () => {
    const broken = engines(2, `throw new Error("bn.tzf.gz does not hear \\"en\\": it hears bn.");`);
    await expect(broken.ready).rejects.toThrow(new EngineFailed('a thread of the speech engine could not start: bn.tzf.gz does not hear "en": it hears bn.'));
  });
});
