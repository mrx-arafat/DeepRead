// The hearing box: another machine that turns what a reader says into words (server/hear-box.ts), so that readers'
// devices, and this server, never run the speech engine. DeepRead asks it over HTTPS with a token, and trusts the one
// certificate the box made for itself, since a reader's voice must not cross the network in the clear. Nothing said is
// kept or logged on the way: no sound, no words, and no answer of the box's that could hold them.
import { readFileSync } from "node:fs";
import { Agent as HttpAgent, request as httpRequest } from "node:http";
import { Agent, request as httpsRequest } from "node:https";
import { LANGUAGES } from "../shared/types.ts";
import type { HearLang } from "../shared/hear.ts";

/** The hearing box is down, failed on the phrase, or answered something that is not words. The reader types, or says it again. */
export class HearUnavailable extends Error {}

/** The hearing box has as many phrases as it takes: this one was not begun, and can be sent again in a moment. */
export class HearBusy extends HearUnavailable {}

export type Hear = {
  /**
   * The languages the hearing box understands just now: none while it cannot be reached. It is what was last heard
   * from the box, so it never waits for it.
   */
  languages(): HearLang[];
  /**
   * The words of one phrase (16-bit samples, low byte first), empty when nothing was understood. Throws HearBusy when
   * the box has no room and HearUnavailable when it cannot be reached or fails; when `signal` says stop, the box is told
   * at once (a phrase it has not begun is then never begun) and the signal's own reason is thrown.
   */
  phrase(lang: HearLang, sound: Uint8Array, signal: AbortSignal): Promise<string>;
  /** Stops asking the box what it understands. */
  close(): void;
};

export type HearConfig = {
  url: URL;
  token: string;
  /** The hearing box's own certificate (PEM), when it is not one a public authority signed. */
  certificate?: string;
};

/** How long reaching the hearing box may take: a box that is down should not keep a reader waiting. */
const CONNECT_MS = 3_000;
/** How long the box may take to say which languages it understands. */
const OFFER_MS = 5_000;
/**
 * How often the box is asked which languages it understands. What readers are offered is never older than this, whether
 * the box came or went, and the connection to the box stays open between phrases, so none pays for a new one.
 */
const LOOK_MS = 5_000;
/** The most phrases sent to the box at the same time: each is a connection of its own. */
const MOST_AT_ONCE = 16;
/** More than the words of the longest phrase in any script: an answer past this is not the box's. */
const MAX_ANSWER_BYTES = 16 * 1024;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

const isHearLang = (value: unknown): value is HearLang => value === "en" || (typeof value === "string" && Object.hasOwn(LANGUAGES, value));

/**
 * Where the hearing box is, from DEEPREAD_HEAR_URL, DEEPREAD_HEAR_TOKEN and DEEPREAD_HEAR_CERT (a file). Null when no
 * address is set: this server turns no speech into words. Throws, with what to change, when the settings cannot be used.
 */
export function readHearConfig(env: Record<string, string | undefined>): HearConfig | null {
  const address = env.DEEPREAD_HEAR_URL?.trim();
  if (!address) return null;
  if (!URL.canParse(address)) throw new Error(`DEEPREAD_HEAR_URL is not a web address: ${address}`);
  const url = new URL(address);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK.has(url.hostname))) {
    throw new Error("DEEPREAD_HEAR_URL must start with https:// (http:// only for a hearing box on this computer): readers' voices go to it.");
  }
  const token = env.DEEPREAD_HEAR_TOKEN?.trim() ?? "";
  if (token.length < 32) throw new Error("DEEPREAD_HEAR_TOKEN must be the hearing box's token (32 characters or more).");
  const file = env.DEEPREAD_HEAR_CERT?.trim();
  return { url, token, ...(file ? { certificate: readFileSync(file, "utf8") } : {}) };
}

/**
 * The hearing box at `config`. It need not be there yet: it is asked which languages it understands now and again for
 * as long as DeepRead runs, so a box that comes later, goes, or gets another language is followed without a restart.
 * `says` is told when that changes (the server's log), and `lookMs` is how often it is asked (LOOK_MS).
 */
export function createHear(config: HearConfig, options: { says?: (line: string) => void; lookMs?: number } = {}): Hear {
  const says = options.says ?? console.log;
  const lookMs = options.lookMs ?? LOOK_MS;
  const secure = config.url.protocol === "https:";
  // Connections kept open: a phrase should not pay for a new handshake with a machine that may be far away.
  const agent = secure ? new Agent({ keepAlive: true, maxSockets: MOST_AT_ONCE }) : new HttpAgent({ keepAlive: true, maxSockets: MOST_AT_ONCE });
  const address = new URL("hear", config.url.href.endsWith("/") ? config.url : `${config.url.href}/`);

  /** What the box answers: its status and its words. Rejects when it cannot be reached, and with `signal`'s reason when that says stop. */
  function ask(method: "GET" | "POST", target: URL, body: Uint8Array | null, signal: AbortSignal, again = false): Promise<{ status: number; data: Buffer }> {
    return new Promise((resolve, reject) => {
      const options = {
        method,
        headers: { authorization: `Bearer ${config.token}`, ...(body && { "content-type": "application/octet-stream", "content-length": body.length }) },
        signal,
      };
      const request = secure ? httpsRequest(target, { ...options, agent, ca: config.certificate }) : httpRequest(target, { ...options, agent });
      let answered = false;
      request.on("response", (response) => {
        answered = true;
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size <= MAX_ANSWER_BYTES) return void chunks.push(chunk);
          reject(new HearUnavailable("its answer was too long to be words"));
          request.destroy();
        });
        response.on("error", () => reject(signal.aborted ? signal.reason : new HearUnavailable("it stopped in the middle of its answer")));
        response.on("end", () => resolve({ status: response.statusCode ?? 0, data: Buffer.concat(chunks) }));
      });
      request.on("socket", (socket) => {
        if (!socket.connecting) return;
        const timer = setTimeout(() => request.destroy(new Error(`no connection in ${CONNECT_MS / 1000} s`)), CONNECT_MS);
        socket.once("connect", () => clearTimeout(timer));
        socket.once("close", () => clearTimeout(timer));
      });
      request.on("error", (error: NodeJS.ErrnoException) => {
        if (signal.aborted) return reject(signal.reason);
        // The connection kept open from an earlier phrase was closed by the box just as this one was sent on it (a box
        // lets an idle connection go after a while): nothing was heard, so it is asked once more on a new connection.
        // What finds it closed is the reading (ECONNRESET) or, for a phrase long enough to be many writes, a write (EPIPE).
        const closed = error.code === "ECONNRESET" || error.code === "EPIPE";
        if (!again && !answered && request.reusedSocket && closed) resolve(ask(method, target, body, signal, true));
        else reject(new HearUnavailable(`it could not be reached (${error.code ?? error.message})`));
      });
      request.end(body ?? undefined);
    });
  }

  let offer: HearLang[] = [];
  /** What the log was last told, so that it is told only when something changes. */
  let told = "";
  let timer: NodeJS.Timeout | undefined;
  let looking = false;
  let closed = false;

  const tell = (line: string): void => {
    if (line !== told) says(line);
    told = line;
  };

  /** Asks the box which languages it understands, and again after a while. One question at a time. */
  async function look(): Promise<void> {
    if (looking || closed) return;
    looking = true;
    clearTimeout(timer);
    const origin = config.url.origin;
    try {
      const { status, data } = await ask("GET", address, null, AbortSignal.timeout(OFFER_MS));
      if (status === 401) throw new Error("it refuses DEEPREAD_HEAR_TOKEN, which must be the box's HEAR_TOKEN");
      if (status !== 200) throw new Error(`it answered ${status}`);
      const said = (JSON.parse(data.toString("utf8")) as { languages?: unknown }).languages;
      offer = Array.isArray(said) ? [...new Set(said.filter(isHearLang))] : [];
      tell(offer.length > 0 ? `The hearing box at ${origin} understands ${offer.join(", ")}.` : `The hearing box at ${origin} understands no language of DeepRead's: readers are not offered to speak.`);
    } catch (error) {
      offer = [];
      // No phrase is in this question, so its reason holds nothing a reader said.
      const why = !(error instanceof Error) ? String(error) : error.name === "TimeoutError" ? `it did not answer in ${OFFER_MS / 1000} s` : error.message;
      tell(`The hearing box at ${origin} gives no answer: ${why}. Readers are not offered to speak until it does.`);
    }
    looking = false;
    if (closed) return;
    timer = setTimeout(() => void look(), lookMs);
    // Nobody waits for this: it must not keep DeepRead from stopping.
    timer.unref();
  }
  void look();

  return {
    languages: () => offer,
    async phrase(lang, sound, signal) {
      const target = new URL(address);
      target.searchParams.set("lang", lang);
      let answer: { status: number; data: Buffer };
      try {
        answer = await ask("POST", target, sound, signal);
      } catch (error) {
        // Gone, maybe for long: it is asked at once what it still offers, and not only at the next look.
        if (error instanceof HearUnavailable) void look();
        throw error;
      }
      if (answer.status === 503) throw new HearBusy("it is busy");
      if (answer.status === 200) {
        try {
          const text = (JSON.parse(answer.data.toString("utf8")) as { text?: unknown }).text;
          if (typeof text === "string") return text.trim();
        } catch {
          // Said below, without the answer: it may hold the reader's words.
        }
        throw new HearUnavailable("its answer was not understood");
      }
      // The box no longer has this language, or no longer takes the token: what it offers is asked again.
      if (answer.status !== 500) void look();
      // The status and no more: what else the box answered is not for the log.
      throw new HearUnavailable(`it answered ${answer.status}`);
    },
    close() {
      closed = true;
      clearTimeout(timer);
      agent.destroy();
    },
  };
}
