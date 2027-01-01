// The microphone: opened, listened to and let go. No rules live here: where a phrase ends is phrases.ts's business.
import { STEP } from "./phrases.ts";

// The worklet is loaded by its address, so it must stay a file of its own: never folded into the page's code.
const [collectUrl = ""] = Object.values(import.meta.glob<string>("./collect.worklet.js", { eager: true, query: "?url&no-inline", import: "default" }));

/** Whether this browser can record at all. On a page that is not served safely it has no microphone to give. */
export const canRecord: boolean =
  typeof navigator !== "undefined" &&
  typeof navigator.mediaDevices?.getUserMedia === "function" &&
  typeof AudioContext === "function" &&
  typeof AudioWorkletNode === "function";

export type Microphone = {
  /** How many samples a second it records, once it listens. Rejects with the browser's own error when it cannot. */
  ready: Promise<number>;
  /** Lets the microphone go, at once. Nothing is handed over after this. */
  close: () => void;
};

export type MicrophoneEvents = {
  /** The next STEP seconds of sound. */
  piece: (sound: Float32Array) => void;
  /** The microphone went away by itself: unplugged, or taken by a call. */
  lost: () => void;
};

/**
 * Opens the microphone. Call it inside the tap that asked for it: a phone lets sound start only from the reader's own
 * touch, and the browser's question about the microphone belongs to that touch as well.
 */
export function openMicrophone(events: MicrophoneEvents): Microphone {
  const context = new AudioContext();
  const awake = context.resume();
  let stream: MediaStream | null = null;
  let closed = false;
  const close = (): void => {
    closed = true;
    for (const track of stream?.getTracks() ?? []) track.stop();
    if (context.state !== "closed") void context.close();
  };
  const listen = async (): Promise<number> => {
    // As the room sounds: the phone's own cleaning of the sound eats soft first letters, and the pauses are found here.
    const got = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    stream = got;
    if (closed) close();
    else {
      await context.audioWorklet.addModule(collectUrl);
      await awake;
    }
    if (closed) throw new DOMException("The microphone was let go before it listened.", "AbortError");
    const node = new AudioWorkletNode(context, "collect", { processorOptions: { seconds: STEP } });
    node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
      if (!closed) events.piece(data);
    };
    for (const track of got.getAudioTracks()) track.addEventListener("ended", () => !closed && events.lost());
    context.createMediaStreamSource(got).connect(node);
    // Silent, since the worklet writes nothing out: only what leads to the speakers is run at all.
    node.connect(context.destination);
    return context.sampleRate;
  };
  const ready = listen();
  // The browser's refusal is the caller's to tell. The microphone is let go whatever happened.
  ready.catch(close);
  return { ready, close };
}
