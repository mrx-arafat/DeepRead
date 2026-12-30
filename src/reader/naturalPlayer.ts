// Plays the natural voice's sentences one after another on the audio clock. The sentence after the one being read is put
// on that clock as soon as it is made, at the moment the sound before it ends plus the silence that belongs between
// them. So the silence heard is the one chosen: the time taken to make a sentence, to draw the page, or by a browser that
// slows a tab in the background is spent inside it and never added to it.
//
// A clip says the speed it was made at. When the reader's is another by now, the difference is made here (stretch.ts), so
// a new speed is heard at once, from the same place in the same sound. Pause keeps that place too.
import { voicedIn, wordTimes, type Voiced, type WordTime } from "./naturalTiming.ts";
import { stretch } from "./stretch.ts";

/** A sentence as sound, at the rate the speakers run at. `speed` is the one the voice read it at. */
export type Clip = { audio: Float32Array<ArrayBuffer>; sampleRate: number; speed: number };

export type Handlers = {
  /** The voice reached a word, at this place in the sentence. */
  onWord?: (start: number, length: number) => void;
  onEnd: () => void;
  /** The sentence could not be made; `silence` is what is left of the silence before it, in seconds. */
  onFail: (silence: number) => void;
  /** The browser took the sound away in the middle (a call, another app), or gave it back: the sentence waits where it is. */
  onCut?: (cut: boolean) => void;
  /** The sentence's time has come and its sound has not begun: it is not made yet, or held back. Or it has begun after all. */
  onLate?: (late: boolean) => void;
  /**
   * Asked when the sentence came after its time: how long to hold it back, in seconds, so that reading does not stop
   * again after it (natural.ts steadyIn).
   */
  hold?: () => number;
};

/** How far ahead of the clock a sound is placed: it cannot start in the past. */
const SOON = 0.02;
/** Kept from before a sentence's first full sound: a soft "h" or "f" begins this early, below what counts as sound. */
const LEAD = 0.2;
/** A sound begun or ended in its middle fades this long, so it does not click. */
const FADE = 0.012;
/** How long the speakers may take to start before a sentence counts as cut off. */
const START_MS = 1000;
/**
 * How long after its time a sentence may come before the reader is told it is awaited, in seconds: at once, as far as
 * the eye goes, but not for one that is in hand and placed in the same moment.
 */
const NOTED = 0.05;

/** A clip played `ratio` times as fast as it was made, ready for the speakers, and where in it the voice is heard. */
type Sound = { ratio: number; buffer: AudioBuffer; voiced: Voiced };
/** A sound on the clock: it plays from `begin` seconds into itself at the time `at`. */
type Placed = { sound: Sound; source: AudioBufferSourceNode; gain: GainNode; at: number; begin: number };

/** One sentence, from when it is known to come until it has been read. */
type Line = {
  text: string;
  /** The silence before it, in seconds at the normal speed. */
  silence: number;
  clip: Clip | null;
  /** When its sound should begin, on the audio clock. */
  due: number;
  /** Where in the clip to begin, in the clip's own seconds, when it is not read from its beginning. */
  position: number | null;
  placed: Placed | null;
  words: WordTime[];
  /** The word the voice is on. */
  word: number;
  /** The sentence has been read to its end. */
  over: boolean;
  handlers: Handlers | null;
  /** When its reader asked for it (the page's clock), whether the speakers have run since, and what it was told. */
  asked: number;
  ran: boolean;
  cut: boolean;
  late: boolean;
  /** It came late and was held back (Handlers.hold): the reader is told that it is awaited until its sound begins. */
  held: boolean;
};

let context: AudioContext | null = null;
/** The reader's speed. */
let speed = 1;
/** The sentence being read, and the one placed after it. */
let current: Line | null = null;
let next: Line | null = null;
/** When the last sentence's sound ended, on the audio clock. Null when something else was heard or done since. */
let endedAt: number | null = null;
/** Where the voice was stopped in a sentence, and the word it was on, so reading it again carries on in the same sound. */
let held: { clip: Clip; from: number; position: number } | null = null;
let timer: ReturnType<typeof setInterval> | undefined;

const sounds = new WeakMap<Clip, Sound>();

/**
 * The speakers as they are, running or not. Clips are decoded at the rate they run at, because a browser that has to
 * change the rate while playing dulls the voice and adds a metallic ghost of it.
 */
export function audio(): AudioContext {
  context ??= new AudioContext();
  return context;
}

/**
 * A sound of nothing, on from the reader's tap until reading stops. A phone allows sound only from a tap, and the first
 * sentence may be seconds away by then: with this the speakers are in use from the tap on, so they are not put to sleep
 * during that wait or a late sentence, and their first sound after a silence is not cut short as they wake.
 */
let awake: ConstantSourceNode | null = null;

/** Starts the speakers if they are not running, and keeps them so. Called as the reader presses Play: a phone allows sound only then. */
export function wakeSound(): void {
  const speakers = audio();
  // Refused while a call has the sound: `watch` sees that they do not run, and the reader is told.
  if (speakers.state !== "running") speakers.resume().catch(() => {});
  // Safari before 14.1 has no such sound: there the speakers are started, as before, and that is all.
  if (awake || typeof speakers.createConstantSource !== "function") return;
  awake = speakers.createConstantSource();
  awake.offset.value = 0;
  awake.connect(speakers.destination);
  awake.start();
}

/** Lets the speakers rest: nothing is read or awaited any more. */
export function restSound(): void {
  awake?.stop();
  awake?.disconnect();
  awake = null;
}

/** The speed the reader hears now, which is the one to make the coming sentences at. */
export const readingSpeed = (): number => speed;

function soundOf(clip: Clip): Sound {
  const ratio = speed / clip.speed;
  const made = sounds.get(clip);
  if (made?.ratio === ratio) return made;
  const samples = stretch(clip.audio, clip.sampleRate, ratio);
  const buffer = audio().createBuffer(1, Math.max(1, samples.length), clip.sampleRate);
  buffer.copyToChannel(samples, 0);
  const sound = { ratio, buffer, voiced: voicedIn(samples, clip.sampleRate) };
  sounds.set(clip, sound);
  return sound;
}

/** Where in the clip the voice is at the time `when`, in the clip's own seconds. */
const positionAt = ({ at, begin, sound }: Placed, when: number): number => (begin + when - at) * sound.ratio;
/** When the voice's last sound in this sentence ends. */
const endOf = ({ at, begin, sound }: Placed): number => at + sound.voiced.to - begin;

/** A held sentence is moved to an earlier start only for a gain that can be heard. */
const SOONER = 0.25;

/** Puts a sentence whose clip is made on the clock: at the time it is due, or as soon as can be when that has passed. */
function place(line: Line): void {
  if (!line.clip) return;
  const sound = soundOf(line.clip);
  const { currentTime, destination } = audio();
  // From its middle at that very place; from its beginning with a moment of the silence before its first sound.
  const begin = line.position === null ? Math.max(0, sound.voiced.from - LEAD) : Math.min(line.position / sound.ratio, sound.buffer.duration);
  const early = line.position === null ? sound.voiced.from - begin : 0;
  const at = Math.max(currentTime + SOON, line.due - early);
  const gain = context!.createGain();
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(1, at + FADE);
  const source = context!.createBufferSource();
  source.buffer = sound.buffer;
  source.connect(gain);
  gain.connect(destination);
  // The browser's own word that the sound is over, not a timer: a tab in the background has its timers slowed.
  source.onended = () => {
    if (line.placed?.source === source) finish(line);
  };
  source.start(at, begin);
  line.due = at + early;
  line.placed = { sound, source, gain, at, begin };
}

/** Takes a sentence off the clock at the time `when`, fading what is being heard. */
function lift(line: Line, when: number): void {
  const placed = line.placed;
  if (!placed) return;
  line.placed = null;
  placed.source.onended = null;
  if (when > placed.at) {
    placed.gain.gain.cancelScheduledValues(when);
    placed.gain.gain.setValueAtTime(1, when);
    placed.gain.gain.linearRampToValueAtTime(0, when + FADE);
  }
  placed.source.stop(when > placed.at ? when + FADE : 0);
}

/** Puts the coming sentence on the clock, once it is made and the end of the one before it is known. */
function placeNext(): void {
  if (!next?.clip || next.placed) return;
  const before = current ? current.placed && endOf(current.placed) : endedAt;
  if (before === null) return;
  next.due = before + next.silence / speed;
  place(next);
}

function finish(line: Line): void {
  if (line.placed) endedAt = endOf(line.placed);
  line.over = true;
  // The sentence after it, already read before the page took it up: its own reader is told when it comes for it.
  if (line !== current) return;
  current = null;
  clearInterval(timer);
  placeNext();
  line.handlers?.onEnd();
}

function forget(line: Line | null): void {
  if (line && context) lift(line, context.currentTime);
}

function follow(line: Line): void {
  const placed = line.placed;
  if (!placed || !context) return;
  // What is heard now left the clock a moment ago; wireless headphones add a fifth of a second.
  const heard = context.currentTime - (context.outputLatency || 0);
  if (heard < placed.at) return;
  const position = positionAt(placed, heard);
  let reached = line.word;
  while ((line.words[reached + 1]?.at ?? Infinity) <= position) reached++;
  if (reached === line.word) return;
  line.word = reached;
  const word = line.words[reached];
  if (word) line.handlers?.onWord?.(word.start, word.length);
}

/**
 * Tells the sentence's reader when the sound is taken away and when it is back, and when the sentence keeps them waiting.
 * The clock stands still while the sound is away, so a call makes no sentence late.
 */
function watch(line: Line): void {
  const running = audio().state === "running";
  line.ran ||= running;
  const cut = !running && (line.ran || performance.now() - line.asked > START_MS);
  if (cut !== line.cut) {
    line.cut = cut;
    line.handlers?.onCut?.(cut);
  }
  const now = audio().currentTime;
  // A sentence held back starts sooner once what it waited for has come: the wait is asked again, and only ever shortened.
  if (line.held && line.placed && now < line.placed.at - SOON) {
    const sooner = now + (line.handlers?.hold?.() ?? 0);
    if (sooner < line.due - SOONER) {
      lift(line, now);
      line.due = sooner;
      place(line);
      // The sentence after it was put behind the later start.
      if (next?.placed) {
        lift(next, now);
        placeNext();
      }
    }
  }
  const late = line.placed ? line.held && now < line.placed.at : now - line.due > NOTED;
  if (late !== line.late) {
    line.late = late;
    line.handlers?.onLate?.(late);
  }
}

/** The clip of a sentence is made: finds its words, and where to begin when it is read from its middle. */
function take(line: Line, clip: Clip, from = 0): void {
  line.clip = clip;
  line.words = wordTimes(line.text, voicedIn(clip.audio, clip.sampleRate));
  if (from === 0) return;
  if (held?.clip === clip && held.from === from) {
    line.position = held.position;
    held = null;
    return;
  }
  const begun = line.words.filter((word) => word.start <= from);
  line.position = begun[begun.length - 1]?.at ?? 0;
}

const newLine = (text: string, silence: number): Line => ({
  text,
  silence,
  clip: null,
  due: 0,
  position: null,
  placed: null,
  words: [],
  word: -1,
  over: false,
  handlers: null,
  asked: 0,
  ran: false,
  cut: false,
  late: false,
  held: false,
});

/**
 * Reads a sentence after `silence` seconds (at the normal speed) of the last one, or carries on with the one already
 * placed there. `from` is the word to begin at; a sentence stopped at that word goes on exactly where it stopped.
 * `clip` is asked for only when the sentence is not made yet. Returns a function that stops it.
 */
export function read(
  { text, silence, from }: { text: string; silence: number; from: number },
  clip: () => Promise<Clip>,
  handlers: Handlers,
): () => void {
  wakeSound();
  const now = audio().currentTime;
  forget(current);
  let line = next;
  next = null;
  if (!line || line.text !== text || from > 0) {
    forget(line);
    line = newLine(text, silence);
  }
  const reading = line;
  current = reading;
  reading.handlers = handlers;
  reading.asked = performance.now();
  reading.ran = audio().state === "running";
  if (!reading.placed) {
    // Counted from the end of the last sentence's sound, however long ago the page was told of it.
    reading.due = silence > 0 ? (endedAt ?? now) + silence / speed : now;
  }
  if (reading.over) {
    queueMicrotask(() => {
      if (current === reading) finish(reading);
    });
  } else if (!reading.placed) {
    clip().then(
      (made) => {
        if (current !== reading || reading.placed) return;
        take(reading, made, from);
        // It kept the reader waiting. A little longer may keep reading from stopping again after it: that wait is put
        // on the speakers' clock with the sound, so it ends on time in a tab in the background too.
        const clock = audio().currentTime;
        const hold = clock - reading.due > NOTED ? (handlers.hold?.() ?? 0) : 0;
        if (hold > 0) {
          reading.due = clock + hold;
          reading.held = true;
        }
        place(reading);
        placeNext();
      },
      () => {
        if (current !== reading) return;
        current = null;
        clearInterval(timer);
        handlers.onFail(Math.max(0, reading.due - audio().currentTime));
      },
    );
  }
  clearInterval(timer);
  // An interval, not animation frames: a page in the background still reads aloud.
  timer = setInterval(() => {
    watch(reading);
    follow(reading);
  }, 40);

  return () => {
    if (current === reading) {
      const placed = reading.placed;
      const time = audio().currentTime;
      if (placed && reading.clip && time > placed.at) held = { clip: reading.clip, from: reading.words[reading.word]?.start ?? 0, position: positionAt(placed, time) };
      quiet();
      return;
    }
    // It had been read to its end. The page takes up the sentence placed after it in the same turn, if reading goes on.
    const after = next;
    queueMicrotask(() => {
      if (after && next === after) quiet();
    });
  };
}

/** Names the sentence that comes after the one being read, and the silence between them; `clip` is its sound, once made. */
export function readNext({ text, silence }: { text: string; silence: number }, clip: Promise<Clip>): void {
  forget(next);
  const line = newLine(text, silence);
  next = line;
  clip.then(
    (made) => {
      if (line.clip || line.over || (next !== line && current !== line)) return;
      take(line, made);
      if (next === line) placeNext();
      else {
        place(line);
        placeNext();
      }
    },
    // Reading it is what asks again, or says that it cannot be made.
    () => {},
  );
}

/** Stops every sentence, the one to come included. */
export function quiet(): void {
  clearInterval(timer);
  forget(current);
  forget(next);
  current = null;
  next = null;
  endedAt = null;
}

/** Reads at a new speed from now on, in the middle of the sound being heard. */
export function setSpeed(to: number): void {
  if (to === speed) return;
  const before = speed;
  speed = to;
  if (!context) return;
  const line = current ?? next;
  if (!line) return;
  // Made before the clock is read: on a slow phone it takes a moment, while the old speed goes on.
  if (line.clip) soundOf(line.clip);
  const now = context.currentTime;
  const placed = line.placed;
  if (placed && now + SOON > line.due) {
    const at = now + SOON;
    line.position = positionAt(placed, at);
    line.due = at;
    lift(line, at);
    place(line);
  } else {
    // Still in the silence before it: what is left of that goes at the new speed too.
    line.due = now + Math.max(0, line.due - now) * (before / to);
    if (placed) {
      lift(line, now);
      place(line);
    }
  }
  if (next && next !== line) {
    lift(next, now);
    placeNext();
  }
}
