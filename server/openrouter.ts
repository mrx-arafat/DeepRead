// The API model as an AI helper. It is the helper that needs nothing on the reader's computer, so a reader with no Claude
// Code or Codex still gets explanations.
// The admin may set up several services, each with its own address, key and models (api-services.ts): OpenRouter,
// Anthropic, or any other OpenAI-compatible one, such as OpenAI, DeepSeek, Groq, or Ollama and LM Studio on the admin's
// own computer. A service is the admin's alone until it is shared with a reader, so nothing here answers without being told
// which services, and which of their models, may be used: within() is the only way to a model. The usual model answers whoever has its service, and
// the other models on offer are for Ask, where one question may be put to another model. All services share one queue and
// one count of each reader's day.
// The key comes from OPENROUTER_API_KEY in .env, or from the admin page, which wins; the model likewise from
// OPENROUTER_MODEL, and the address from OPENROUTER_BASE_URL. What the admin saves is kept in <dataDir>/openrouter.json,
// readable by its owner only, and the key is never sent to a browser: the admin page is told only its last four
// characters. Beside it, openrouter-usage.json holds each reader's count of requests today, and to which models (reader
// ids, model ids and numbers only), so the daily limit survives a restart.
// Like the command-line helpers it gives the model no tools, so text in a book cannot make it act on anything.
// Anthropic's API (an address at api.anthropic.com) is asked through Anthropic's own SDK rather than Chat Completions:
// its models think before every answer, which only the Messages API lets DeepRead keep short.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { reachedModels } from "../shared/apiReach.ts";
import type { ReachedModel } from "../shared/apiReach.ts";
import { makerOf, plainModelName, shortModelName } from "../shared/modelMakers.ts";
import type { ReviewSource } from "../shared/pdf-review.ts";
import { MAX_ASK_MODEL_NAME_CHARS, OPENROUTER_BASE_URL } from "../shared/types.ts";
import type { ApiServiceModel, ApiServicePatch, AskAnswerer, AskModel, AskModels, NewApiService, OpenRouterModel, OpenRouterPatch, OpenRouterTest, OpenRouterView, ServiceReach } from "../shared/types.ts";
import {
  canAnswer,
  dailyLimitOf,
  hostOf,
  isLimit,
  MAIN_SERVICE,
  mainIsBare,
  mainService,
  MAX_DAILY_LIMIT,
  MAX_SERVICE_MODELS,
  MAX_SERVICE_NAME_CHARS,
  MAX_SERVICES,
  MODEL_SHAPE,
  modelsOf,
  parseBaseUrl,
  parsePick,
  pickId,
  readSaved,
  serviceById,
  serviceIds,
  serviceLabel,
  usualPick,
  usualService,
} from "./api-services.ts";
import type { Pick, Resolved, Saved } from "./api-services.ts";
import { writeFileAtomic } from "./atomic-write.ts";
import { createGate, HELPER_DOWN, LlmError, NO_ANSWER_NOW, TASK_PROFILES } from "./llm.ts";
import type { Llm, LlmRequest, LlmTask } from "./llm.ts";

const MODELS_KEPT_MS = 60 * 60 * 1000;
const MAX_CONCURRENT = 4;
const TEST_TIMEOUT_MS = 30_000;
/** How long a service may take to say what models it has, or whether it takes a key. */
const LIST_TIMEOUT_MS = 15_000;
const KEY_SHAPE = /^sk-or-[A-Za-z0-9_-]{16,200}$/;
/** Other services make their keys in their own ways, so any one line of visible characters will do. */
const OTHER_KEY_SHAPE = /^[\x21-\x7e]{1,400}$/;
const KEY_IN_TEXT = /sk-or-[A-Za-z0-9_-]{8,}/g;

/** The longest each kind of answer may run to: a word card is short, a quiz is the longest. It also caps what a runaway model can cost. */
const MAX_TOKENS: Record<LlmTask, number> = { word: 900, explain: 1800, ask: 1800, search: 120, preview: 2600, recap: 7000, quiz: 3400, closing: 300, reminder: 900, translate: 8000, style: 3000 };

/** Claude's thinking counts against max_tokens, so an answer gets this much more room; at low effort it is rarely used up. */
const ANTHROPIC_THINKING_ROOM = 2_000;
/** The same for a model that takes only max_completion_tokens: those think before every answer, and cannot be told to be brief here. */
const COMPLETION_THINKING_ROOM = 8_000;
/** Claude models that take an effort level; older ones answer 400 when sent one. */
const TAKES_EFFORT = /^claude-(fable-5|mythos-5|opus-5|opus-4-[5-8]|sonnet-5|sonnet-4-6|haiku-5)/;
/** Claude models whose declines the API can hand to another model in the same call (server-side fallback). */
const TAKES_FALLBACK = /^claude-(fable-5-1|opus-5|sonnet-5-5)/;

/**
 * Whether a service refused a request because it does not take max_tokens at all, not because the number was too high.
 * OpenAI's thinking models want max_completion_tokens instead, a name many other servers do not know.
 */
export async function refusesMaxTokens(response: Response): Promise<boolean> {
  if (response.status !== 400 && response.status !== 422) return false;
  // A copy is read, so a refusal about something else can still be told in its own words.
  const body = await response.clone().text();
  return /max_tokens/.test(body) && /unsupported|not supported|unrecognized|unknown (?:field|parameter)|extra inputs|use\W+max_completion_tokens/i.test(body);
}

export type OpenRouterErrorCode = "invalid_key" | "invalid_model" | "unknown_model" | "invalid_limit" | "invalid_url" | "invalid_name" | "service_in_use" | "too_many" | "models_unavailable";

/** A change the rules do not allow, such as a model the service does not list. The message says what to do instead. */
export class OpenRouterError extends Error {
  readonly code: OpenRouterErrorCode;

  constructor(code: OpenRouterErrorCode, message: string) {
    super(message);
    this.name = "OpenRouterError";
    this.code = code;
  }
}

/** What someone may use of the API model. Each part looks at the settings when it is asked, so a service taken away a moment ago is not used. */
export type ApiScope = {
  /** The models they may choose between in Ask, or null while none can answer them. */
  offered(): AskModels | null;
  /** The model that answers them, by the name its answers carry, or null while there is none. */
  usual(): AskAnswerer | null;
  /** One of the models they may choose, ready to answer. Throws LlmError for any other, in the same words whether it exists or not. */
  pick(id: string): { helper: Llm; by: AskAnswerer };
  /** Answers with the model that `usual` names. */
  helper: Llm;
};

/** Ends the sharing of a service with every reader. */
export type ForgetService = (service: string) => Promise<void>;

/**
 * Not an Llm itself, on purpose: whoever wants an answer says first which services it may come from (`within`), so a path
 * that forgets the reader does not compile.
 * The changes that can put another service in the place of one that was shared need a `forget`, for the same reason. It is
 * called for each service that goes, comes or moves to another address, before the change is in force: if it fails, nothing
 * changes.
 */
export type OpenRouter = {
  within(reach: ServiceReach): ApiScope;
  /** Every model the admin has added to a service that can answer, on offer to readers or not: what they may put a book's translation to. */
  every(): AskModel[];
  /** One of `every`, ready to answer whoever the admin means it for, or null once it is gone. */
  model(id: string): Llm | null;
  /** Whether some service could answer a reader, so that there is one to ask for and to share, whatever the usual model can do. */
  shareable(): boolean;
  describe(): Promise<OpenRouterView>;
  /** Whether the usual model can answer now: there is one, and a key too unless its service is one that needs none. */
  available(): Promise<boolean>;
  /** Changes the main service or the daily limit. Throws OpenRouterError for a key, model or address that is not acceptable. */
  save(patch: OpenRouterPatch, forget: ForgetService): Promise<OpenRouterView>;
  /** The next four throw OpenRouterError for what is not acceptable, and null stands for a service that is not there. */
  addService(service: NewApiService, forget: ForgetService): Promise<OpenRouterView>;
  /** Never moves a service, but the main one goes when its last key or model is taken away, and comes when it gets one again. */
  changeService(id: string, patch: ApiServicePatch, forget: ForgetService): Promise<OpenRouterView | null>;
  removeService(id: string, forget: ForgetService): Promise<OpenRouterView | null>;
  /** Makes a model ("service:model") the one that answers everything unless a reader picks another in Ask. */
  setUsual(pick: string): Promise<OpenRouterView>;
  /** What a service offers: the usual model's unless told which. Throws OpenRouterError when the list cannot be had. */
  models(service?: string): Promise<OpenRouterModel[]>;
  /** Asks a model for one word, to show the admin whether its address, key and name work: the usual one unless told which. */
  test(pick?: string): Promise<OpenRouterTest>;
  /**
   * Counts a request by `reader` against their day, under the `model` it is for ("service:model"), or throws LlmError once
   * they have used all of it. `limit` is the reader's own (0 for none); without it they have the one everyone has.
   */
  admit(reader: string, request?: { limit?: number; model?: string }): void;
  /** What a service's key has spent and may spend, kept for a minute; null with no key, for any service but OpenRouter, or when OpenRouter cannot say. */
  balance(service?: string): Promise<{ used: number; limit: number | null } | null>;
};

/** Where one model of a service is asked, with the key: for the server's own requests, never for a view, a log or an error. */
export type ModelEndpoint = { baseUrl: string; apiKey: string | null; kind: "openai" | "anthropic"; model: string };

/** What only the server's own wiring gets. It is not part of OpenRouter, so nothing that is handed one can reach a key. */
export type ServiceEndpoints = {
  /**
   * One of the models a service lists, offered in Ask or not. Null when the service is gone, does not list it, or has no key
   * though it needs one. Asked again before each use, so a change on the admin page counts at once.
   */
  endpoint(source: ReviewSource): ModelEndpoint | null;
  /** Runs `work` between two changes of the services, never during one: what it reads of them still stands when it is done. */
  whileSettled<T>(work: () => Promise<T>): Promise<T>;
};

/** A service with what it takes to ask it. */
type Service = { id: string; canAnswer: boolean; models: ApiServiceModel[]; settings: Resolved };

export type OpenRouterOptions = {
  /** Where the admin's saved key, model and address are kept. */
  dataDir: string;
  /** Read at each use, not once. Defaults to the process's environment. */
  env?: Record<string, string | undefined>;
  fetch?: typeof fetch;
  /** The clock, for tests of when a day ends. */
  now?: () => number;
  /** How long to wait before each new try when a provider is briefly busy. */
  retryDelaysMs?: readonly number[];
  /** How long the one-word tests of one change may take together, for tests of a model that never answers. */
  testTimeoutMs?: number;
};

/** A busy or failing provider behind OpenRouter often answers on the next try, from another one. Nothing else is worth trying again. */
const RETRY_STATUSES = new Set([429, 502, 503]);
const RETRY_DELAYS_MS = [400, 1_200] as const;

/** One day's requests: each reader's count, and the same by the model each was for. */
type Usage = { day: string; counts: Map<string, number>; models: Map<string, Map<string, number>> };

const entriesOf = (value: unknown): [string, unknown][] => (typeof value === "object" && value !== null ? Object.entries(value) : []);

const readCounts = (value: unknown): Map<string, number> =>
  new Map(entriesOf(value).filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isInteger(entry[1]) && entry[1] > 0));

/** The day's counts as the last run left them. A file that is missing, unreadable or makes no sense is a day with no requests yet. */
function readUsage(file: string): Usage {
  const none: Usage = { day: "", counts: new Map(), models: new Map() };
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null) return none;
    const { day, counts, models } = parsed as Record<string, unknown>;
    if (typeof day !== "string" || typeof counts !== "object" || counts === null) return none;
    // An older DeepRead kept no models: its counts still hold, and only what they went to is not known.
    return { day, counts: readCounts(counts), models: new Map(entriesOf(models).map(([reader, kept]) => [reader, readCounts(kept)])) };
  } catch {
    return none;
  }
}

/** Hides the keys in a message from the API, so one it repeats never reaches a browser. */
function redact(text: string, apiKey: string | null): string {
  const hidden = text.replace(KEY_IN_TEXT, "[key]");
  // A key of a few characters would be found in every other word, so only a long one is looked for by what it is.
  return apiKey !== null && apiKey.length >= 8 ? hidden.split(apiKey).join("[key]") : hidden;
}

/** The text of one `data:` line at a time from a server-sent event stream; comments and blank lines are skipped. */
async function* dataLines(body: ReadableStream<Uint8Array>): AsyncGenerator<string, void, undefined> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      pending += decoder.decode(value, { stream: !done }).replace(/\r\n/g, "\n");
      for (let end = pending.indexOf("\n\n"); end !== -1; end = pending.indexOf("\n\n")) {
        const event = pending.slice(0, end);
        pending = pending.slice(end + 2);
        const data = event
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).replace(/^ /, ""))
          .join("\n");
        if (data !== "") yield data;
      }
      if (done) break;
    }
    const rest = pending
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /, ""))
      .join("\n");
    if (rest !== "") yield rest;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function messageOf(response: Response, apiKey: string | null): Promise<string> {
  const text = await response.text().catch(() => "");
  try {
    const parsed: unknown = JSON.parse(text);
    const message = typeof parsed === "object" && parsed !== null ? (parsed as { error?: { message?: unknown } }).error?.message : undefined;
    if (typeof message === "string" && message !== "") return redact(message, apiKey);
  } catch {
    // Not JSON: a proxy's page, say. A short piece of it is still better than nothing.
  }
  return redact(text.replace(/\s+/g, " ").trim().slice(0, 200), apiKey);
}

export function createOpenRouter(options: OpenRouterOptions): OpenRouter & ServiceEndpoints {
  const env = options.env ?? process.env;
  const doFetch = options.fetch ?? fetch;
  const file = join(options.dataDir, "openrouter.json");
  // Only this process writes the file, so what is in memory is what is on disk: `model` can answer without waiting for a read.
  let saved = readSaved(file);
  // Changes go one at a time, each from what the one before it saved, so two made at once are both kept.
  let changing: Promise<unknown> = Promise.resolve();
  const gate = createGate(MAX_CONCURRENT);
  const now = options.now ?? Date.now;
  const retryDelays = options.retryDelaysMs ?? RETRY_DELAYS_MS;
  const testTimeoutMs = options.testTimeoutMs ?? TEST_TIMEOUT_MS;
  // Each reader's requests today are kept in <dataDir>/openrouter-usage.json, so a restart does not give anyone a fresh day.
  // What was kept for an earlier day is dropped by the first look at today.
  // SHORTCUT: one server counts for the data folder; two sharing it each count alone and the last write wins. Count in a
  // shared store if a second server is ever pointed at one folder.
  const usageFile = join(options.dataDir, "openrouter-usage.json");
  const usage = readUsage(usageFile);
  const today = (): Usage => {
    const date = new Date(now()).toISOString().slice(0, 10);
    if (date !== usage.day) {
      usage.day = date;
      usage.counts.clear();
      usage.models.clear();
    }
    return usage;
  };
  const modelsOfDay = ({ models }: Usage): Record<string, Record<string, number>> =>
    Object.fromEntries([...models].map(([reader, counts]) => [reader, Object.fromEntries(counts)]));
  // Writes go one at a time, so a slow disk cannot let an older count land last. They never wait on a request: the count in
  // memory is what admit() goes by.
  let writing = Promise.resolve();
  let waiting = false;
  const persist = (): void => {
    // A write already waiting for its turn will carry this count too.
    if (waiting) return;
    waiting = true;
    writing = writing.then(async () => {
      waiting = false;
      const { day, counts, models } = usage;
      const body = `${JSON.stringify({ day, counts: Object.fromEntries(counts), ...(models.size > 0 && { models: modelsOfDay(usage) }) })}\n`;
      try {
        await mkdir(options.dataDir, { recursive: true });
        await writeFileAtomic(usageFile, body);
      } catch (error) {
        console.warn(`DeepRead could not save today's count of API model requests: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  };
  // A list of models is kept for the address it came from: another service has other models.
  const listings = new Map<string, { at: number; models: OpenRouterModel[] }>();
  // The models that refused max_tokens, by address and name, so only the first question to each is sent twice.
  const wantCompletionTokens = new Set<string>();

  const usualNow = (): Resolved => usualService(saved, env);

  /** Every service in the order of the admin page, as reachedModels asks for them. */
  const servicesNow = (): Service[] =>
    serviceIds(saved, env).flatMap((id) => {
      const settings = serviceById(saved, env, id);
      return settings ? [{ id, canAnswer: canAnswer(settings), models: modelsOf(saved, env, id), settings }] : [];
    });

  /** Anthropic's SDK at the origin of the saved address (it adds /v1 itself), through the same fetch as everything else. */
  const anthropicClient = ({ apiKey, baseUrl }: { apiKey: string | null; baseUrl: string }): Anthropic =>
    new Anthropic({ apiKey: apiKey ?? "", baseURL: new URL(baseUrl).origin, fetch: doFetch, maxRetries: 2 });

  /** An Anthropic SDK error in the words the reader and the admin see elsewhere on this helper. */
  function anthropicFailure(error: unknown, request: LlmRequest, timeout: AbortSignal, config: Resolved): LlmError {
    if (error instanceof LlmError) return error;
    if (request.signal?.aborted || error instanceof Anthropic.APIUserAbortError) {
      return timeout.aborted ? new LlmError("timeout", "The AI took too long to answer. Please try again.") : new LlmError("aborted", "The request was cancelled.");
    }
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      return new LlmError("not_logged_in", "The API key was refused. The admin can replace it on the admin page.", HELPER_DOWN);
    }
    if (error instanceof Anthropic.RateLimitError) return new LlmError("failed", "The API is busy or its rate limit was reached. Please try again in a moment.", NO_ANSWER_NOW);
    if (error instanceof Anthropic.APIError && error.status !== undefined) {
      const detail = redact(error.message, config.apiKey);
      if (/credit/i.test(detail)) return new LlmError("failed", "The API account is out of credit. The admin can add credit in the Anthropic Console, or choose another model.", HELPER_DOWN);
      if ((error.status === 400 || error.status === 404) && /model/i.test(detail)) {
        return new LlmError("failed", `The API does not know the model ${config.model}. The admin can choose another on the admin page.`, HELPER_DOWN);
      }
      return new LlmError("failed", `The API could not answer (HTTP ${error.status}): ${detail}`, NO_ANSWER_NOW);
    }
    return failure(error, request, timeout, false);
  }

  /** One answer from Claude through the Messages API, streamed a piece of text at a time. Thinking is kept short and never shown. */
  async function* anthropicAnswer(request: LlmRequest, config: Resolved, timeout: AbortSignal, signal: AbortSignal): AsyncGenerator<string, void, undefined> {
    const model = config.model ?? "";
    let wrote = false;
    try {
      const stream = anthropicClient(config).beta.messages.stream(
        {
          model,
          max_tokens: (request.maxTokens ?? MAX_TOKENS[request.task]) + ANTHROPIC_THINKING_ROOM,
          system: request.system,
          messages: [{ role: "user", content: request.user }],
          // As the command-line helpers switch thinking off for speed: the shortest a model that always thinks can do.
          ...(TAKES_EFFORT.test(model) && { output_config: { effort: "low" as const } }),
          // A safety decline is answered by another model in the same call instead of ending the reader's question.
          ...(TAKES_FALLBACK.test(model) && { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
        },
        { signal },
      );
      for await (const event of stream) {
        if (event.type === "content_block_delta" && event.delta.type === "text_delta" && event.delta.text !== "") {
          wrote = true;
          yield event.delta.text;
        } else if (event.type === "message_delta" && event.delta.stop_reason === "refusal" && !wrote) {
          throw new LlmError("failed", "The model declined to answer this. Try other words, or ask about another passage.");
        }
      }
    } catch (error) {
      throw anthropicFailure(error, request, timeout, config);
    }
    if (!wrote) throw new LlmError("failed", "The AI helper ended without giving an answer. Please try again.");
  }

  async function describe(): Promise<OpenRouterView> {
    const { apiKey, keySource, model, modelSource, baseUrl, baseUrlSource } = mainService(saved, env);
    const usual = usualPick(saved, env);
    return {
      keySet: apiKey !== null,
      keySource,
      keyHint: apiKey ? apiKey.slice(-4) : null,
      model,
      modelSource,
      dailyLimit: dailyLimitOf(saved, env),
      usedToday: Object.fromEntries(today().counts),
      modelsToday: modelsOfDay(today()),
      baseUrl,
      baseUrlSource,
      services: servicesNow().map(({ id, canAnswer, models, settings }) => {
        const { name, apiKey: key } = settings;
        return { id, name, baseUrl: settings.baseUrl, keySet: key !== null, keySource: settings.keySource, keyHint: key ? key.slice(-4) : null, canAnswer, models };
      }),
      usual: usual && pickId(usual),
      usualName: usual && nameOf(usual),
    };
  }

  const nameOf = ({ service, model }: Pick): string => modelsOf(saved, env, service).find((one) => one.id === model)?.name ?? plainModelName(model);

  async function listModels(config: Resolved): Promise<OpenRouterModel[]> {
    const { baseUrl, apiKey, isOpenRouter } = config;
    const listing = listings.get(baseUrl);
    if (listing && Date.now() - listing.at < MODELS_KEPT_MS) return listing.models;
    try {
      if (config.isAnthropic) {
        // Anthropic's list wants its own headers and has no prices, so it comes through the SDK.
        const found: OpenRouterModel[] = [];
        // The same time limit as the other services' lists: without one, the SDK waits ten minutes, three times over.
        for await (const model of anthropicClient(config).models.list({}, { signal: AbortSignal.timeout(LIST_TIMEOUT_MS) })) {
          found.push({ id: model.id, name: model.display_name, free: false, promptPerMillion: null, completionPerMillion: null });
        }
        listings.set(baseUrl, { at: Date.now(), models: found });
        return found;
      }
      // OpenRouter's list is public, so no key goes with the request; other services may want one even for this.
      const headers: Record<string, string> = { Accept: "application/json", ...(apiKey !== null && !isOpenRouter && { Authorization: `Bearer ${apiKey}` }) };
      const response = await doFetch(`${baseUrl}/models`, { headers, signal: AbortSignal.timeout(LIST_TIMEOUT_MS) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = (await response.json()) as { data?: Array<Record<string, unknown>> };
      const price = (value: unknown): number | null => {
        const perToken = Number(value);
        return Number.isFinite(perToken) && perToken >= 0 ? Number((perToken * 1e6).toFixed(4)) : null;
      };
      const found = (body.data ?? [])
        .filter((model) => typeof model.id === "string")
        .map((model): OpenRouterModel => {
          const pricing = (model.pricing ?? {}) as Record<string, unknown>;
          const promptPerMillion = price(pricing.prompt);
          const completionPerMillion = price(pricing.completion);
          return {
            id: String(model.id),
            // A name of nothing but spaces is no name: the id stands in for it, as for a model listed without one.
            name: typeof model.name === "string" && model.name.trim() !== "" ? model.name : String(model.id),
            free: promptPerMillion === 0 && completionPerMillion === 0,
            promptPerMillion,
            completionPerMillion,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
      listings.set(baseUrl, { at: Date.now(), models: found });
      return found;
    } catch (error) {
      // An old list is better than none when the service cannot be reached for a moment.
      if (listing) return listing.models;
      const what = isOpenRouter ? "OpenRouter models" : `models from ${serviceLabel(config)}`;
      throw new OpenRouterError("models_unavailable", `The list of ${what} could not be had: ${error instanceof Error ? error.message : "unknown error"}.`);
    }
  }

  /** Saves what `make` turns the present settings into, or keeps them as they were when it or `forget` throws. */
  function change(make: (from: Saved) => Saved | Promise<Saved>, forget: ForgetService): Promise<OpenRouterView> {
    // Null when the service is not there: the main one has an address to fall back on even while it holds nothing.
    const addressIn = (from: Saved, id: string): string | null => (serviceIds(from, env).includes(id) ? (serviceById(from, env, id)?.baseUrl ?? null) : null);
    const done = changing.then(async () => {
      const next = await make(saved);
      // An id is used again ("main" above all), and readers were given the service that stood there, not the next one.
      for (const id of new Set([...serviceIds(saved, env), ...serviceIds(next, env)])) {
        if (addressIn(saved, id) !== addressIn(next, id)) await forget(id);
      }
      await mkdir(options.dataDir, { recursive: true });
      await writeFileAtomic(file, `${JSON.stringify(next)}\n`, 0o600);
      saved = next;
      return describe();
    });
    changing = done.catch(() => {});
    return done;
  }

  function checkedAddress(text: string): string {
    const address = parseBaseUrl(text);
    if (address !== null) return address;
    throw new OpenRouterError(
      "invalid_url",
      "That is not the address of an OpenAI-compatible API. It starts with http:// or https:// and stops before /chat/completions, such as https://api.openai.com/v1.",
    );
  }

  function checkedKey(text: string, { isOpenRouter }: { isOpenRouter: boolean }): string {
    const key = text.trim();
    if ((isOpenRouter ? KEY_SHAPE : OTHER_KEY_SHAPE).test(key)) return key;
    throw new OpenRouterError(
      "invalid_key",
      isOpenRouter
        ? "That is not an OpenRouter API key. It starts with sk-or- and is made by openrouter.ai/keys."
        : "That does not look like an API key. It is one run of letters, digits and symbols, with no spaces.",
    );
  }

  /**
   * The name to show for a model. One the service does not list may be the admin's own, or newer than the list, so it is
   * asked one word: it counts when it answers. A mistyped one is caught here, not at the first question a reader asks.
   * The checker is for the models of one change: it asks for the list once and gives all their tests one time limit, so
   * many typed names on a service that does not answer cannot hold the changes behind this one for long.
   */
  function modelChecker(service: Resolved): (model: string) => Promise<string> {
    let listing: Promise<OpenRouterModel[] | null> | undefined;
    let until: AbortSignal | undefined;
    return async (model) => {
      if (!MODEL_SHAPE.test(model)) {
        throw new OpenRouterError(
          "invalid_model",
          service.isOpenRouter
            ? "That is not a model name. It looks like vendor/model-name, as on openrouter.ai/models."
            : "That is not a model name. It is the name the service gives the model, such as gpt-4o-mini or llama3.2:3b.",
        );
      }
      // A service that answers with no list at all (a proxy, say) has told us nothing about its models.
      listing ??= listModels(service).catch(() => null);
      const listed = await listing;
      const found = listed?.find((one) => one.id === model);
      if (listed && listed.length > 0 && !found) {
        until ??= AbortSignal.timeout(testTimeoutMs);
        const tried = await tryModel({ ...service, model }, until, false);
        if (!tried.ok) throw new OpenRouterError("unknown_model", `${serviceLabel(service)} does not list a model called ${model}, and it did not answer a test. ${tried.message}`);
      }
      // Every answer carries this name into the reader's note, which keeps no answer without one.
      const name = found && found.name !== found.id ? shortModelName(found.name).replace(/\s+/g, " ").trim() : "";
      return (name || plainModelName(model)).slice(0, MAX_ASK_MODEL_NAME_CHARS);
    };
  }

  /** Readers tell the services apart by name, so each has one of its own. */
  function checkedName(text: string, from: Saved, id: string | null): string {
    const name = text.replace(/\s+/g, " ").trim();
    if (name === "" || name.length > MAX_SERVICE_NAME_CHARS) {
      throw new OpenRouterError("invalid_name", `Give the service a name of 1 to ${MAX_SERVICE_NAME_CHARS} characters. Readers see it in Ask.`);
    }
    if (serviceIds(from, env).some((other) => other !== id && serviceById(from, env, other)?.name.toLowerCase() === name.toLowerCase())) {
      throw new OpenRouterError("invalid_name", `There is already a service called ${name}. Give this one another name.`);
    }
    return name;
  }

  /** Throws when the service itself says the key is wrong. Anything else it says, or no answer, is not about the key. */
  async function assertKeyAccepted(service: Resolved): Promise<void> {
    if (service.apiKey === null) {
      if (canAnswer(service)) return;
      throw new OpenRouterError("invalid_key", `${serviceLabel(service)} needs an API key.`);
    }
    let refused = false;
    try {
      if (service.isAnthropic) await anthropicClient(service).models.list({ limit: 1 }, { signal: AbortSignal.timeout(LIST_TIMEOUT_MS) });
      else {
        // OpenRouter lists its models to anyone, so it is asked about the key itself.
        const response = await doFetch(`${service.baseUrl}/${service.isOpenRouter ? "key" : "models"}`, {
          headers: { Accept: "application/json", Authorization: `Bearer ${service.apiKey}` },
          signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
        });
        refused = response.status === 401 || response.status === 403;
        await response.body?.cancel().catch(() => {});
      }
    } catch (error) {
      refused = error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError;
    }
    if (refused) throw new OpenRouterError("invalid_key", `${serviceLabel(service)} refused this key. Copy it again from the service, whole.`);
  }

  function save(patch: OpenRouterPatch, forget: ForgetService): Promise<OpenRouterView> {
    return change(async (from) => {
      const next: Saved = { ...from };
      // The address goes first: the key and the model are judged by the service they will be used at.
      if (patch.baseUrl !== undefined) {
        if (patch.baseUrl === null) delete next.baseUrl;
        else next.baseUrl = checkedAddress(patch.baseUrl);
        if (mainService(next, env).baseUrl !== mainService(from, env).baseUrl) {
          // The models picked from one service mean nothing at another.
          delete next.models;
          // Nor is the key saved for one service sent to another: the new address gets its own, in this change or the next.
          if (patch.apiKey === undefined) delete next.apiKey;
        }
      }
      if (patch.apiKey !== undefined) {
        if (patch.apiKey === null) delete next.apiKey;
        else next.apiKey = checkedKey(patch.apiKey, mainService(next, env));
      }
      if (patch.model !== undefined) {
        if (patch.model === null) {
          const rest = next.models?.filter((one) => one.id !== next.model) ?? [];
          delete next.model;
          delete next.models;
          if (rest.length > 0) next.models = rest;
        } else {
          const model = patch.model.trim();
          const name = await modelChecker(mainService(next, env))(model);
          next.model = model;
          next.models = [{ id: model, name, offered: true }, ...(next.models ?? []).filter((one) => one.id !== model)];
        }
      }
      if (patch.dailyLimit !== undefined) {
        if (patch.dailyLimit === null) delete next.dailyLimit;
        else if (isLimit(patch.dailyLimit)) next.dailyLimit = patch.dailyLimit;
        else throw new OpenRouterError("invalid_limit", `The daily limit is a whole number of requests from 0 to ${MAX_DAILY_LIMIT}; 0 means no limit.`);
      }
      return next;
    }, forget);
  }

  function addService(given: NewApiService, forget: ForgetService): Promise<OpenRouterView> {
    return change(async (from) => {
      if (serviceIds(from, env).length >= MAX_SERVICES) throw new OpenRouterError("too_many", `DeepRead keeps at most ${MAX_SERVICES} services. Take one away first.`);
      const name = checkedName(given.name, from, null);
      const baseUrl = checkedAddress(given.baseUrl);
      const add = (apiKey?: string): { next: Saved; id: string } => {
        const fields = { name, baseUrl, ...(apiKey !== undefined && { apiKey }) };
        // The first service takes the main place, where an older version of DeepRead would look for it.
        if (mainIsBare(from, env)) return { next: { ...from, ...fields }, id: MAIN_SERVICE };
        const id = randomBytes(5).toString("hex");
        return { next: { ...from, services: [...(from.services ?? []), { id, ...fields, models: [] }] }, id };
      };
      const bare = add();
      const service = serviceById(bare.next, env, bare.id) as Resolved;
      const key = given.apiKey === undefined || given.apiKey.trim() === "" ? undefined : checkedKey(given.apiKey, service);
      await assertKeyAccepted({ ...service, apiKey: key ?? null });
      return key === undefined ? bare.next : add(key).next;
    }, forget);
  }

  /** The settings with one service's own fields changed, wherever that service is kept. */
  function withService(from: Saved, id: string, fields: { name?: string; apiKey?: string | null; models?: ApiServiceModel[] }): Saved {
    const { apiKey, ...rest } = fields;
    const merge = <T extends { apiKey?: string }>(service: T): T => {
      const next = { ...service, ...rest, ...(typeof apiKey === "string" && { apiKey }) };
      if (apiKey === null) delete next.apiKey;
      return next;
    };
    return id === MAIN_SERVICE ? merge(from) : { ...from, services: from.services?.map((one) => (one.id === id ? merge(one) : one)) };
  }

  async function changeService(id: string, patch: ApiServicePatch, forget: ForgetService): Promise<OpenRouterView | null> {
    if (!serviceById(saved, env, id)) return null;
    return change(async (from) => {
      let next = from;
      if (patch.name !== undefined) next = withService(next, id, { name: checkedName(patch.name, from, id) });
      if (patch.apiKey !== undefined) {
        const service = mustFind(next, id);
        const apiKey = patch.apiKey === null ? null : checkedKey(patch.apiKey, service);
        if (apiKey !== null) await assertKeyAccepted({ ...service, apiKey });
        next = withService(next, id, { apiKey });
      }
      return patch.models === undefined ? next : withModels(next, id, patch.models);
    }, forget);
  }

  function mustFind(from: Saved, id: string): Resolved {
    const service = serviceById(from, env, id);
    if (!service) throw new OpenRouterError("invalid_name", "That service was taken away a moment ago. Load the page again.");
    return service;
  }

  /** The settings with a service's list of models replaced. New ones are checked against what the service lists. */
  async function withModels(from: Saved, id: string, wanted: { id: string; offered: boolean }[]): Promise<Saved> {
    const service = mustFind(from, id);
    if (wanted.length > MAX_SERVICE_MODELS) throw new OpenRouterError("too_many", `Pick at most ${MAX_SERVICE_MODELS} models from one service.`);
    const known = modelsOf(from, env, id);
    const checked = modelChecker(service);
    const models: ApiServiceModel[] = [];
    for (const one of wanted) {
      if (models.some((model) => model.id === one.id)) continue;
      models.push({ id: one.id, name: known.find((model) => model.id === one.id)?.name ?? (await checked(one.id)), offered: one.offered });
    }
    const usual = usualPick(from, env);
    const has = (model: string): boolean => models.some((one) => one.id === model);
    if (usual?.service === id && !has(usual.model)) {
      throw new OpenRouterError("service_in_use", `${nameOf(usual)} is the usual model. Make another one the usual model first, then take this one away.`);
    }
    const next = withService(from, id, { models });
    if (id === MAIN_SERVICE && service.model !== null && !has(service.model)) {
      if (service.modelSource === "env") throw new OpenRouterError("service_in_use", `${service.model} is set in .env on the server, so it is taken away there.`);
      if (models[0]) next.model = models[0].id;
      else delete next.model;
    }
    // The first model of all has nothing to be a second opinion to: it is the usual one.
    return usual === null && models[0] ? asUsual(next, { service: id, model: models[0].id }) : next;
  }

  /** The settings with `pick` as the usual model. The main service's own model is kept where an older version looks for it. */
  function asUsual(from: Saved, pick: Pick): Saved {
    const next = withService(from, pick.service, { models: modelsOf(from, env, pick.service).map((one) => (one.id === pick.model ? { ...one, offered: true } : one)) });
    if (pick.service === MAIN_SERVICE) {
      delete next.usual;
      next.model = pick.model;
    } else next.usual = pick;
    return next;
  }

  function setUsual(id: string): Promise<OpenRouterView> {
    // The model is one of a service that is there and stays there. Should that ever change, this refuses rather than keep who had it.
    const movesNone: ForgetService = (service) => Promise.reject(new Error(`Choosing the usual model must not move a service, and it moved ${service}.`));
    return change((from) => {
      const pick = parsePick(id);
      const service = pick && serviceById(from, env, pick.service);
      if (!pick || !service || !modelsOf(from, env, pick.service).some((one) => one.id === pick.model)) {
        throw new OpenRouterError("unknown_model", "That model is not on the list any more. Load the page again.");
      }
      if (!canAnswer(service)) throw new OpenRouterError("invalid_key", `${service.name} needs an API key before it can answer.`);
      return asUsual(from, pick);
    }, movesNone);
  }

  async function removeService(id: string, forget: ForgetService): Promise<OpenRouterView | null> {
    if (!serviceById(saved, env, id)) return null;
    return change((from) => {
      const usual = usualPick(from, env);
      if (usual?.service === id && serviceIds(from, env).length > 1) {
        throw new OpenRouterError("service_in_use", `${nameOf(usual)} is the usual model. Make a model of another service the usual one first.`);
      }
      if (id !== MAIN_SERVICE) return { ...from, services: from.services?.filter((one) => one.id !== id) };
      const { apiKey: _key, model: _model, baseUrl: _address, name: _name, models: _models, ...rest } = from;
      if (!mainIsBare(rest, env)) throw new OpenRouterError("service_in_use", "This service is set in .env on the server, so it is taken away there.");
      return rest;
    }, forget);
  }

  function failure(error: unknown, request: LlmRequest, timeout: AbortSignal, isOpenRouter: boolean): LlmError {
    if (error instanceof LlmError) return error;
    if (request.signal?.aborted) return new LlmError("aborted", "The request was cancelled.");
    if (timeout.aborted) return new LlmError("timeout", "The AI took too long to answer. Please try again.");
    return new LlmError(
      "failed",
      isOpenRouter
        ? "The API could not be reached. Check this computer's connection, then try again."
        : "The API could not be reached. Check this computer's connection and the address of the API on the admin page, then try again.",
      NO_ANSWER_NOW,
    );
  }

  async function httpFailure(response: Response, { apiKey, model, isOpenRouter }: Resolved): Promise<LlmError> {
    const detail = await messageOf(response, apiKey);
    switch (response.status) {
      case 401:
      case 403:
        return new LlmError(
          "not_logged_in",
          apiKey === null
            ? "The API asked for a key, and none is set. The admin can set one on the admin page."
            : "The API key was refused. The admin can replace it on the admin page.",
          HELPER_DOWN,
        );
      case 402:
        return new LlmError(
          "failed",
          isOpenRouter
            ? "The API account is out of credit. The admin can add credit at openrouter.ai, or choose a free model."
            : "The API account is out of credit. The admin can add credit with the service, or choose another model.",
          HELPER_DOWN,
        );
      case 429:
        return new LlmError("failed", "The API is busy or its rate limit was reached. Please try again in a moment.", NO_ANSWER_NOW);
      case 400:
      case 404:
        if (/model/i.test(detail)) {
          return new LlmError("failed", `The API does not know the model ${model}. The admin can choose another on the admin page.`, HELPER_DOWN);
        }
    }
    return new LlmError("failed", `The API could not answer (HTTP ${response.status})${detail ? `: ${detail.replace(/[.\s]*$/, ".")}` : "."}`, NO_ANSWER_NOW);
  }

  async function* answer(request: LlmRequest, config: Resolved): AsyncGenerator<string, void, undefined> {
    if (request.signal?.aborted) throw new LlmError("aborted", "The request was cancelled.");
    const { apiKey, model, baseUrl, isOpenRouter, isAnthropic } = config;
    // A service on the admin's own computer may want no key; OpenRouter and Anthropic always do.
    if (!apiKey && (isOpenRouter || isAnthropic)) throw new LlmError("cli_missing", "The API model has no API key yet. The admin sets one on the admin page.", HELPER_DOWN);
    if (!model) throw new LlmError("cli_missing", "The API model has no model chosen yet. The admin chooses one on the admin page.", HELPER_DOWN);

    const timeout = AbortSignal.timeout(TASK_PROFILES[request.task].timeoutMs);
    const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
    if (isAnthropic) {
      yield* anthropicAnswer(request, config, timeout, signal);
      return;
    }
    const maxTokens = request.maxTokens ?? MAX_TOKENS[request.task];
    const modelKey = `${baseUrl} ${model}`;
    const init = (): RequestInit => ({
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        ...(apiKey !== null && { Authorization: `Bearer ${apiKey}` }),
        // How OpenRouter tells apps apart in its rankings; no other service has a use for it.
        ...(isOpenRouter && { "HTTP-Referer": "https://github.com/mrx-arafat/DeepRead", "X-Title": "DeepRead" }),
      },
      body: JSON.stringify({
        model,
        stream: true,
        ...(wantCompletionTokens.has(modelKey) ? { max_completion_tokens: maxTokens + COMPLETION_THINKING_ROOM } : { max_tokens: maxTokens }),
        messages: [
          { role: "system", content: request.system },
          { role: "user", content: request.user },
        ],
        // Measured on Nemotron 3 Super: a reasoning model took about 4 s to the first word of a short answer, and 0.6 s
        // with this, for the same answer at half the cost. OpenRouter's models that cannot switch it off ignore it, but
        // another service may refuse a field it does not know (OpenAI answers 400), so only OpenRouter is sent it.
        ...(isOpenRouter && { reasoning: { enabled: false } }),
      }),
      signal,
    });
    let response: Response | undefined;
    for (let attempt = 0; ; attempt++) {
      try {
        response = await doFetch(`${baseUrl}/chat/completions`, init());
        if (!wantCompletionTokens.has(modelKey) && (await refusesMaxTokens(response))) {
          wantCompletionTokens.add(modelKey);
          response = await doFetch(`${baseUrl}/chat/completions`, init());
        }
      } catch (error) {
        throw failure(error, request, timeout, isOpenRouter);
      }
      const delay = retryDelays[attempt];
      // Only before a word of the answer has come: after that, trying again would say it twice.
      if (response.ok || !RETRY_STATUSES.has(response.status) || delay === undefined) break;
      await response.body?.cancel().catch(() => {});
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, delay);
        signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
      });
      if (signal.aborted) throw failure(signal.reason, request, timeout, isOpenRouter);
    }
    if (!response.ok) throw await httpFailure(response, config);
    if (!response.body) throw new LlmError("failed", "The API answered with nothing. Please try again.", NO_ANSWER_NOW);

    let wrote = false;
    try {
      for await (const data of dataLines(response.body)) {
        if (data === "[DONE]") break;
        let chunk: { error?: { message?: unknown }; choices?: Array<{ delta?: { content?: unknown } }> };
        try {
          chunk = JSON.parse(data) as typeof chunk;
        } catch {
          continue;
        }
        if (chunk.error) {
          const message = typeof chunk.error.message === "string" ? redact(chunk.error.message, apiKey) : "unknown error";
          throw new LlmError("failed", `The API stopped the answer: ${message}`, NO_ANSWER_NOW);
        }
        for (const choice of chunk.choices ?? []) {
          const content = choice.delta?.content;
          // `reasoning` deltas are the model thinking aloud, not the answer, so they are never shown.
          if (typeof content === "string" && content !== "") {
            wrote = true;
            yield content;
          }
        }
      }
    } catch (error) {
      throw failure(error, request, timeout, isOpenRouter);
    }
    if (!wrote) throw new LlmError("failed", "The AI helper ended without giving an answer. Please try again.");
  }

  async function* streamFrom(request: LlmRequest, config: () => Resolved | null): AsyncGenerator<string, void, undefined> {
    const release = await gate.acquire(request.signal);
    try {
      // Looked up only now: the service may have been taken away while the request waited for its turn.
      const service = config();
      if (!service) throw new LlmError("cli_missing", "The AI model you were given is not available right now. Ask the admin.");
      yield* answer(request, service);
    } finally {
      release();
    }
  }

  /** A helper that asks one service for one model. The same model name on another service is another model, so it is another entry in the saved answers. */
  const helperOf = (config: () => Resolved | null): Llm => ({
    streamText: (request) => streamFrom(request, config),
    model: () => {
      const service = config();
      return service ? `${service.isOpenRouter ? "openrouter" : hostOf(service.baseUrl)}:${service.model ?? "unset"}` : "none";
    },
  });

  const answererOf = ({ id, service, model }: ReachedModel<Service>): AskAnswerer => ({ id, name: model.name, service: service.settings.name });
  const configOf = (one: ReachedModel<Service> | null | undefined): Resolved | null => (one ? { ...one.service.settings, model: one.model.id } : null);

  const everyModel = (): ReachedModel<Service>[] =>
    servicesNow()
      .filter((service) => service.canAnswer)
      .flatMap((service) => service.models.map((model) => ({ id: pickId({ service: service.id, model: model.id }), service, model })));

  const toAskModel = (one: ReachedModel<Service>): AskModel => {
    const maker = makerOf(one.model.id);
    return { ...answererOf(one), ...(maker !== undefined && { maker }) };
  };

  function model(id: string): Llm | null {
    const find = () => everyModel().find((one) => one.id === id);
    return find() ? helperOf(() => configOf(find())) : null;
  }

  function within(reach: ServiceReach): ApiScope {
    const reached = () => {
      const usual = usualPick(saved, env);
      return reachedModels(servicesNow(), usual && pickId(usual), reach);
    };
    const find = (id: string) => reached().models.find((one) => one.id === id);
    return {
      offered() {
        const { usual, models } = reached();
        if (!usual) return null;
        return {
          usual: usual.id,
          models: models.map(toAskModel),
        };
      },
      usual() {
        const { usual } = reached();
        return usual && answererOf(usual);
      },
      pick(id) {
        const chosen = find(id);
        if (!chosen) throw new LlmError("cli_missing", "That model is not one you can pick. Choose another one.");
        return { helper: helperOf(() => configOf(find(id))), by: answererOf(chosen) };
      },
      // The admin and a library without profiles are told what the usual model still needs, such as its key.
      helper: helperOf(reach === "all" ? usualNow : () => configOf(reached().usual)),
    };
  }

  function admit(reader: string, { limit, model }: { limit?: number; model?: string } = {}): void {
    const dailyLimit = limit ?? dailyLimitOf(saved, env);
    const { counts, models } = today();
    const used = counts.get(reader) ?? 0;
    if (dailyLimit > 0 && used >= dailyLimit) {
      throw new LlmError(
        "limit",
        `You have used today's ${dailyLimit} ${dailyLimit === 1 ? "request" : "requests"} of the admin's API model. It starts again tomorrow, or ask the admin for more.`,
      );
    }
    counts.set(reader, used + 1);
    if (model !== undefined) {
      const byModel = models.get(reader) ?? new Map<string, number>();
      models.set(reader, byModel.set(model, (byModel.get(model) ?? 0) + 1));
    }
    persist();
  }

  const balances = new Map<string, { at: number; value: { used: number; limit: number | null } | null }>();

  /** What the key has spent and may spend, from OpenRouter; null when it cannot say. Other services have no such question. */
  async function askBalance(apiKey: string): Promise<{ used: number; limit: number | null } | null> {
    try {
      const response = await doFetch(`${OPENROUTER_BASE_URL}/key`, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(10_000) });
      if (!response.ok) return null;
      const data = ((await response.json()) as { data?: { usage?: unknown; limit?: unknown } }).data;
      if (typeof data?.usage !== "number") return null;
      return { used: data.usage, limit: typeof data.limit === "number" ? data.limit : null };
    } catch {
      return null;
    }
  }

  async function balance(id?: string): Promise<{ used: number; limit: number | null } | null> {
    const service = id === undefined ? usualNow() : serviceById(saved, env, id);
    if (!service?.apiKey || !service.isOpenRouter) return null;
    // The admin page asks whenever it opens or refreshes, and the answer hardly changes in a minute.
    const kept = balances.get(service.apiKey);
    if (kept && now() - kept.at < 60_000) return kept.value;
    const value = await askBalance(service.apiKey);
    balances.set(service.apiKey, { at: now(), value });
    return value;
  }

  async function test(id?: string): Promise<OpenRouterTest> {
    const chosen = id === undefined ? null : parsePick(id);
    const service = chosen ? serviceById(saved, env, chosen.service) : usualNow();
    if (!service || (id !== undefined && !chosen)) return { ok: false, message: "That model is not on the list any more. Load the page again." };
    return tryModel(chosen ? { ...service, model: chosen.model } : service);
  }

  /**
   * Asks a model for one word, to see whether it answers. `until` is the time it has, which the tests of one change
   * share; the balance is for the admin who asked for the test, not for a change that only needs to know it answers.
   */
  async function tryModel(config: Resolved, until: AbortSignal = AbortSignal.timeout(testTimeoutMs), withBalance = true): Promise<OpenRouterTest> {
    const started = Date.now();
    try {
      let text = "";
      const request: LlmRequest = { task: "word", system: "Reply with the single word: ready", user: "Are you ready?", maxTokens: 24, signal: until };
      for await (const piece of streamFrom(request, () => config)) text += piece;
      if (text.trim() === "") return { ok: false, message: "The model answered with nothing." };
      const ms = Date.now() - started;
      const left = withBalance && config.apiKey && config.isOpenRouter ? await askBalance(config.apiKey) : null;
      return { ok: true, model: config.model ?? "", ms, ...(left && { balance: left }) };
    } catch (error) {
      // The time limit is the test's own: "the request was cancelled" would tell the admin of a cancelling nobody did.
      if (until.aborted) return { ok: false, message: `The model did not answer within ${Math.round(testTimeoutMs / 1000)} seconds.` };
      return { ok: false, message: error instanceof LlmError ? error.message : "The test could not be run." };
    }
  }

  return {
    endpoint: ({ service, model }) => {
      const found = servicesNow().find((one) => one.id === service);
      if (!found?.canAnswer || !found.models.some((one) => one.id === model)) return null;
      const { apiKey, baseUrl, isAnthropic } = found.settings;
      // Claude is asked at the origin, as anthropicClient does.
      return isAnthropic ? { baseUrl: new URL(baseUrl).origin, apiKey, kind: "anthropic", model } : { baseUrl, apiKey, kind: "openai", model };
    },
    whileSettled: (work) => {
      const done = changing.then(work);
      changing = done.catch(() => {});
      return done;
    },
    within,
    shareable: () => within(serviceIds(saved, env)).usual() !== null,
    describe,
    available: async () => {
      const service = usualNow();
      return service.model !== null && canAnswer(service);
    },
    save,
    addService,
    changeService,
    removeService,
    setUsual,
    every: () => everyModel().map(toAskModel),
    model,
    models: async (id) => {
      const service = id === undefined ? usualNow() : serviceById(saved, env, id);
      if (!service) throw new OpenRouterError("models_unavailable", "That service is not there any more. Load the page again.");
      return listModels(service);
    },
    test,
    admit,
    balance,
  };
}
