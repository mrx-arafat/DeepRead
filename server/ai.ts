// Which AI helper answers: the one chosen under Aa, else the first that can (AI_PROVIDERS order). The command-line tools
// come first because they need nothing from the admin; OpenRouter is last, so it is the fallback for readers whose computer
// has none, and the admin can make it the helper outright.
// Reading, listening and the quick word translation all work without any; only explanations need one.
import { execFile } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { AI_PROVIDERS, isAiProviderId, type AiProviderId, type AiStatus, type AskAnswerer, type AskModels, type ServiceReach, type TranslatorChoice } from "../shared/types.ts";
import { parsePick } from "./api-services.ts";
import { writeFileAtomic } from "./atomic-write.ts";
import { CLAUDE_MODELS, createClaudeLlm, createCodexLlm, HELPER_DOWN, helperEnv, LlmError } from "./llm.ts";
import type { ClaudeModel, CliLlm, Llm, LlmRequest } from "./llm.ts";
import type { ApiScope, OpenRouter } from "./openrouter.ts";

type CliId = Exclude<AiProviderId, "openrouter">;

const BINS: Record<CliId, string> = { claude: "claude", codex: "codex" };
/** How long a look at what is installed holds. Starting a program per question would let one reader keep the server busy. */
const LOOK_HOLDS_MS = 30_000;
const IDS = Object.keys(AI_PROVIDERS) as AiProviderId[];
const CLAUDE_IDS = Object.keys(CLAUDE_MODELS) as ClaudeModel[];
/** What the tools on the server are listed under. */
const ON_SERVER = "On this server";

export const NO_AI_MESSAGE =
  "DeepRead needs an AI helper to explain the book: Claude Code or Codex on this computer, or the admin's API model. Install one and sign in, then pick it under Aa.";

/** What one reader may use. With profiles that is what the admin gave them; the admin's own profile and a library without profiles use anything that works. */
export type AiAccess = {
  allowed: readonly AiProviderId[] | "all";
  /** What the admin shares with the reader of the API services (ServiceReach). Left out, nothing: only `allowed: "all"` reaches every one. */
  services?: readonly string[];
  /** The reader's own pick among the helpers they may use. */
  choice?: AiProviderId | null;
  /** The helpers the reader has asked the admin for. */
  requested?: readonly AiProviderId[];
  /** Who is reading, so the API model can count their requests against their day. */
  reader?: string;
  /** The most requests of the API model they may make in a day, where the admin gave them a limit of their own; 0 for none. */
  dailyLimit?: number;
  /** A model picked for one question (an id of AskModels), instead of the reader's helper. */
  model?: string;
};

/** The admin, and the one reader of a library without profiles. */
const ANYTHING: AiAccess = { allowed: "all" };

/** The one place that says what an access reaches of the API services. */
function reachOf({ allowed, services }: AiAccess): ServiceReach {
  if (allowed === "all") return "all";
  return allowed.includes("openrouter") ? (services ?? []) : [];
}

export type Ai = Llm & {
  /** Looks again at what is installed. */
  status(): Promise<AiStatus>;
  /** Looks, unless a look in the last half minute still holds: before a request works out which helper answers it. */
  ensureStatus(): Promise<void>;
  /** The helpers as one reader sees them: each with whether it can answer, whether it is theirs, and whether they asked for it. */
  statusFor(access: AiAccess): Promise<AiStatus>;
  /** A helper that answers for one reader, with only what they may use. Call ensureStatus first, so it knows what can answer. */
  for(access: AiAccess): Llm;
  /** Which model answers one reader, or everyone, by the name its answers carry. Throws LlmError for a pick they may not have. */
  answerer(access?: AiAccess): AskAnswerer | null;
  /** Every AI the admin may have books translated by: the tools on this server, then each model of each API service. Call ensureStatus first. */
  translators(): TranslatorChoice[];
  /**
   * What translates books, on the admin's word: the first of `picks` (ids of `translators`) that is there, else the helper
   * that answers everyone; null when nothing can. Looked up again at each request, as the admin may have taken one away.
   * Whether this reader may have anything translated by AI is not decided here. Their requests count against their day as ever.
   */
  translator(picks: readonly string[], access: AiAccess): Llm | null;
  /** Answers with `id` from now on, and remembers it. Throws LlmError if it is not installed. */
  choose(id: AiProviderId): Promise<AiStatus>;
  close(): void;
};

/** An AI that translates books. */
type Translator = { helper: Llm; paid: { model: string | undefined } | null };

export type AiOptions = {
  /** Where the reader's choice is kept (settings.json). */
  dataDir: string;
  /** Whether a tool's command is on this computer. */
  installed?: (bin: string) => Promise<boolean>;
  create?: (id: CliId) => CliLlm;
  /** The clock, for tests of how long a look holds. */
  now?: () => number;
  /** The admin's API services: each reader is answered by those shared with them, and by no other. */
  openrouter?: OpenRouter;
};

function onPath(bin: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(bin, ["--version"], { timeout: 10_000, env: helperEnv() }, (error) => resolve(!error));
  });
}

const CREATE: Record<CliId, (dataDir: string) => CliLlm> = {
  claude: () => createClaudeLlm(),
  codex: (dataDir) => createCodexLlm({ home: join(dataDir, "codex-home") }),
};

export { isAiProviderId };

export function createAi(options: AiOptions): Ai {
  const installed = options.installed ?? onPath;
  const create = options.create ?? ((id: CliId) => CREATE[id](options.dataDir));
  const settingsFile = join(options.dataDir, "settings.json");
  const llms = new Map<CliId, CliLlm>();
  let active: AiProviderId | null = null;
  // What could answer when status() last looked: `for` names the model of a request by it, without waiting for a look.
  const available = new Map<AiProviderId, boolean>();
  const now = options.now ?? Date.now;
  let lookedAt = Number.NEGATIVE_INFINITY;
  let looking: Promise<AiStatus> | null = null;
  let lastProviders: AiStatus["providers"] = [];

  /** The API model as this access has it: every way to it goes through here. */
  const apiFor = (access: AiAccess): ApiScope | undefined => options.openrouter?.within(reachOf(access));

  const llmFor = (id: AiProviderId, access: AiAccess): Llm => {
    if (id === "openrouter") {
      const api = apiFor(access);
      if (!api) throw new LlmError("cli_missing", NO_AI_MESSAGE, HELPER_DOWN);
      return api.helper;
    }
    let llm = llms.get(id);
    if (!llm) {
      llm = create(id);
      llms.set(id, llm);
    }
    return llm;
  };

  /** Counts a request of the API model against the reader's day, before it is made: it costs the admin money. Their own are not counted. */
  function count({ allowed, reader, dailyLimit }: AiAccess, model: string | undefined): void {
    if (allowed === "all" || !reader) return;
    options.openrouter?.admit(reader, { ...(dailyLimit !== undefined && { limit: dailyLimit }), ...(model !== undefined && { model }) });
  }

  const openrouterReady = async (): Promise<boolean> => (await options.openrouter?.available()) ?? false;

  async function readSettings(): Promise<Record<string, unknown>> {
    try {
      const parsed: unknown = JSON.parse(await readFile(settingsFile, "utf8"));
      return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  /** Looks now, and shares the look with whoever asks while it is under way. */
  function status(): Promise<AiStatus> {
    looking ??= look().finally(() => {
      looking = null;
    });
    return looking;
  }

  async function look(): Promise<AiStatus> {
    const [found, ready, view] = await Promise.all([
      Promise.all(IDS.map((id) => (id === "openrouter" ? Promise.resolve(false) : installed(BINS[id])))),
      openrouterReady(),
      options.openrouter?.describe(),
    ]);
    const providers = IDS.map((id, at) => {
      if (id !== "openrouter") return { id, name: AI_PROVIDERS[id], installed: found[at] ?? false };
      const detail = ready ? (parsePick(view?.usual ?? "")?.model ?? view?.model) : view?.keySet ? "needs a model" : "needs an API key";
      return { id, name: AI_PROVIDERS[id], installed: ready, ...(detail && { detail }) };
    });
    for (const provider of providers) available.set(provider.id, provider.installed);
    lastProviders = providers;
    lookedAt = now();
    const saved = (await readSettings()).ai;
    const usable = providers.filter((provider) => provider.installed);
    active = usable.find((provider) => provider.id === saved)?.id ?? usable[0]?.id ?? null;
    return { active, providers, ...askModels(active, ANYTHING) };
  }

  /** What there is to choose between in Ask: the helper that answers anyway, then the models on offer in the services of this access. */
  function askModels(id: AiProviderId | null, access: AiAccess): { ask?: AskModels } {
    const offered = apiFor(access)?.offered();
    if (!id || !offered) return {};
    const ask = id === "openrouter" ? offered : { usual: id, models: [{ id, name: AI_PROVIDERS[id] }, ...offered.models] };
    return ask.models.length > 1 ? { ask } : {};
  }

  /** The picked model, if this reader may use the API model at all and it is of a service they have. */
  function picked(access: AiAccess, model: string): { helper: Llm; by: AskAnswerer } {
    const api = apiFor(access);
    if (!api) throw new LlmError("cli_missing", NO_AI_MESSAGE, HELPER_DOWN);
    if (access.allowed !== "all" && !access.allowed.includes("openrouter")) {
      throw new LlmError("cli_missing", "You do not have this AI helper yet. Ask the admin for it under Aa.");
    }
    return api.pick(model);
  }

  function answerer(access?: AiAccess): AskAnswerer | null {
    if (access?.model !== undefined) return picked(access, access.model).by;
    const id = access ? pickFor(access) : active;
    if (id === "openrouter") return apiFor(access ?? ANYTHING)?.usual() ?? null;
    return id && { id, name: AI_PROVIDERS[id] };
  }

  function translators(): TranslatorChoice[] {
    const claude: TranslatorChoice[] = available.get("claude")
      ? CLAUDE_IDS.map((id) => ({ id: `claude/${id}`, name: `${AI_PROVIDERS.claude} (${CLAUDE_MODELS[id]})`, group: ON_SERVER, ready: true }))
      : [{ id: "claude", name: AI_PROVIDERS.claude, group: ON_SERVER, ready: false }];
    const codex: TranslatorChoice = { id: "codex", name: AI_PROVIDERS.codex, group: ON_SERVER, ready: available.get("codex") === true };
    const models = options.openrouter?.every() ?? [];
    return [...claude, codex, ...models.map((one) => ({ id: one.id, name: one.name, group: one.service ?? AI_PROVIDERS.openrouter, ready: true }))];
  }

  /** The translator with this id, while it is there. `paid` is the model of the API services it asks, whose every request costs the admin money; null for a tool. */
  function translatorBy(id: string): Translator | null {
    if (id === "codex") return available.get("codex") ? { helper: llmFor("codex", ANYTHING), paid: null } : null;
    const claudeModel = CLAUDE_IDS.find((one) => id === `claude/${one}`);
    if (claudeModel) {
      if (!available.get("claude")) return null;
      const claude = llmFor("claude", ANYTHING);
      return { helper: { streamText: (request) => claude.streamText({ ...request, claudeModel }), model: () => claudeModel }, paid: null };
    }
    const helper = options.openrouter?.model(id);
    return helper ? { helper, paid: { model: id } } : null;
  }

  function translator(picks: readonly string[], access: AiAccess): Llm | null {
    const chosen = (): Translator | null => {
      for (const id of picks) {
        const found = translatorBy(id);
        if (found) return found;
      }
      return active ? { helper: everyones, paid: active === "openrouter" ? { model: apiFor(ANYTHING)?.usual()?.id } : null } : null;
    };
    if (!chosen()) return null;
    return {
      async *streamText(request) {
        const found = chosen();
        if (found?.paid) count(access, found.paid.model);
        yield* (found?.helper ?? everyones).streamText(request);
      },
      model: (task) => (chosen()?.helper ?? everyones).model(task),
    };
  }

  async function choose(id: AiProviderId): Promise<AiStatus> {
    if (id === "openrouter") {
      if (!(await openrouterReady())) {
        throw new LlmError("cli_missing", "The API model needs an API key and a model first. The admin sets them on the admin page.", HELPER_DOWN);
      }
    } else if (!(await installed(BINS[id]))) {
      throw new LlmError("cli_missing", `${AI_PROVIDERS[id]} is not installed on this computer. Install it and sign in first.`, HELPER_DOWN);
    }
    await mkdir(options.dataDir, { recursive: true });
    await writeFileAtomic(settingsFile, `${JSON.stringify({ ...(await readSettings()), ai: id }, null, 2)}\n`);
    return status();
  }

  /** Whether a helper this access has can answer. A reader's API model is that of their own services, whatever the usual one can do. */
  function canAnswerFor(id: AiProviderId, access: AiAccess): boolean {
    if (id === "openrouter" && access.allowed !== "all") return (apiFor(access)?.usual() ?? null) !== null;
    return available.get(id) === true;
  }

  /** The helper that answers a reader: their pick if it is theirs and can answer, else the first of theirs that can. */
  function pickFor(access: AiAccess): AiProviderId | null {
    const usable = IDS.filter((id) => (access.allowed === "all" || access.allowed.includes(id)) && canAnswerFor(id, access));
    return access.choice && usable.includes(access.choice) ? access.choice : (usable[0] ?? null);
  }

  function noHelperFor(access: AiAccess): LlmError {
    if (access.allowed === "all") return new LlmError("cli_missing", NO_AI_MESSAGE, HELPER_DOWN);
    if (access.allowed.length === 0) {
      return new LlmError("cli_missing", "You do not have an AI helper yet. Open Aa and ask the admin for one: it is the admin who decides who may use which.");
    }
    return new LlmError("cli_missing", "The AI helper the admin gave you is not available right now. Ask the admin.");
  }

  async function ensureStatus(): Promise<void> {
    if (now() - lookedAt >= LOOK_HOLDS_MS) await status();
  }

  async function statusFor(access: AiAccess): Promise<AiStatus> {
    await ensureStatus();
    return {
      active: pickFor(access),
      ...askModels(pickFor(access), access),
      providers: lastProviders.map((provider) => {
        const allowed = access.allowed === "all" || access.allowed.includes(provider.id);
        const mine = { allowed, requested: access.requested?.includes(provider.id) ?? false };
        if (provider.id !== "openrouter" || access.allowed === "all") return { ...provider, ...mine };
        // A reader is told of the model that answers them and never of the one the admin uses. While the API model is not
        // theirs they see only whether there is one to ask for.
        const { detail: _admins, ...row } = provider;
        if (!allowed) return { ...row, installed: options.openrouter?.shareable() ?? false, ...mine };
        const model = parsePick(apiFor(access)?.usual()?.id ?? "")?.model;
        return { ...row, installed: canAnswerFor(provider.id, access), ...(model !== undefined && { detail: model }), ...mine };
      }),
    };
  }

  function forReader(access: AiAccess): Llm {
    return {
      async *streamText(request) {
        // A reader the admin gave nothing is told so at once: no look at the computer is worth making for them.
        if (access.allowed !== "all" && access.allowed.length === 0) throw noHelperFor(access);
        if (access.model !== undefined) {
          const { helper, by } = picked(access, access.model);
          count(access, by.id);
          yield* helper.streamText(request);
          return;
        }
        let id = pickFor(access);
        if (!id) {
          // One may have been installed, or the admin may have set the key, since the last look.
          await ensureStatus();
          id = pickFor(access);
        }
        if (!id) throw noHelperFor(access);
        if (id === "openrouter") count(access, apiFor(access)?.usual()?.id);
        yield* llmFor(id, access).streamText(request);
      },
      model(task) {
        const id = pickFor(access);
        return id ? llmFor(id, access).model(task) : "none";
      },
    };
  }

  async function* streamText(request: LlmRequest): AsyncGenerator<string, void, undefined> {
    // One may have been installed since DeepRead started, or OpenRouter given a key; and OpenRouter may have lost its key.
    if (!active || (active === "openrouter" && !(await openrouterReady()))) await status();
    if (!active) throw new LlmError("cli_missing", NO_AI_MESSAGE, HELPER_DOWN);
    yield* llmFor(active, ANYTHING).streamText(request);
  }

  /** The helper that answers for everyone: the admin's, and the one reader's of a library without profiles. */
  const everyones: Llm = { streamText, model: (task) => (active ? llmFor(active, ANYTHING).model(task) : "none") };

  return {
    ...everyones,
    status,
    ensureStatus,
    statusFor,
    for: forReader,
    answerer,
    translators,
    translator,
    choose,
    close() {
      for (const llm of llms.values()) llm.close();
    },
  };
}
