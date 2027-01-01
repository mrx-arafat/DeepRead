// A phrase as the server takes it (shared/hear.ts): 16 000 samples a second, each in 16 bits, low byte first.
// The microphone gives what the device records at, 44 100 or 48 000 mostly. The change is made here by hand: the
// browser's own way (OfflineAudioContext at 16 000) is refused by some Safaris, and this one can be tested.
import { HEAR_RATE } from "../../shared/hear.ts";

/** How far the filter looks to each side, in samples of the slower of the two rates. */
const REACH = 12;
/** A new sample falls between two old ones: the filter is worked out for this many places between them, once. */
const PLACES = 128;

/** `sound`, recorded at `rate` samples a second, at HEAR_RATE. What a slower rate cannot hold is taken out first. */
export function atHearRate(sound: Float32Array, rate: number): Float32Array {
  if (rate === HEAR_RATE || sound.length === 0) return sound;
  const step = rate / HEAR_RATE;
  // Below 1 when the sound gets slower: the filter then lets through only what 16 000 samples a second can hold.
  const keep = Math.min(1, HEAR_RATE / rate);
  const reach = Math.ceil(REACH / keep);
  const width = 2 * reach + 1;
  const filters = new Map<number, Float32Array>();
  const filterAt = (place: number): Float32Array => {
    let filter = filters.get(place);
    if (filter) return filter;
    filter = new Float32Array(width);
    for (let k = 0; k < width; k += 1) {
      const away = k - reach - place / PLACES;
      const turn = Math.PI * keep * away;
      // The ideal filter, faded out to its ends so that it can stop there.
      if (Math.abs(away) < reach) filter[k] = (turn === 0 ? 1 : Math.sin(turn) / turn) * (0.5 + 0.5 * Math.cos((Math.PI * away) / reach));
    }
    filters.set(place, filter);
    return filter;
  };
  const out = new Float32Array(Math.max(1, Math.round(sound.length / step)));
  for (let i = 0; i < out.length; i += 1) {
    const at = i * step;
    let before = Math.floor(at);
    let place = Math.round((at - before) * PLACES);
    if (place === PLACES) {
      before += 1;
      place = 0;
    }
    const filter = filterAt(place);
    const first = Math.max(0, before - reach);
    const last = Math.min(sound.length - 1, before + reach);
    let sum = 0;
    let weight = 0;
    for (let n = first; n <= last; n += 1) {
      const part = filter[n - before + reach]!;
      sum += part * sound[n]!;
      weight += part;
    }
    out[i] = weight === 0 ? 0 : sum / weight;
  }
  return out;
}

/** `sound` as the bytes that are sent. Anything louder than the loudest is held at the loudest. */
export function asBytes(sound: Float32Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(sound.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < sound.length; i += 1) view.setInt16(i * 2, Math.round(Math.max(-1, Math.min(1, sound[i]!)) * 32767), true);
  return bytes;
}
