// The voice box: another machine that turns a sentence into speech (voice-service/), so that readers' own devices,
// and this server, never run the voice model. DeepRead asks it over HTTPS with a token, and trusts the one certificate
// the voice box made for itself, since the sentence is the book's text and must not cross the network in the clear.
import { readFileSync } from "node:fs";
import { Agent as HttpAgent, request as httpRequest } from "node:http";
import { Agent, request as httpsRequest } from "node:https";
import { connect } from "node:net";

/** The voice box is busy, down, or answered something that is not a clip. The reader's device voice reads instead. */
export class VoiceUnavailable extends Error {}

/**
 * No answer from the voice box at all: it is down, its machine is gone, or it stayed silent for longer than the
 * sentence can take. Another sentence would fare no better, so nobody need wait to find that out (voice-line.ts).
 */
export class VoiceUnreachable extends VoiceUnavailable {}

/**
 * A clip from the voice box: its MP3, how the box that made it makes a clip sound (shared/speech-audio.ts VOICE_MAKE),
 * and how many sentences that box makes at the same time (1 to MOST_PLACES), which says how many it is worth sending
 * it at once (voice-line.ts).
 */
export type VoiceClip = { mp3: Buffer; make: string; places: number };

export type Voice = {
  /**
   * `text` spoken at `speed` (1 is the voice's own pace). Throws VoiceUnavailable when the box says it cannot make it,
   * and VoiceUnreachable when the box does not answer.
   */
  clip(text: string, speed: number): Promise<VoiceClip>;
};

export type VoiceConfig = {
  url: URL;
  token: string;
  /** The voice box's own certificate (PEM), when it is not one a public authority signed. */
  certificate?: string;
};

/**
 * How long the voice box may take to answer with a sentence of `letters` at `speed`, from when it is sent. No waiting
 * in line is inside it: voice-line.ts sends the box only as many sentences as it makes at once. A busy box took 2.9 s
 * and then 0.55 s for each second of speech (30 Dec 2026), and a letter is about 0.06 s of speech at speed 1: 3 s and
 * a thirtieth of a second a letter. This is three times that and more, so a long sentence on a slow day is waited
 * for, and a box that is there but hangs is still given up.
 */
export const makingMs = (letters: number, speed: number): number => 15_000 + (100 * letters) / speed;
/** How long reaching the voice box may take: a box that is down should not keep a reader waiting a sentence's whole making. */
const CONNECT_MS = 3_000;
/**
 * The most sentences sent to the voice box at the same time, whatever it says it makes at once: each is a connection
 * of its own, and a box's answer should not be able to open any number of them.
 */
const MOST_PLACES = 8;
/** How often, while the box makes a sentence, it is asked whether it is still there. */
const STILL_THERE_MS = 1_500;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * Where the voice box is, from DEEPREAD_VOICE_URL, DEEPREAD_VOICE_TOKEN and DEEPREAD_VOICE_CERT (a file).
 * Null when no address is set: this server reads no natural voice. Throws, with what to change, when the settings
 * cannot be used.
 */
export function readVoiceConfig(env: Record<string, string | undefined>): VoiceConfig | null {
  const address = env.DEEPREAD_VOICE_URL?.trim();
  if (!address) return null;
  if (!URL.canParse(address)) throw new Error(`DEEPREAD_VOICE_URL is not a web address: ${address}`);
  const url = new URL(address);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK.has(url.hostname))) {
    throw new Error("DEEPREAD_VOICE_URL must start with https:// (http:// only for a voice box on this computer): the book's text goes to it.");
  }
  const token = env.DEEPREAD_VOICE_TOKEN?.trim() ?? "";
  if (token.length < 32) throw new Error("DEEPREAD_VOICE_TOKEN must be the voice box's token (32 characters or more).");
  const file = env.DEEPREAD_VOICE_CERT?.trim();
  return { url, token, ...(file ? { certificate: readFileSync(file, "utf8") } : {}) };
}

/**
 * Whether the voice box's machine takes a connection. It does while the box is busy with a sentence, since that is the
 * machine's own work and not the box's, and it does not when the box has stopped or the machine is gone.
 */
function takesConnection(url: URL): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: url.hostname.replace(/^\[|\]$/g, ""), port: Number(url.port) || (url.protocol === "https:" ? 443 : 80) });
    const say = (there: boolean): void => {
      clearTimeout(timer);
      socket.destroy();
      resolve(there);
    };
    const timer = setTimeout(() => say(false), CONNECT_MS);
    socket.once("connect", () => say(true));
    socket.once("error", () => say(false));
  });
}

export function createVoice(config: VoiceConfig): Voice {
  const secure = config.url.protocol === "https:";
  // Connections kept open: a sentence should not pay for a new handshake with a machine that may be far away. As many
  // as sentences are ever sent at once, so that none waits here for a connection where no time limit counts for it.
  const agent = secure ? new Agent({ keepAlive: true, maxSockets: MOST_PLACES }) : new HttpAgent({ keepAlive: true, maxSockets: MOST_PLACES });
  const target = new URL("clip", config.url.href.endsWith("/") ? config.url : `${config.url.href}/`);

  return {
    clip(text, speed) {
      const body = JSON.stringify({ text, speed });
      const making = makingMs(text.length, speed);
      const ask = (again: boolean): Promise<VoiceClip> =>
        new Promise<VoiceClip>((resolve, reject) => {
          const options = {
            method: "POST",
            headers: { authorization: `Bearer ${config.token}`, "content-type": "application/json", "content-length": Buffer.byteLength(body) },
            timeout: making,
          };
          const request = secure ? httpsRequest(target, { ...options, agent, ca: config.certificate }) : httpRequest(target, { ...options, agent });
          let answered = false;
          // A box that makes a sentence says nothing until it is made, and neither does one whose machine has gone
          // without closing the connection. So while this waits, the box is asked on the side whether it still takes a
          // connection: a box that is gone is then known in about CONNECT_MS, not after the sentence's whole time.
          let watching: NodeJS.Timeout | undefined;
          let over = false;
          const watch = (after: number): void => {
            watching = setTimeout(() => {
              void takesConnection(config.url).then((there) => {
                if (over) return;
                if (there) watch(STILL_THERE_MS);
                else request.destroy(new Error("it takes no connection any more"));
              });
            }, after);
          };
          const stopWatching = (): void => {
            over = true;
            clearTimeout(watching);
          };
          request.on("close", stopWatching);
          request.on("response", (response) => {
            answered = true;
            stopWatching();
            const chunks: Buffer[] = [];
            response.on("data", (chunk: Buffer) => chunks.push(chunk));
            response.on("error", (error) => reject(new VoiceUnreachable(`the voice box stopped answering: ${error.message}`)));
            response.on("end", () => {
              const data = Buffer.concat(chunks);
              // A box from before clips were named by their make says nothing: that was the first. One from before
              // boxes made several sentences at once says nothing either: it makes one.
              const make = response.headers["x-voice-make"];
              const places = Number(response.headers["x-voice-places"]);
              if (response.statusCode === 200 && data.length > 0) {
                resolve({ mp3: data, make: typeof make === "string" ? make : "1", places: Number.isInteger(places) && places >= 1 ? Math.min(places, MOST_PLACES) : 1 });
              } else reject(new VoiceUnavailable(`the voice box answered ${response.statusCode}: ${data.toString("utf8", 0, 200)}`));
            });
          });
          request.on("timeout", () => request.destroy(new Error(`no answer in ${Math.round(making / 1000)} s`)));
          request.on("socket", (socket) => {
            // A connection kept open from an earlier sentence is already there, and may be to a box that is not.
            if (!socket.connecting) return watch(0);
            const timer = setTimeout(() => request.destroy(new Error(`no connection in ${CONNECT_MS / 1000} s`)), CONNECT_MS);
            socket.once("connect", () => {
              clearTimeout(timer);
              if (!over) watch(STILL_THERE_MS);
            });
            socket.once("close", () => clearTimeout(timer));
          });
          request.on("error", (error: NodeJS.ErrnoException) => {
            // The connection kept open from an earlier sentence was closed by the voice box just as this one was sent on it
            // (a box lets an idle connection go after a while): nothing was read, so the sentence is asked once more on a
            // new connection instead of the reader's device voice reading it.
            if (!again && !answered && request.reusedSocket && error.code === "ECONNRESET") resolve(ask(true));
            else reject(new VoiceUnreachable(`the voice box could not be reached: ${error.message}`));
          });
          request.end(body);
        });
      return ask(false);
    },
  };
}
