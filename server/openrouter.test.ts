// The API model: the key, model and address the admin keeps, the streamed answers from OpenRouter or any other
// OpenAI-compatible service, and what goes wrong, with the network replaced by a fake fetch.
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAi } from "./ai.ts";
import { completeText } from "./llm.ts";
import { createOpenRouter } from "./openrouter.ts";
import type { ForgetService, OpenRouter, OpenRouterOptions } from "./openrouter.ts";

const KEY = "sk-or-v1-0123456789abcdef0123456789abcdef";
const MODEL = "nvidia/nemotron-3-super-120b-a12b";
/** Where the model is asked when nothing says otherwise, and what describe() reports for it. */
const OPENROUTER = "https://openrouter.ai/api/v1";
const atOpenRouter = { baseUrl: OPENROUTER, baseUrlSource: null };
const ask = { task: "word", system: "You are a tutor.", user: "ubiquitous" } as const;

/** What OpenRouter sends back for a streamed answer: a comment to keep the line open, deltas, a usage chunk, then [DONE]. */
function sse(...events: unknown[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(": OPENROUTER PROCESSING\n\n"));
      for (const event of events) controller.enqueue(encoder.encode(`data: ${typeof event === "string" ? event : JSON.stringify(event)}\n\n`));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}
const delta = (content?: string, reasoning?: string) => ({ choices: [{ delta: { content, reasoning } }] });
const reply = (status: number, message: string) => new Response(JSON.stringify({ error: { message, code: status } }), { status });

type Call = { url: string; init: RequestInit };

describe("createOpenRouter", () => {
  let dataDir: string;
  let calls: Call[];
  let respond: (call: Call) => Response | Promise<Response>;

  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), init: init ?? {} };
    calls.push(call);
    return respond(call);
  }) as typeof fetch;
  /** There are no profiles here, so a change ends nobody's sharing unless a test says how. */
  const make = (env: Record<string, string> = {}, more: Partial<OpenRouterOptions> = {}) => {
    const made = createOpenRouter({ dataDir, env, fetch: fetcher, retryDelaysMs: [0, 0], ...more });
    const nobody: ForgetService = async () => {};
    return {
      ...made,
      save: (patch: Parameters<OpenRouter["save"]>[0], forget = nobody) => made.save(patch, forget),
      addService: (service: Parameters<OpenRouter["addService"]>[0], forget = nobody) => made.addService(service, forget),
      changeService: (id: string, patch: Parameters<OpenRouter["changeService"]>[1], forget = nobody) => made.changeService(id, patch, forget),
      removeService: (id: string, forget = nobody) => made.removeService(id, forget),
    };
  };
  const bodyOf = (call: Call) => JSON.parse(String(call.init.body)) as Record<string, unknown>;
  const usageFile = () => join(dataDir, "openrouter-usage.json");
  /** The day's counts are written in the background, so wait until the file says what is expected. */
  const usageOnDisk = (expected: unknown) =>
    vi.waitFor(async () => expect(JSON.parse(await readFile(usageFile(), "utf8"))).toEqual(expected), { timeout: 2_000, interval: 10 });

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "deepread-openrouter-"));
    calls = [];
    respond = () => sse(delta("ok"), "[DONE]");
  });

  afterEach(async () => {
    // The day's count is saved behind the answers, so it can land while the folder goes.
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5 });
  });

  it("should take the key and model from the environment, and let what the admin saves win, kept in a file only its owner reads", async () => {
    const env = { OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL };
    expect(await make(env).describe()).toMatchObject({ keySet: true, keySource: "env", keyHint: "cdef", model: MODEL, modelSource: "env", dailyLimit: 100, usedToday: {}, ...atOpenRouter });

    const adminKey = "sk-or-v1-fedcba9876543210fedcba9876543210";
    const saved = await make(env).save({ apiKey: adminKey, model: "vendor/other-model" });
    expect(saved).toMatchObject({ keySet: true, keySource: "admin", keyHint: "3210", model: "vendor/other-model", modelSource: "admin", dailyLimit: 100, usedToday: {}, ...atOpenRouter });
    expect(JSON.stringify(saved)).not.toContain(adminKey);
    expect(JSON.stringify(saved)).not.toContain(KEY);

    // A new start reads what was saved; the file is the owner's alone, since it holds a key.
    expect(await make(env).describe()).toMatchObject({ keySource: "admin", model: "vendor/other-model" });
    expect((await stat(join(dataDir, "openrouter.json"))).mode & 0o777).toBe(0o600);

    // Clearing what was saved goes back to the environment's.
    expect(await make(env).save({ apiKey: null, model: null })).toMatchObject({ keySet: true, keySource: "env", keyHint: "cdef", model: MODEL, modelSource: "env", dailyLimit: 100, usedToday: {}, ...atOpenRouter });
    expect(await make().describe()).toMatchObject({ keySet: false, keySource: null, keyHint: null, model: null, modelSource: null, dailyLimit: 100, usedToday: {}, ...atOpenRouter });
  });

  it("should be able to answer only with both a key and a model", async () => {
    expect(await make({ OPENROUTER_API_KEY: KEY }).available()).toBe(false);
    expect(await make({ OPENROUTER_MODEL: MODEL }).available()).toBe(false);
    expect(await make({ OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL }).available()).toBe(true);
  });

  it("should stream the answer from a chat completion that is asked not to think first, ignoring what the model reasons", async () => {
    respond = () => sse(delta(undefined, "hmm"), delta("Wide"), delta("spread", "more thought"), { choices: [], usage: { cost: 0.00001 } }, "[DONE]");
    const llm = make({ OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL });

    expect(await completeText(llm.within("all").helper, ask)).toBe("Widespread");
    const [call] = calls;
    expect(call?.url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(call?.init.method).toBe("POST");
    expect(call?.init.headers).toMatchObject({ Authorization: `Bearer ${KEY}`, "HTTP-Referer": expect.any(String), "X-Title": "DeepRead" });
    expect(bodyOf(call!)).toMatchObject({
      model: MODEL,
      stream: true,
      messages: [
        { role: "system", content: "You are a tutor." },
        { role: "user", content: "ubiquitous" },
      ],
      // Measured: a first word in 0.6 s instead of 4 s, with the same answer.
      reasoning: { enabled: false },
    });
    expect(bodyOf(call!).max_tokens).toBeGreaterThan(0);
  });

  it("should ask Claude through the Messages API at Anthropic's address, at low effort, showing only the answer", async () => {
    const event = (body: Record<string, unknown> & { type: string }) => `event: ${body.type}\ndata: ${JSON.stringify(body)}\n\n`;
    respond = () => {
      const encoder = new TextEncoder();
      const events = [
        { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 9, output_tokens: 0 } } },
        { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "hmm" } },
        { type: "content_block_stop", index: 0 },
        { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Every" } },
        { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "where" } },
        { type: "content_block_stop", index: 1 },
        { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 4 } },
        { type: "message_stop" },
      ];
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const one of events) controller.enqueue(encoder.encode(event(one)));
          controller.close();
        },
      });
      return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
    };
    const anthropicKey = "sk-ant-api03-0123456789abcdef0123456789abcdef";
    const llm = make({ OPENROUTER_BASE_URL: "https://api.anthropic.com/v1", OPENROUTER_API_KEY: anthropicKey, OPENROUTER_MODEL: "claude-haiku-5-5" });

    expect(await completeText(llm.within("all").helper, ask)).toBe("Everywhere");
    const [call] = calls;
    expect(call?.url).toBe("https://api.anthropic.com/v1/messages");
    expect(new Headers(call?.init.headers).get("authorization")).toBe(`Bearer ${anthropicKey}`);
    expect(bodyOf(call!)).toMatchObject({
      model: "claude-haiku-5-5",
      system: "You are a tutor.",
      messages: [{ role: "user", content: "ubiquitous" }],
      output_config: { effort: "low" },
      // The word card's 900 tokens, plus room for the thinking that Claude does before every answer.
      max_tokens: 2_900,
    });
  });

  it("should name the model that answers, so a saved answer is only reused from the same one", async () => {
    const llm = make({ OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL });
    expect(llm.within("all").helper.model("word")).toBe(`openrouter:${MODEL}`);
    await llm.save({ model: "vendor/other-model" });
    expect(llm.within("all").helper.model("explain")).toBe("openrouter:vendor/other-model");
  });

  it("should say what is wrong, in words the admin or the reader can act on, and never repeat the key", async () => {
    const llm = make({ OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL });
    const failures: Array<[Response | Error, RegExp, string]> = [
      [reply(401, `No auth credentials found for ${KEY}`), /key was refused/i, "not_logged_in"],
      [reply(402, "Insufficient credits"), /credit.*openrouter\.ai/i, "failed"],
      [reply(400, `${MODEL} is not a valid model ID`), new RegExp(`does not know the model ${MODEL}`), "failed"],
      [reply(429, "Rate limit exceeded"), /busy|too many/i, "failed"],
      [reply(500, "upstream exploded"), /could not answer/i, "failed"],
      [new TypeError("fetch failed"), /could not be reached/i, "failed"],
    ];
    for (const [outcome, message, kind] of failures) {
      respond = () => {
        if (outcome instanceof Error) throw outcome;
        return outcome;
      };
      const error = await completeText(llm.within("all").helper, ask).catch((e: Error) => e);
      expect(error).toMatchObject({ name: "LlmError", kind });
      expect((error as Error).message).toMatch(message);
      expect((error as Error).message).not.toContain(KEY);
    }

    respond = () => sse(delta("Half"), { error: { message: "Provider disconnected" } });
    await expect(completeText(llm.within("all").helper, ask)).rejects.toMatchObject({ kind: "failed", message: expect.stringContaining("Provider disconnected") });
  });

  it("should ask a model that refuses max_tokens with max_completion_tokens, and remember that", async () => {
    const wants = "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.";
    respond = (call) => ("max_tokens" in bodyOf(call) ? reply(400, wants) : sse(delta("Wide"), "[DONE]"));
    const llm = make({ OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL });

    expect(await completeText(llm.within("all").helper, ask)).toBe("Wide");
    expect(await completeText(llm.within("all").helper, ask)).toBe("Wide");
    const [refused, ...taken] = calls.map(bodyOf);
    expect(taken).toHaveLength(2);
    // Its thinking counts against the limit, so there is more room than the answer alone needs.
    for (const body of taken) expect(body.max_completion_tokens).toBeGreaterThan(refused!.max_tokens as number);
  });

  it("should ask the admin for a key or a model rather than call OpenRouter without one", async () => {
    await expect(completeText(make({ OPENROUTER_MODEL: MODEL }).within("all").helper, ask)).rejects.toMatchObject({ kind: "cli_missing", message: expect.stringContaining("API key") });
    await expect(completeText(make({ OPENROUTER_API_KEY: KEY }).within("all").helper, ask)).rejects.toMatchObject({ kind: "cli_missing", message: expect.stringContaining("model") });
    expect(calls).toEqual([]);
  });

  it("should stop when the reader does", async () => {
    respond = (call) => {
      const signal = call.init.signal as AbortSignal;
      return new Promise<Response>((_resolve, reject) => signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    };
    const controller = new AbortController();
    const answering = completeText(make({ OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL }).within("all").helper, { ...ask, signal: controller.signal });
    controller.abort();
    await expect(answering).rejects.toMatchObject({ kind: "aborted" });
  });

  it("should try again when a provider behind OpenRouter is briefly busy, before any of the answer has arrived, and no further", async () => {
    const llm = make({ OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL });
    const busy = () => reply(429, "temporarily rate-limited upstream");

    // Busy twice, then another provider answers: the reader never sees it.
    const outcomes = [busy(), busy(), sse(delta("Done"), "[DONE]")];
    respond = () => outcomes.shift()!;
    expect(await completeText(llm.within("all").helper, ask)).toBe("Done");
    expect(calls).toHaveLength(3);

    // Busy every time: three tries, then the reader is told.
    calls = [];
    respond = busy;
    await expect(completeText(llm.within("all").helper, ask)).rejects.toMatchObject({ kind: "failed", message: expect.stringMatching(/busy/i) });
    expect(calls).toHaveLength(3);

    // A refused key, or an unknown model, will not change by asking again.
    for (const refusal of [reply(401, "no auth"), reply(400, "bad model ID"), reply(402, "credits")]) {
      calls = [];
      respond = () => refusal.clone();
      await completeText(llm.within("all").helper, ask).catch(() => {});
      expect(calls).toHaveLength(1);
    }

    // Once words have come, an error is not retried: it would say the same thing twice.
    calls = [];
    respond = () => sse(delta("Half"), { error: { message: "Provider disconnected" } });
    await completeText(llm.within("all").helper, ask).catch(() => {});
    expect(calls).toHaveLength(1);
  });

  describe("models", () => {
    const list = {
      data: [
        { id: "nvidia/nemotron-3-super-120b-a12b", name: "NVIDIA: Nemotron 3 Super", context_length: 262144, pricing: { prompt: "0.00000008", completion: "0.0000004" } },
        { id: "nvidia/nemotron-3-super-120b-a12b:free", name: "NVIDIA: Nemotron 3 Super (free)", context_length: 262144, pricing: { prompt: "0", completion: "0" } },
        { id: "vendor/routed", name: "Vendor: Routed", context_length: 1000, pricing: { prompt: "-1", completion: "-1" } },
      ],
    };

    it("should list what OpenRouter offers with what it costs, asking once an hour at most", async () => {
      respond = () => new Response(JSON.stringify(list));
      const llm = make({ OPENROUTER_API_KEY: KEY });
      expect(await llm.models()).toEqual([
        { id: "nvidia/nemotron-3-super-120b-a12b", name: "NVIDIA: Nemotron 3 Super", free: false, promptPerMillion: 0.08, completionPerMillion: 0.4 },
        { id: "nvidia/nemotron-3-super-120b-a12b:free", name: "NVIDIA: Nemotron 3 Super (free)", free: true, promptPerMillion: 0, completionPerMillion: 0 },
        { id: "vendor/routed", name: "Vendor: Routed", free: false, promptPerMillion: null, completionPerMillion: null },
      ]);
      await llm.models();
      expect(calls.map((call) => call.url)).toEqual([`${OPENROUTER}/models`]);
      // The list is public: nothing that identifies the admin goes with the request, even with a key set.
      expect((calls[0]?.init.headers as Record<string, string> | undefined)?.Authorization).toBeUndefined();
    });

    it("should refuse a model that is not listed and does not answer, so a mistyped one is caught when it is saved, not when a reader asks", async () => {
      respond = () => new Response(JSON.stringify(list));
      const llm = make({ OPENROUTER_API_KEY: KEY });
      await expect(llm.save({ model: "nvidia/nvfp4" })).rejects.toMatchObject({ code: "unknown_model", message: expect.stringMatching(/OpenRouter.*nvidia\/nvfp4/) });
      expect(await llm.save({ model: "vendor/routed" })).toMatchObject({ model: "vendor/routed", modelSource: "admin" });
    });

    it("should save the model without checking it when the list cannot be had, or says nothing", async () => {
      respond = () => {
        throw new TypeError("fetch failed");
      };
      expect(await make().save({ model: "anything/goes" })).toMatchObject({ model: "anything/goes" });

      respond = () => new Response(JSON.stringify({ data: [] }));
      expect(await make({ OPENROUTER_BASE_URL: "http://localhost:1234/v1" }).save({ model: "whatever-is-loaded" })).toMatchObject({ model: "whatever-is-loaded" });
    });
  });

  describe("another OpenAI-compatible service", () => {
    const OPENAI = "https://api.openai.com/v1";
    const OLLAMA = "http://localhost:11434/v1";
    const OPENAI_KEY = "sk-proj-AbC123xyz0987";
    const headersOf = (call: Call | undefined) => call?.init.headers as Record<string, string>;

    it("should ask the address it is given, and send what only OpenRouter takes to OpenRouter alone", async () => {
      const llm = make({ OPENROUTER_API_KEY: OPENAI_KEY, OPENROUTER_MODEL: "gpt-4o-mini" });
      await llm.save({ baseUrl: `${OPENAI}/` });

      expect(await completeText(llm.within("all").helper, ask)).toBe("ok");
      const [call] = calls;
      expect(call?.url).toBe(`${OPENAI}/chat/completions`);
      expect(headersOf(call)).toEqual({ Authorization: `Bearer ${OPENAI_KEY}`, "Content-Type": "application/json", Accept: "text/event-stream" });
      // OpenAI answers 400 to an argument it does not know, such as OpenRouter's switch for thinking.
      expect(bodyOf(call!)).not.toHaveProperty("reasoning");
      expect(bodyOf(call!)).toMatchObject({ model: "gpt-4o-mini", stream: true });
    });

    it("should not need a key for a service other than OpenRouter, since a model on the admin's own computer has none", async () => {
      const llm = make({ OPENROUTER_MODEL: "llama3.2:3b" });
      expect(await llm.available()).toBe(false);
      await llm.save({ baseUrl: OLLAMA });
      expect(await llm.available()).toBe(true);

      expect(await completeText(llm.within("all").helper, ask)).toBe("ok");
      expect(calls[0]?.url).toBe(`${OLLAMA}/chat/completions`);
      expect(headersOf(calls[0])).not.toHaveProperty("Authorization");
      // It still needs to know which model to ask.
      expect(await make({ OPENROUTER_BASE_URL: OLLAMA }).available()).toBe(false);
    });

    it("should take the address from the environment, let what the admin saves win, and say which is in use", async () => {
      const env = { OPENROUTER_BASE_URL: ` ${OLLAMA}// ` };
      expect(await make(env).describe()).toMatchObject({ baseUrl: OLLAMA, baseUrlSource: "env" });
      // An endpoint's address pasted in place of the API's is read as the API's.
      expect(await make({ OPENROUTER_BASE_URL: `${OLLAMA}/chat/completions` }).describe()).toMatchObject({ baseUrl: OLLAMA });

      expect(await make(env).save({ baseUrl: "https://api.deepseek.com/" })).toMatchObject({ baseUrl: "https://api.deepseek.com", baseUrlSource: "admin" });
      // A new start reads what was saved.
      expect(await make(env).describe()).toMatchObject({ baseUrl: "https://api.deepseek.com", baseUrlSource: "admin" });

      expect(await make(env).save({ baseUrl: null })).toMatchObject({ baseUrl: OLLAMA, baseUrlSource: "env" });
      expect(await make().describe()).toMatchObject(atOpenRouter);
    });

    it("should refuse an address that is not a plain http or https one, and keep the one it had", async () => {
      const llm = make();
      const refused = ["api.openai.com/v1", "localhost:11434/v1", "ftp://example.com/v1", "https://api.example.com/v1?key=1", "https://api.example.com/v1#top", "https://me:secret@api.example.com/v1", "not an address", ""];
      for (const address of refused) {
        await expect(llm.save({ baseUrl: address })).rejects.toMatchObject({ code: "invalid_url", message: expect.stringContaining(OPENAI) });
      }
      expect(await llm.describe()).toMatchObject(atOpenRouter);
    });

    it("should hold OpenRouter to its own kind of key, and take any plain key for another service", async () => {
      const llm = make();
      await expect(llm.save({ apiKey: OPENAI_KEY })).rejects.toMatchObject({ code: "invalid_key", message: expect.stringContaining("sk-or-") });

      // The address and the key may come together: the key is judged by the address it will be used at.
      expect(await llm.save({ baseUrl: OPENAI, apiKey: OPENAI_KEY })).toMatchObject({ keySet: true, keyHint: "0987", baseUrl: OPENAI });
      for (const key of ["two words", "tab\tkey", "", "k".repeat(401), "clé"]) {
        await expect(llm.save({ apiKey: key })).rejects.toMatchObject({ code: "invalid_key", message: expect.not.stringMatching(/openrouter/i) });
      }
    });

    it("should name the service in the model, so one model name on two services is two saved answers", async () => {
      const llm = make({ OPENROUTER_MODEL: "gpt-4o-mini" });
      expect(llm.within("all").helper.model("word")).toBe("openrouter:gpt-4o-mini");
      await llm.save({ baseUrl: OPENAI });
      expect(llm.within("all").helper.model("word")).toBe("api.openai.com:gpt-4o-mini");
      await llm.save({ baseUrl: OLLAMA });
      expect(llm.within("all").helper.model("word")).toBe("localhost:11434:gpt-4o-mini");
    });

    it("should know no balance for a service other than OpenRouter, and not ask for one", async () => {
      respond = (call) => (call.url.endsWith("/key") ? new Response(JSON.stringify({ data: { usage: 1, limit: 2 } })) : sse(delta("ready"), "[DONE]"));
      const llm = make({ OPENROUTER_API_KEY: OPENAI_KEY, OPENROUTER_MODEL: "gpt-4o-mini", OPENROUTER_BASE_URL: OPENAI });

      expect(await llm.balance()).toBeNull();
      expect(await llm.test()).toEqual({ ok: true, model: "gpt-4o-mini", ms: expect.any(Number) });
      expect(calls.map((call) => call.url)).toEqual([`${OPENAI}/chat/completions`]);
    });

    it("should list the models the service says it has, and start over when the address changes", async () => {
      respond = (call) =>
        new Response(
          JSON.stringify(
            call.url.startsWith(OLLAMA)
              ? { object: "list", data: [{ id: "qwen2.5:7b", name: "Qwen 2.5", object: "model" }, { id: "llama3.2:3b", object: "model", owned_by: "library" }] }
              : { data: [{ id: "vendor/routed", name: "Vendor: Routed" }] },
          ),
        );
      const llm = make({ OPENROUTER_API_KEY: OPENAI_KEY });
      await llm.save({ baseUrl: OLLAMA });

      // A name falls back to the id, and a service that does not say what it costs has no prices to show.
      expect(await llm.models()).toEqual([
        { id: "llama3.2:3b", name: "llama3.2:3b", free: false, promptPerMillion: null, completionPerMillion: null },
        { id: "qwen2.5:7b", name: "Qwen 2.5", free: false, promptPerMillion: null, completionPerMillion: null },
      ]);
      expect(calls.map((call) => call.url)).toEqual([`${OLLAMA}/models`]);
      expect(headersOf(calls[0])).toMatchObject({ Authorization: `Bearer ${OPENAI_KEY}` });

      // What was kept for one address is not the answer for another.
      await llm.save({ baseUrl: null });
      expect((await llm.models()).map((one) => one.id)).toEqual(["vendor/routed"]);
      expect(calls.at(-1)?.url).toBe(`${OPENROUTER}/models`);
    });

    it("should check a model against the list of the service it will be asked of, and name that service when it is not there", async () => {
      respond = () => new Response(JSON.stringify({ data: [{ id: "gpt-4o-mini" }] }));
      const llm = make();

      await expect(llm.save({ baseUrl: OPENAI, model: "gpt-5-nano" })).rejects.toMatchObject({ code: "unknown_model", message: expect.stringContaining("api.openai.com") });
      expect(calls.map((call) => call.url)).toEqual([`${OPENAI}/models`, `${OPENAI}/chat/completions`]);
      expect(await llm.describe()).toMatchObject({ model: null, ...atOpenRouter });

      expect(await llm.save({ baseUrl: OPENAI, model: "gpt-4o-mini" })).toMatchObject({ baseUrl: OPENAI, model: "gpt-4o-mini" });
    });

    it("should speak of the API and not of OpenRouter when another service fails, and never repeat its key", async () => {
      const llm = make({ OPENROUTER_API_KEY: OPENAI_KEY, OPENROUTER_MODEL: "gpt-4o-mini", OPENROUTER_BASE_URL: OPENAI });
      const failed = async (outcome: () => Response) => {
        respond = outcome;
        return (await completeText(llm.within("all").helper, ask).catch((e: Error) => e)) as Error;
      };

      const quota = await failed(() => reply(402, "You exceeded your current quota"));
      expect(quota.message).toMatch(/credit/i);
      expect(quota.message).not.toMatch(/openrouter/i);
      // The key is made to look like an OpenRouter one only by its shape; any other key is hidden by what it is.
      expect((await failed(() => reply(500, `rejected ${OPENAI_KEY}`))).message).toMatch(/rejected \[key\]/);
      expect((await failed(() => sse(delta("Half"), { error: { message: `quota for ${OPENAI_KEY}` } }))).message).not.toContain(OPENAI_KEY);

      // With no key set, a refusal is not "the key was refused".
      const keyless = make({ OPENROUTER_MODEL: "llama3.2:3b", OPENROUTER_BASE_URL: OLLAMA });
      respond = () => reply(401, "Unauthorized");
      await expect(completeText(keyless.within("all").helper, ask)).rejects.toMatchObject({ kind: "not_logged_in", message: expect.stringContaining("none is set") });

      respond = () => {
        throw new TypeError("fetch failed");
      };
      await expect(completeText(keyless.within("all").helper, ask)).rejects.toMatchObject({ kind: "failed", message: expect.stringMatching(/could not be reached.*address/i) });
    });
  });

  describe("several services", () => {
    const GROQ = "https://api.groq.com/openai/v1";
    const GROQ_KEY = "gsk_abcdefghijklmnop1234";
    const LLAMA = "llama-3.3-70b-versatile";
    const file = () => join(dataDir, "openrouter.json");
    const saved = async () => JSON.parse(await readFile(file(), "utf8")) as Record<string, unknown>;
    const old = { apiKey: "sk-proj-abcdefghijklmnop", model: "gpt-4o-mini", baseUrl: "https://api.openai.com/v1", dailyLimit: 5 };
    const answered = () => calls.filter((call) => call.url.endsWith("/chat/completions"));

    beforeEach(() => {
      respond = ({ url }) => {
        if (url === `${GROQ}/models`) return Response.json({ data: [{ id: LLAMA }, { id: "qwen/qwen3-32b" }] });
        if (url.endsWith("/models")) return Response.json({ data: [{ id: "gpt-4o-mini" }, { id: "gpt-4o" }] });
        return sse(delta("ok"), "[DONE]");
      };
    });

    /** The helper as an update finds it, with one service of the old shape, and then a second service beside it. */
    async function withSecond() {
      await writeFile(file(), JSON.stringify(old));
      const openrouter = make();
      const added = await openrouter.addService({ name: "Experimental", baseUrl: GROQ, apiKey: GROQ_KEY });
      const id = added.services[1]?.id ?? "";
      const view = await openrouter.changeService(id, { models: [{ id: LLAMA, offered: true }] });
      return { openrouter, id, view, llama: `${id}:${LLAMA}` };
    }

    it("should answer from a file kept by an older version, and one kept by .env alone, as before, with nothing to choose between", async () => {
      await writeFile(file(), JSON.stringify(old));
      const openrouter = make();
      expect(await completeText(openrouter.within("all").helper, ask)).toBe("ok");
      expect(answered()[0]?.url).toBe("https://api.openai.com/v1/chat/completions");
      expect(new Headers(answered()[0]?.init.headers).get("authorization")).toBe(`Bearer ${old.apiKey}`);
      expect(openrouter.within("all").helper.model("word")).toBe("api.openai.com:gpt-4o-mini");
      expect(openrouter.within("all").offered()).toEqual({ usual: "main:gpt-4o-mini", models: [{ id: "main:gpt-4o-mini", name: "GPT-4o Mini", service: "API service", maker: "OpenAI, USA" }] });
      expect(await saved()).toEqual(old);
      await rm(file());
      expect(make({ OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL }).within("all").usual()).toEqual({ id: `main:${MODEL}`, name: "Nemotron 3 Super 120B A12B", service: "OpenRouter" });
    });

    it("should take a model of the admin's own that the service does not list, once it answers a test", async () => {
      const { openrouter, id } = await withSecond();
      const view = await openrouter.changeService(id, { models: [{ id: LLAMA, offered: true }, { id: "my-own-tune", offered: true }] });
      expect(view?.services[1]?.models.at(-1)).toEqual({ id: "my-own-tune", name: "My Own Tune", offered: true });
      expect(answered().map((call) => [call.url, bodyOf(call).model])).toEqual([[`${GROQ}/chat/completions`, "my-own-tune"]]);
    });

    it("should say where a listed model is asked, offered or not, for as long as its service is there with its key", async () => {
      const { openrouter, id } = await withSecond();
      const source = { service: id, model: LLAMA };
      await openrouter.changeService(id, { models: [{ id: LLAMA, offered: false }] });
      expect(openrouter.endpoint(source)).toEqual({ baseUrl: GROQ, apiKey: GROQ_KEY, kind: "openai", model: LLAMA });
      expect(openrouter.endpoint({ service: id, model: "gpt-4o-mini" })).toBeNull();
      await openrouter.removeService(id);
      expect(openrouter.endpoint(source)).toBeNull();

      // Claude is asked through Anthropic's own API, and never without a key.
      const claude = { id: "claude", name: "Claude", baseUrl: "https://api.anthropic.com/v1", models: [{ id: "claude-haiku-5-5", name: "Claude Haiku 5.5", offered: true }] };
      const at = async (service: object) => {
        await writeFile(file(), JSON.stringify({ ...old, services: [service] }));
        return make().endpoint({ service: "claude", model: "claude-haiku-5-5" });
      };
      expect(await at({ ...claude, apiKey: GROQ_KEY })).toEqual({ baseUrl: "https://api.anthropic.com", apiKey: GROQ_KEY, kind: "anthropic", model: "claude-haiku-5-5" });
      expect(await at(claude)).toBeNull();
    });

    it("should ask a picked model at its own service with its own key, and leave the usual one as it was", async () => {
      const { openrouter, view, llama } = await withSecond();
      expect(openrouter.within("all").offered()?.models.map((one) => [one.name, one.service, one.maker])).toEqual([
        ["GPT-4o Mini", "API service", "OpenAI, USA"],
        ["Llama 3.3 70B Versatile", "Experimental", "Meta, USA"],
      ]);
      const { helper, by } = openrouter.within("all").pick(llama);
      await completeText(helper, ask);
      await completeText(openrouter.within("all").helper, ask);
      expect(by).toEqual({ id: llama, name: "Llama 3.3 70B Versatile", service: "Experimental" });
      expect(answered().map((call) => [call.url, new Headers(call.init.headers).get("authorization"), bodyOf(call).model])).toEqual([
        [`${GROQ}/chat/completions`, `Bearer ${GROQ_KEY}`, LLAMA],
        ["https://api.openai.com/v1/chat/completions", `Bearer ${old.apiKey}`, "gpt-4o-mini"],
      ]);
      // The admin page is told the end of a key and never the key, and what an older version reads is still in its place.
      expect(view?.services.map((one) => one.keyHint)).toEqual(["mnop", "1234"]);
      expect(JSON.stringify([view, openrouter.within("all").offered()])).not.toContain(GROQ_KEY);
      expect(await saved()).toMatchObject(old);
      expect((await stat(file())).mode & 0o777).toBe(0o600);
    });

    it("should let another service's model become the usual one, and refuse to take that one away", async () => {
      const { openrouter, id, llama } = await withSecond();
      const view = await openrouter.setUsual(llama);
      expect(view).toMatchObject({ usual: llama, usualName: "Llama 3.3 70B Versatile", model: "gpt-4o-mini" });
      await completeText(openrouter.within("all").helper, ask);
      expect(answered().at(-1)?.url).toBe(`${GROQ}/chat/completions`);
      // The one it replaced is still offered, and a restart keeps the choice.
      expect(make().within("all").offered()).toMatchObject({ usual: llama, models: [{ id: "main:gpt-4o-mini" }, { id: llama }] });
      await expect(openrouter.removeService(id)).rejects.toMatchObject({ code: "service_in_use" });
      await expect(openrouter.changeService(id, { models: [] })).rejects.toMatchObject({ code: "service_in_use" });
      await openrouter.setUsual("main:gpt-4o-mini");
      expect((await openrouter.removeService(id))?.services).toHaveLength(1);
      expect(await saved()).toMatchObject(old);
    });

    it("should refuse a model the admin stopped offering, a key the service refuses, and a second service of one name", async () => {
      const { openrouter, id, llama } = await withSecond();
      await openrouter.changeService(id, { models: [{ id: LLAMA, offered: false }] });
      expect(() => openrouter.within("all").pick(llama)).toThrow("not one you can pick");
      await expect(openrouter.addService({ name: "experimental", baseUrl: GROQ, apiKey: GROQ_KEY })).rejects.toMatchObject({ code: "invalid_name" });
      respond = () => reply(401, "bad key");
      await expect(openrouter.addService({ name: "Another", baseUrl: "https://api.deepseek.com", apiKey: "sk-wrong-key" })).rejects.toMatchObject({ code: "invalid_key" });
      expect((await openrouter.describe()).services).toHaveLength(2);
    });

    it("should not send the key saved for one address to another address", async () => {
      await writeFile(file(), JSON.stringify(old));
      const openrouter = make();
      expect(await openrouter.save({ baseUrl: "https://api.elsewhere.example/v1" })).toMatchObject({ keySet: false, model: "gpt-4o-mini" });
      await completeText(openrouter.within("all").helper, ask);
      expect(answered().at(-1)?.url).toBe("https://api.elsewhere.example/v1/chat/completions");
      expect(new Headers(answered().at(-1)?.init.headers).has("authorization")).toBe(false);
    });

    it("should give every model a name, since a reader's note keeps no answer without its model's name", async () => {
      respond = () => Response.json({ data: [{ id: "blank", name: " \n" }, { id: "odd/" }] });
      const openrouter = make();
      await openrouter.addService({ name: "Odd", baseUrl: "http://localhost:1234/v1" });
      const view = await openrouter.changeService("main", { models: [{ id: "blank", offered: true }, { id: "odd/", offered: true }] });
      expect(view?.services[0]?.models.map((one) => one.name)).toEqual(["Blank", "odd/"]);
    });

    it("should stop waiting for a typed model that never answers, say so, and let the next change through", async () => {
      await writeFile(file(), JSON.stringify(old));
      const openrouter = make({}, { testTimeoutMs: 20 });
      const never = ({ init }: Call) => new Promise<Response>((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason)));
      respond = (call) => (call.url.endsWith("/models") ? Response.json({ data: [{ id: "gpt-4o-mini" }] }) : never(call));
      const typed = openrouter.changeService("main", { models: [{ id: "gpt-4o-mini", offered: true }, { id: "never-answers", offered: true }] });
      const next = openrouter.save({ dailyLimit: 9 });
      await expect(typed).rejects.toMatchObject({ code: "unknown_model", message: expect.stringContaining("did not answer within") });
      expect(await next).toMatchObject({ dailyLimit: 9 });
    });

    it("should keep both of two changes made at the same moment", async () => {
      const { openrouter, id } = await withSecond();
      await Promise.all([openrouter.changeService(id, { name: "Lab" }), openrouter.save({ dailyLimit: 9 })]);
      expect(await openrouter.describe()).toMatchObject({ dailyLimit: 9, services: [{}, { name: "Lab" }] });
    });

    it("should give a reader the models of their own services only: the usual one when they have it, else the first on offer", async () => {
      const { openrouter, id, llama } = await withSecond();
      const usual = "main:gpt-4o-mini";
      expect(openrouter.within([id]).offered()).toEqual({ usual: llama, models: [{ id: llama, name: "Llama 3.3 70B Versatile", service: "Experimental", maker: "Meta, USA" }] });
      expect(openrouter.within([id, "main"]).usual()?.id).toBe(usual);
      expect(openrouter.within([]).offered()).toBeNull();
      // A model of a service that is not theirs and one that was never there are refused in the same words.
      const refusal = (model: string) => {
        try {
          return openrouter.within([id]).pick(model);
        } catch (error) {
          return (error as Error).message;
        }
      };
      expect(refusal(usual)).toBe(refusal("nowhere:no-such-model"));

      // Theirs answers at its own address, under its own name in the saved answers, until it is taken away.
      const { helper } = openrouter.within([id]);
      const picked = openrouter.within([id]).pick(llama).helper;
      expect(helper.model("word")).toBe(`api.groq.com:${LLAMA}`);
      await completeText(helper, ask);
      expect(answered().map((call) => call.url)).toEqual([`${GROQ}/chat/completions`]);
      await openrouter.removeService(id);
      for (const gone of [helper, picked]) await expect(completeText(gone, ask)).rejects.toMatchObject({ kind: "cli_missing" });
      expect(answered()).toHaveLength(1);
    });

    it("should leave the settings as they were when the sharing of a service that moves cannot be ended", async () => {
      const { openrouter, id } = await withSecond();
      const forgotten: string[] = [];
      const forget = async (service: string) => void forgotten.push(service);
      const fails = () => Promise.reject(new Error("the store is away"));
      await expect(openrouter.save({ baseUrl: "https://api.elsewhere.example/v1" }, fails)).rejects.toThrow("the store is away");
      expect(await openrouter.describe()).toMatchObject({ baseUrl: old.baseUrl });

      // A change that leaves every service where it was ends nothing.
      await openrouter.save({ baseUrl: old.baseUrl, dailyLimit: 7 }, forget);
      expect(forgotten).toEqual([]);
      await openrouter.save({ baseUrl: "https://api.elsewhere.example/v1" }, forget);
      await openrouter.removeService(id, forget);
      expect(forgotten).toEqual(["main", id]);
    });

    it("should count a picked model against the same day, and give it only to a reader who has its service", async () => {
      const { openrouter, id, llama } = await withSecond();
      await openrouter.save({ dailyLimit: 2 });
      const ai = createAi({ dataDir, installed: async () => false, openrouter });
      await ai.ensureStatus();
      const reader = { allowed: ["openrouter"], services: ["main", id], reader: "ann" } as const;
      await completeText(ai.for(reader), ask);
      await completeText(ai.for({ ...reader, model: llama }), ask);
      await expect(completeText(ai.for({ ...reader, model: llama }), ask)).rejects.toMatchObject({ kind: "limit" });
      expect(ai.answerer({ ...reader, model: llama })?.name).toBe("Llama 3.3 70B Versatile");
      expect((await ai.statusFor(reader)).ask?.models).toHaveLength(2);
      // Nor does a list of services help a reader who does not have the API model, or the API model one with no list.
      for (const without of [{ allowed: ["claude"], services: ["main", id] }, { allowed: ["openrouter"] }] as const) {
        expect(await ai.statusFor(without)).toMatchObject({ active: null });
        expect((await ai.statusFor(without)).ask).toBeUndefined();
        await expect(completeText(ai.for({ ...without, reader: "bo", model: llama }), ask)).rejects.toMatchObject({ kind: "cli_missing" });
      }
    });
  });

  describe("test", () => {
    it("should answer whether the key and model work, with how long it took", async () => {
      respond = () => sse(delta("ready"), "[DONE]");
      const result = await make({ OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL }).test();
      expect(result).toMatchObject({ ok: true, model: MODEL });
      expect(bodyOf(calls[0]!).max_tokens).toBeLessThanOrEqual(32);

      respond = () => reply(401, "bad key");
      expect(await make({ OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL }).test()).toEqual({ ok: false, message: expect.stringContaining("key was refused") });
    });
  });

  it("should keep nothing in the file when there is nothing saved", async () => {
    const llm = make({ OPENROUTER_API_KEY: KEY });
    await llm.save({ model: "vendor/x" });
    await llm.save({ model: null });
    expect(JSON.parse(await readFile(join(dataDir, "openrouter.json"), "utf8"))).toEqual({});
  });
  it("should keep each reader to a number of requests a day, which the admin sets, and begin again the next day", async () => {
    let now = Date.UTC(2026, 9, 7, 12);
    const llm = make({ OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL, OPENROUTER_DAILY_LIMIT: "2" }, { now: () => now });
    llm.admit("mina");
    llm.admit("mina");
    expect(() => llm.admit("mina")).toThrow(expect.objectContaining({ kind: "limit", message: expect.stringContaining("2 requests") }));
    llm.admit("sam");
    expect((await llm.describe()).usedToday).toEqual({ mina: 2, sam: 1 });

    now += 24 * 60 * 60 * 1000;
    expect(() => llm.admit("mina")).not.toThrow();
    expect((await llm.describe()).usedToday).toEqual({ mina: 1 });

    // What the admin saves wins over .env, and 0 means no limit at all.
    expect((await llm.save({ dailyLimit: 0 })).dailyLimit).toBe(0);
    for (let i = 0; i < 50; i++) llm.admit("mina");
    await expect(llm.save({ dailyLimit: -3 })).rejects.toMatchObject({ code: "invalid_limit" });
    await expect(llm.save({ dailyLimit: 1.5 })).rejects.toMatchObject({ code: "invalid_limit" });
    expect((await llm.save({ dailyLimit: null })).dailyLimit).toBe(2);

    // The count is written in the background; let it land before the folder is removed.
    await usageOnDisk({ day: "2026-10-08", counts: { mina: 51 } });
  });

  it("should hold a reader to a limit of their own, and keep which models their requests went to", async () => {
    let now = Date.UTC(2026, 9, 7, 12);
    const open = () => createOpenRouter({ dataDir, env: { OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL, OPENROUTER_DAILY_LIMIT: "2" }, fetch: fetcher, now: () => now });
    const first = open();
    first.admit("mina", { limit: 3, model: "main:vendor/big" });
    first.admit("mina", { limit: 3, model: "main:vendor/big" });
    first.admit("mina", { limit: 3, model: "lab:llama3.2:3b" });
    expect(() => first.admit("mina", { limit: 3, model: "main:vendor/big" })).toThrow(expect.objectContaining({ kind: "limit", message: expect.stringContaining("today's 3 requests of") }));
    first.admit("lee", { limit: 1 });
    expect(() => first.admit("lee", { limit: 1 })).toThrow(expect.objectContaining({ message: expect.stringContaining("today's 1 request of") }));
    // 0 is no limit, for one reader as for all of them.
    for (let i = 0; i < 9; i++) first.admit("sam", { limit: 0 });
    const modelsToday = { mina: { "main:vendor/big": 2, "lab:llama3.2:3b": 1 } };
    await usageOnDisk({ day: "2026-10-07", counts: { mina: 3, lee: 1, sam: 9 }, models: modelsToday });

    const restarted = open();
    expect(await restarted.describe()).toMatchObject({ usedToday: { mina: 3, lee: 1, sam: 9 }, modelsToday });
    now += 24 * 60 * 60 * 1000;
    expect(await restarted.describe()).toMatchObject({ usedToday: {}, modelsToday: {} });
    expect((await restarted.describe()).modelsToday).toEqual({});
  });

  describe("the day's counts across a restart", () => {
    const noon = () => Date.UTC(2026, 9, 7, 12);
    const open = (now = noon) =>
      createOpenRouter({ dataDir, env: { OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL, OPENROUTER_DAILY_LIMIT: "2" }, fetch: fetcher, now });

    it("should keep each reader's count when the server starts again, so the limit still holds", async () => {
      const first = open();
      first.admit("mina");
      first.admit("mina");
      first.admit("sam");
      // Nothing but reader ids and counts is kept: no key.
      await usageOnDisk({ day: "2026-10-07", counts: { mina: 2, sam: 1 } });

      const restarted = open();
      expect((await restarted.describe()).usedToday).toEqual({ mina: 2, sam: 1 });
      expect(() => restarted.admit("mina")).toThrow(expect.objectContaining({ kind: "limit", message: expect.stringContaining("2 requests") }));
      expect(() => restarted.admit("sam")).not.toThrow();
      await usageOnDisk({ day: "2026-10-07", counts: { mina: 2, sam: 2 } });
    });

    it("should begin the day from zero when the counts kept are from an earlier day", async () => {
      await writeFile(usageFile(), JSON.stringify({ day: "2026-10-06", counts: { mina: 2 } }));
      const llm = open();
      expect((await llm.describe()).usedToday).toEqual({});
      expect(() => llm.admit("mina")).not.toThrow();
      await usageOnDisk({ day: "2026-10-07", counts: { mina: 1 } });
    });

    it("should start empty, without failing, when the counts kept are unreadable or make no sense", async () => {
      const unusable = ["{not json", "[]", JSON.stringify({ day: "2026-10-07", counts: "many" }), JSON.stringify({ day: "2026-10-07", counts: { mina: "lots", sam: -1 } })];
      for (const content of unusable) {
        await writeFile(usageFile(), content);
        const llm = open();
        expect((await llm.describe()).usedToday).toEqual({});
        expect(() => llm.admit("mina")).not.toThrow();
        // The next count writes a good file over it.
        await usageOnDisk({ day: "2026-10-07", counts: { mina: 1 } });
      }
    });
  });

  it("should tell the admin how much of the key's credit is left, when the test is run", async () => {
    respond = (call) =>
      call.url.endsWith("/key") ? new Response(JSON.stringify({ data: { usage: 0.4, limit: 2 } })) : sse(delta("ready"), "[DONE]");
    const result = await make({ OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL }).test();
    expect(result).toMatchObject({ ok: true, balance: { used: 0.4, limit: 2 } });
    expect((calls.find((call) => call.url.endsWith("/key"))?.init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);

    // A key with no limit set has none to show; a failed look at it does not fail the test.
    respond = (call) => (call.url.endsWith("/key") ? reply(500, "down") : sse(delta("ready"), "[DONE]"));
    expect(await make({ OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL }).test()).toEqual({ ok: true, model: MODEL, ms: expect.any(Number) });
  });
  it("should say how much of the key's credit is gone for the admin page, asking OpenRouter once a minute at most", async () => {
    let now = 5_000_000;
    respond = () => new Response(JSON.stringify({ data: { usage: 0.25, limit: 2 } }));
    const llm = createOpenRouter({ dataDir, env: { OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: MODEL }, fetch: fetcher, now: () => now });
    expect(await llm.balance()).toEqual({ used: 0.25, limit: 2 });
    await llm.balance();
    expect(calls.filter((call) => call.url.endsWith("/key"))).toHaveLength(1);
    now += 61_000;
    await llm.balance();
    expect(calls.filter((call) => call.url.endsWith("/key"))).toHaveLength(2);

    // Without a key there is nothing to ask, and a refusal or an outage is no balance rather than an error.
    expect(await make().balance()).toBeNull();
    respond = () => reply(500, "down");
    now += 61_000;
    expect(await llm.balance()).toBeNull();
  });
});
