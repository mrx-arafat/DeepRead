// Model access through an AI command-line tool the reader already has (Claude Code or Codex), run headless with
// their own sign-in - no API key involved. Each tool runs without any tools of its own, so text in a book cannot
// make it touch the computer, and in an empty directory, so no project instructions are picked up.
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readlink, rename, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import type { Writable } from "node:stream";
import { parseStreamLine } from "./claude-stream.ts";
import type { StreamEvent } from "./claude-stream.ts";
import { parseCodexLine } from "./codex-stream.ts";

export type LlmTask = "word" | "explain" | "preview" | "recap" | "quiz" | "closing" | "reminder" | "ask" | "search" | "translate" | "style";

/**
 * The one place that decides which Claude model answers what, how hard it thinks, and how long any tool gets.
 * Everything goes to Sonnet. Haiku is about twice as fast, but on passages it invented events and wrote
 * broken Bangla, and on words it gave the term of the wrong field ("induction" as the physics আবেশ instead of
 * the logic আরোহ, in every run) and unnatural examples. The reader trusts the Bangla line most.
 *
 * `effort` is Claude Code's effort level, which decides how long Sonnet thinks before it writes. Every task sets
 * its own: left unset, the CLI takes the reader's own Claude Code setting from the environment, and at xhigh
 * Sonnet thought for 4-8 s before the first word of a note and 3-10 s before the Bangla line of a word.
 * Measured on Chapter I of The Problems of Philosophy, as time to the first word:
 * - word: at high it answers an everyday word at once (about 1.2 s) and still thinks over a term of the book's
 *   subject, which the word prompt asks it to.
 * - explain, ask, preview, recap: at medium the first word came in 1.0-1.8 s every time (high 1.5-7.8 s, xhigh
 *   3.9-8.5 s), and the notes, their Bangla and their "Deeper meaning" were as correct as at xhigh.
 * - search: a dozen words to search a long book for, named before a question about it is answered (ask.ts). The
 *   reader waits for them before the first word of the answer, so the call gets a short time of its own: when it runs
 *   out, the words of the question are searched for instead. Measured on 16 questions about Moby-Dick, in English and
 *   in Bangla: the words came whole in 1.1-2.4 s (half of them within 1.2 s), so 6 s is more than twice the slowest.
 * - quiz: it arrives whole, in 9-11 s at medium or at high (19 s at xhigh), so it keeps high's extra thought
 *   for its answer key.
 * - closing: one or two sentences that arrive whole, after the chapter is read. It is not measured yet: it takes
 *   medium like recap, which also reads the whole chapter and writes a few careful lines.
 * - reminder: two or three sentences on the last pages read, which arrive whole because each is checked against the book.
 *   Not measured either, and medium for the same reason.
 * - translate: a few paragraphs of a chapter in the reader's language, which arrive whole because they are checked before
 *   they are kept. It takes high, because which of আপনি, তুমি and তুই fits who speaks to whom is a judgement. Measured on 15
 *   passages of public-domain novels and philosophy, scored 1-5 by Sonnet as a judge against a rubric: Microsoft 2.69; Sonnet
 *   at high 4.49 (register 4.93, no wrong level of address); at medium 4.43 (register 4.60, one wrong level) and quicker, the
 *   first paragraphs after a median 10 s against 17 s. The register is what readers were let down on, so high stays.
 * - style: a book's translator's notes (translation-style.ts), made once per book and language from a sample of its
 *   chapters and read whole as JSON. It takes high for the same judgement as translate, since the notes fix who says
 *   আপনি, তুমি or তুই to whom for every later translation of the book.
 */
export const TASK_PROFILES: Record<
  LlmTask,
  { model: "haiku" | "sonnet"; effort: "medium" | "high"; timeoutMs: number }
> = {
  word: { model: "sonnet", effort: "high", timeoutMs: 120_000 },
  explain: { model: "sonnet", effort: "medium", timeoutMs: 120_000 },
  ask: { model: "sonnet", effort: "medium", timeoutMs: 120_000 },
  search: { model: "sonnet", effort: "medium", timeoutMs: 6_000 },
  preview: { model: "sonnet", effort: "medium", timeoutMs: 300_000 },
  recap: { model: "sonnet", effort: "medium", timeoutMs: 300_000 },
  quiz: { model: "sonnet", effort: "high", timeoutMs: 300_000 },
  closing: { model: "sonnet", effort: "medium", timeoutMs: 120_000 },
  reminder: { model: "sonnet", effort: "medium", timeoutMs: 120_000 },
  translate: { model: "sonnet", effort: "high", timeoutMs: 180_000 },
  style: { model: "sonnet", effort: "high", timeoutMs: 180_000 },
};

/** The models Claude Code can be asked for, by the names its --model takes, each the latest of its kind. */
export const CLAUDE_MODELS = { sonnet: "Sonnet", opus: "Opus", fable: "Fable", haiku: "Haiku" } as const;
export type ClaudeModel = keyof typeof CLAUDE_MODELS;

export type LlmRequest = {
  task: LlmTask;
  system: string;
  user: string;
  /** Aborting kills the model process. */
  signal?: AbortSignal;
  /** The most the answer may run to, in tokens. Only a model reached over an API honours it; a command-line tool does not. */
  maxTokens?: number;
  /** The model Claude Code answers with, in place of the task's own. Nothing else has these models, so only it reads this. */
  claudeModel?: ClaudeModel;
};

export type Llm = {
  /** Yields answer text as it is generated. Throws LlmError on any failure. */
  streamText(request: LlmRequest): AsyncIterable<string>;
  /** Names what answers `task`, so a cached answer is only reused from the same model. */
  model(task: LlmTask): string;
};

/** "limit": the reader has used up the requests the admin gives them for a day. Nothing was asked of the model. */
export type LlmErrorKind = "cli_missing" | "not_logged_in" | "timeout" | "failed" | "limit" | "aborted";

/** For a reader who can do nothing about how the AI helper is set up. */
export const HELPER_DOWN = "The AI helper is not working right now. Ask the admin. Reading and listening work without it.";
export const NO_ANSWER_NOW = "The AI could not answer. Try again in a minute.";

/** A model failure, with a message whoever runs DeepRead can act on; `readerMessage` is for the other readers, where that one is not for them. */
export class LlmError extends Error {
  readonly kind: LlmErrorKind;
  readonly readerMessage: string | undefined;

  constructor(kind: LlmErrorKind, message: string, readerMessage?: string) {
    super(message);
    this.name = "LlmError";
    this.kind = kind;
    this.readerMessage = readerMessage;
  }
}

/** Collects a whole answer; for tasks that need the finished text (the quiz JSON). */
export async function completeText(llm: Llm, request: LlmRequest): Promise<string> {
  let text = "";
  for await (const piece of llm.streamText(request)) text += piece;
  return text;
}

export type CliLlmOptions = {
  /** Executable to run. Defaults to the tool's usual name on PATH. */
  bin?: string;
  maxConcurrent?: number;
  /** Replaces every task's time limit. */
  timeoutMs?: number;
};

export type CliLlm = Llm & {
  /** Kills any model process still running; call on shutdown. */
  close(): void;
};

/** One way of running a tool for an answer: how it is started, and the exchange over its stdin and stdout. */
type CliProtocol = {
  /** `scratch` is an empty directory of this request's own, removed when it ends; the tool runs in it. */
  args(request: LlmRequest, scratch: string): string[];
  /** Starts the exchange on the tool's stdin, and returns what reads each line the tool prints. */
  start(request: LlmRequest, scratch: string, stdin: Writable): (line: string) => StreamEvent | null;
};

/** How to run one AI command-line tool for a single answer, and read what it prints. */
type CliSpec = {
  /** The tool's name as the reader knows it. */
  name: string;
  bin: string;
  /**
   * Best first. The next one answers only when one fails before it gave any text, and not for a reason the next
   * would meet as well (signed out, missing, cancelled, too slow).
   */
  protocols: CliProtocol[];
  /** Files to write into `scratch` before the tool starts. */
  files?(request: LlmRequest): Record<string, string>;
  /** Runs before every answer, before the tool starts. */
  prepare?(): Promise<void>;
  env(request: LlmRequest): NodeJS.ProcessEnv;
  model(task: LlmTask): string;
  /** What to tell a reader whose tool is installed but not signed in. */
  signIn: string;
};

/** Sends the whole prompt on stdin, as prompts can be far too big for argv, and reads the answer with `parse`. */
function promptOnStdin(
  args: CliProtocol["args"],
  parse: (line: string) => StreamEvent | null,
): CliProtocol {
  return {
    args,
    start(request, _scratch, stdin) {
      stdin.end(request.user);
      return parse;
    },
  };
}

const MAX_CONCURRENT = 3;
const STDERR_TAIL_CHARS = 600;
const KILL_GRACE_MS = 2_000;

// --tools "" and an empty --setting-sources are what keep the user's config out; see the header comment.
const CLAUDE_FLAGS = [
  "--tools",
  "",
  "--strict-mcp-config",
  "--setting-sources",
  "",
  "--disable-slash-commands",
  "--no-session-persistence",
  "--output-format",
  "stream-json",
  "--verbose",
  "--include-partial-messages",
];

// DeepRead's own secrets: an AI helper never needs them, and a prompt could talk it into repeating what it can see.
const SECRET_SETTINGS = [
  "DEEPREAD_ENCRYPTION_KEY",
  "DEEPREAD_R2_ACCESS_KEY_ID",
  "DEEPREAD_R2_SECRET_ACCESS_KEY",
  "OPENROUTER_API_KEY",
  "ADMIN_PASSKEY",
  "DEEPREAD_REMOTE_KEY",
  "DEEPREAD_VOICE_TOKEN",
  // The voice box's own (server/voice-box.ts), set when it runs from the same settings as DeepRead.
  "VOICE_TOKEN",
  "VOICE_TLS_KEY",
  "DEEPREAD_HEAR_TOKEN",
  // The hearing box's own (server/hear-box.ts), likewise.
  "HEAR_TOKEN",
  "HEAR_TLS_KEY",
  // The sign-in of Z-Library, a Collections source DeepRead no longer has: a server's settings may still hold it.
  "ZLIB_PASSWORD",
  "ZLIB_SESSION_KEY",
];

/** The environment an AI helper starts with: DeepRead's, less its secrets. */
export function helperEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const name of SECRET_SETTINGS) delete env[name];
  return env;
}

function claudeEnv(request: LlmRequest): NodeJS.ProcessEnv {
  const env = helperEnv();
  // Set, not inherited: this variable overrides --effort and every settings file (see TASK_PROFILES).
  env.CLAUDE_CODE_EFFORT_LEVEL = TASK_PROFILES[request.task].effort;
  // Nested-session guard: with these set the CLI refuses to start inside another Claude Code session.
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  // Measured with haiku: it otherwise reasons for thousands of tokens (25-45 s) before the first word of a short
  // answer. Either switch alone fixes it (~1.5 s to first text); sonnet ignores both and keeps a brief think.
  env.MAX_THINKING_TOKENS = "0";
  env.CLAUDE_CODE_DISABLE_THINKING = "1";
  // Skips startup telemetry and update checks: CLI init drops from ~750 ms to ~200 ms.
  env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1";
  return env;
}

function aborted(): LlmError {
  return new LlmError("aborted", "The request was cancelled.");
}

/** A counting semaphore; waiters are served in order and can leave the queue by aborting. */
export function createGate(limit: number) {
  let active = 0;
  const waiting: Array<() => void> = [];

  return {
    async acquire(signal?: AbortSignal): Promise<() => void> {
      if (signal?.aborted) throw aborted();
      if (active < limit) {
        active += 1;
      } else {
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => {
            const at = waiting.indexOf(turn);
            if (at >= 0) waiting.splice(at, 1);
            reject(aborted());
          };
          const turn = () => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
          };
          waiting.push(turn);
          signal?.addEventListener("abort", onAbort, { once: true });
        });
      }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        // Hand the slot straight to the next waiter so the count never dips below the real load.
        const next = waiting.shift();
        if (next) next();
        else active -= 1;
      };
    },
  };
}

function failureFromResult(spec: CliSpec, result: Extract<StreamEvent, { kind: "result" }>): LlmError {
  if (result.apiStatus === 401 || /not logged in|\/login/i.test(result.text)) {
    return new LlmError("not_logged_in", spec.signIn, HELPER_DOWN);
  }
  return new LlmError("failed", `The AI could not answer: ${result.text || "unknown error"}`, NO_ANSWER_NOW);
}

function failureFromSpawn(spec: CliSpec, error: unknown): LlmError {
  if (error instanceof Error && "code" in error && error.code === "ENOENT") {
    return new LlmError(
      "cli_missing",
      `The AI helper (${spec.name}) is not installed on this computer. Install it, sign in, then try again.`,
      HELPER_DOWN,
    );
  }
  const detail = error instanceof Error ? error.message : String(error);
  return new LlmError("failed", `The AI helper could not start: ${detail}`, NO_ANSWER_NOW);
}

function createCliLlm(spec: CliSpec, options: CliLlmOptions): CliLlm {
  const bin = options.bin ?? spec.bin;
  const gate = createGate(options.maxConcurrent ?? MAX_CONCURRENT);
  const running = new Set<ChildProcess>();

  async function* execute(request: LlmRequest): AsyncGenerator<string, void, undefined> {
    const profile = TASK_PROFILES[request.task];
    await spec.prepare?.();
    const scratch = await mkdtemp(join(tmpdir(), "deepread-"));
    try {
      for (const [name, content] of Object.entries(spec.files?.(request) ?? {})) {
        await writeFile(join(scratch, name), content);
      }
      for (const [at, protocol] of spec.protocols.entries()) {
        let answered = false;
        try {
          for await (const piece of run(protocol, request, profile.timeoutMs, scratch)) {
            answered = true;
            yield piece;
          }
          return;
        } catch (error) {
          const next = spec.protocols[at + 1];
          if (answered || !next || !(error instanceof LlmError && error.kind === "failed")) throw error;
          // Its kind and no more: what a tool says of its failure may quote the question or the telling it was sent.
          console.warn(`${spec.name} failed before answering (${error.kind}), so it answers another way.`);
        }
      }
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }

  async function* run(
    protocol: CliProtocol,
    request: LlmRequest,
    timeoutMs: number,
    scratch: string,
  ): AsyncGenerator<string, void, undefined> {
    const child = spawn(bin, protocol.args(request, scratch), { cwd: scratch, env: spec.env(request), stdio: ["pipe", "pipe", "pipe"] });
    running.add(child);

    let stderrTail = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderrTail = (stderrTail + chunk).slice(-STDERR_TAIL_CHARS);
    });

    let hasExited = false;
    let killTimer: NodeJS.Timeout | undefined;
    const exited = new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code) => {
        hasExited = true;
        clearTimeout(killTimer);
        running.delete(child);
        resolve(code);
      });
    });
    // Awaited below; this only stops an early return from leaving an unhandled rejection behind.
    exited.catch(() => {});

    // "failed": the tool reported a failure it would otherwise keep retrying, so it was stopped early.
    let stopReason: "timeout" | "aborted" | "failed" | null = null;
    const stop = (reason: "timeout" | "aborted" | "failed") => {
      if (stopReason || hasExited) return;
      stopReason = reason;
      child.kill("SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), KILL_GRACE_MS);
      killTimer.unref();
    };
    const timeout = setTimeout(() => stop("timeout"), options.timeoutMs ?? timeoutMs);
    const onAbort = () => stop("aborted");
    request.signal?.addEventListener("abort", onAbort, { once: true });
    if (request.signal?.aborted) onAbort();

    // EPIPE here only means the process already exited; its exit status explains why.
    child.stdin.on("error", () => {});
    const read = protocol.start(request, scratch, child.stdin);

    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    try {
      let streamed = false;
      let result: Extract<StreamEvent, { kind: "result" }> | null = null;
      for await (const line of lines) {
        const event = read(line);
        if (event?.kind === "text") {
          streamed = true;
          yield event.text;
        } else if (event?.kind === "result") {
          result = event;
          if (event.isError) {
            stop("failed");
            break;
          }
        }
      }

      let code: number | null;
      try {
        code = await exited;
      } catch (error) {
        throw failureFromSpawn(spec, error);
      }
      if (stopReason === "timeout") {
        throw new LlmError("timeout", "The AI took too long to answer. Please try again.");
      }
      if (stopReason === "aborted") throw aborted();
      if (result?.isError) throw failureFromResult(spec, result);
      if (code !== 0) {
        const tail = stderrTail.trim();
        throw new LlmError(
          "failed",
          `The AI helper stopped unexpectedly (exit code ${code}).${tail ? ` Details: ${tail}` : ""}`,
          NO_ANSWER_NOW,
        );
      }
      if (!result) {
        throw new LlmError("failed", "The AI helper ended without giving an answer. Please try again.");
      }
      // Partial messages are the normal path; this covers a CLI that only reports the final text.
      if (!streamed && result.text) yield result.text;
    } finally {
      clearTimeout(timeout);
      request.signal?.removeEventListener("abort", onAbort);
      lines.close();
      // The reader may stop iterating early; never leave the process running.
      stop("aborted");
      // Wait so the concurrency slot is only freed once the process is really gone.
      await exited.catch(() => {});
    }
  }

  async function* streamText(request: LlmRequest): AsyncGenerator<string, void, undefined> {
    const release = await gate.acquire(request.signal);
    try {
      yield* execute(request);
    } finally {
      release();
    }
  }

  return {
    streamText,
    model: spec.model,
    close() {
      for (const child of running) child.kill("SIGTERM");
    },
  };
}

/** Claude Code (`claude`), signed in with the reader's Claude account. */
export function createClaudeLlm(options: CliLlmOptions = {}): CliLlm {
  return createCliLlm(
    {
      name: "Claude Code",
      bin: "claude",
      protocols: [
        promptOnStdin(
          (request) => ["-p", "--model", request.claudeModel ?? TASK_PROFILES[request.task].model, "--system-prompt", request.system, ...CLAUDE_FLAGS],
          parseStreamLine,
        ),
      ],
      env: claudeEnv,
      model: (task) => TASK_PROFILES[task].model,
      signIn: "Claude Code is not signed in on this computer. Open a terminal, run `claude`, sign in, then try again.",
    },
    options,
  );
}

// Codex is a coding agent: every tool it has that could act on the computer is switched off, and the sandbox is
// read-only besides. The tools after those only made every request longer: with them and Codex's skills list, a request
// was 27,600 bytes before DeepRead's prompt, and 4,300 without. Names a Codex version does not know are ignored, so older
// versions still start.
const CODEX_TOOLS_OFF = [
  "shell_tool",
  "unified_exec",
  "browser_use",
  "browser_use_external",
  "computer_use",
  "in_app_browser",
  "image_generation",
  "memories",
  "plugins",
  "skill_search",
  "tool_suggest",
  "multi_agent",
  "goals",
  "view_image",
  // ChatGPT's connectors, a server Codex otherwise starts for every answer, on by default in a new Codex home. Today's
  // model is sent none of their tools (a model Codex knows nothing about was sent all of them, 317 KB), but a first
  // answer waits for the server to list them until they are cached: measured in a new home, the model request could go
  // out 1.8 s in without it and 2.9 s in with it. Once cached it made no difference.
  "apps",
].flatMap((feature) => ["-c", `features.${feature}=false`]);

const CODEX_INSTRUCTIONS = "instructions.md";

export type CodexLlmOptions = CliLlmOptions & {
  /** The Codex home DeepRead gives Codex, in place of the reader's own (~/.codex). */
  home: string;
};

/**
 * Points `home`'s sign-in at the reader's own. Codex saves a refreshed sign-in by writing into auth.json, not by
 * replacing it, so the refresh goes through the link and the reader's own Codex stays signed in.
 */
async function linkCodexSignIn(home: string): Promise<void> {
  const link = join(home, "auth.json");
  const target = join(resolve(process.env.CODEX_HOME || join(homedir(), ".codex")), "auth.json");
  if ((await readlink(link).catch(() => null)) === target) return;
  await mkdir(home, { recursive: true, mode: 0o700 });
  // Answers run side by side: each makes its own link and renames it over, which replaces the old one in one step.
  const fresh = `${link}.${randomUUID()}`;
  await symlink(target, fresh);
  await rename(fresh, link);
}

/** Codex's settings for an answer, the same whichever way it runs. */
function codexConfig(scratch: string): string[] {
  return [
    // JSON strings are valid TOML strings, which is what -c reads.
    "-c",
    `model_instructions_file=${JSON.stringify(join(scratch, CODEX_INSTRUCTIONS))}`,
    "-c",
    'model_reasoning_effort="low"',
    ...CODEX_TOOLS_OFF,
    // Codex's own skills, described to the model in about 10,000 bytes on every request; DeepRead uses none.
    "-c",
    "skills.include_instructions=false",
    // Its usage metrics, which it sends to OpenAI before it exits: the answer was done about 150 ms before Codex was.
    "-c",
    "analytics.enabled=false",
  ];
}

/** `codex exec`: prints the answer only once it is finished. Kept for a Codex without app-server, or when that fails. */
const CODEX_EXEC = promptOnStdin(
  (_request, scratch) => [
    "exec",
    "--json",
    "--skip-git-repo-check",
    "--ephemeral",
    "--ignore-user-config",
    "--ignore-rules",
    "--sandbox",
    "read-only",
    "--cd",
    scratch,
    ...codexConfig(scratch),
    "-",
  ],
  parseCodexLine,
);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const UNAUTHORIZED = /\b401\b|unauthorized/i;

function codexFailure(message: string, unauthorized = UNAUTHORIZED.test(message)): StreamEvent {
  return { kind: "result", isError: true, text: message, apiStatus: unauthorized ? 401 : null };
}

// The ids of DeepRead's three calls, in the order they are made.
const INITIALIZE = 1;
const THREAD_START = 2;
const TURN_START = 3;

/**
 * `codex app-server`: the same Codex, settings and instructions as `codex exec`, spoken to in JSON-RPC, one message
 * per line. It sends the answer as the model writes it: on a real explanation the model's first word came about 3.9 s
 * in, and exec showed the reader nothing until 10.0 s, when the answer was whole.
 * Exec's own switches become the thread's: read-only, never asking for approval, nothing saved. It has no switch to
 * leave out config.toml and .rules files, which DeepRead's Codex home does not have.
 */
const CODEX_APP_SERVER: CliProtocol = {
  args: (_request, scratch) => ["app-server", ...codexConfig(scratch)],
  start(request, scratch, stdin) {
    let open = true;
    const send = (message: Record<string, unknown>) => {
      if (open) stdin.write(`${JSON.stringify(message)}\n`);
    };
    const streamed = new Set<unknown>();
    send({
      id: INITIALIZE,
      method: "initialize",
      params: { clientInfo: { name: "deepread", title: "DeepRead", version: "1" }, capabilities: null },
    });

    return (line) => {
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        return null;
      }
      if (!isRecord(message)) return null;
      const { id, method } = message;
      const params = isRecord(message.params) ? message.params : {};

      if (id !== undefined && typeof method === "string") {
        // Codex asking for leave to act. With no tools and approval "never" it has nothing to ask, and gets nothing.
        send({ id, error: { code: -32601, message: "DeepRead grants nothing." } });
        return null;
      }
      if (id !== undefined) {
        if (isRecord(message.error)) {
          return codexFailure(typeof message.error.message === "string" ? message.error.message : JSON.stringify(message.error));
        }
        const result = isRecord(message.result) ? message.result : {};
        if (id === INITIALIZE) {
          send({ method: "initialized" });
          send({
            id: THREAD_START,
            method: "thread/start",
            params: { cwd: scratch, sandbox: "read-only", approvalPolicy: "never", ephemeral: true },
          });
        } else if (id === THREAD_START) {
          const thread = result.thread;
          if (!isRecord(thread) || typeof thread.id !== "string") return codexFailure("Codex did not start a conversation.");
          send({
            id: TURN_START,
            method: "turn/start",
            params: { threadId: thread.id, input: [{ type: "text", text: request.user, text_elements: [] }] },
          });
        }
        return null;
      }

      if (method === "item/agentMessage/delta" && typeof params.delta === "string") {
        streamed.add(params.itemId);
        return { kind: "text", text: params.delta };
      }
      if (method === "item/completed") {
        // An answer Codex sent whole, with no pieces before it.
        const item = params.item;
        if (isRecord(item) && item.type === "agentMessage" && typeof item.text === "string" && !streamed.has(item.id)) {
          return { kind: "text", text: item.text };
        }
        return null;
      }
      if (method === "error") {
        // As with exec: Codex reports each retry of a dropped connection, and only a refused sign-in is worth stopping
        // for, since it retries that for about fifteen seconds before giving up. Captured signed out (0.166.0):
        // message "Reconnecting... 2/5", codexErrorInfo {"responseStreamDisconnected":{"httpStatusCode":401}}, and
        // the server's words in additionalDetails.
        const error = isRecord(params.error) ? params.error : {};
        const text = [error.message, error.additionalDetails].filter((part) => typeof part === "string").join(": ");
        const info = error.codexErrorInfo;
        const status = isRecord(info) ? Object.values(info).find(isRecord)?.httpStatusCode : undefined;
        if (info === "unauthorized" || status === 401 || UNAUTHORIZED.test(text)) return codexFailure(text, true);
        return null;
      }
      if (method === "turn/completed") {
        // Codex exits once its stdin closes.
        open = false;
        stdin.end();
        const turn = isRecord(params.turn) ? params.turn : {};
        if (turn.status === "completed") return { kind: "result", isError: false, text: "", apiStatus: null };
        const error = isRecord(turn.error) ? turn.error : {};
        return codexFailure(typeof error.message === "string" && error.message ? error.message : `the answer was ${String(turn.status)}`);
      }
      return null;
    };
  },
};

/**
 * Codex (`codex`), signed in with the reader's ChatGPT account. DeepRead's instructions replace Codex's own coding
 * instructions. Codex reads AGENTS.md and skills from its home whatever it is told, and the reader's are written
 * for their own coding work: with one reader's 89 KB AGENTS.md, a request answered "OK" read 32,400 tokens in their
 * home and 9,400 in a home of its own. So Codex runs in a home of DeepRead's own, signed in through a link.
 */
export function createCodexLlm({ home, ...options }: CodexLlmOptions): CliLlm {
  return createCliLlm(
    {
      name: "Codex",
      bin: "codex",
      protocols: [CODEX_APP_SERVER, CODEX_EXEC],
      files: (request) => ({ [CODEX_INSTRUCTIONS]: request.system }),
      prepare: () => linkCodexSignIn(home),
      env: () => ({ ...helperEnv(), CODEX_HOME: home }),
      model: () => "codex",
      signIn: "Codex is not signed in on this computer. Open a terminal, run `codex login`, sign in, then try again.",
    },
    options,
  );
}
