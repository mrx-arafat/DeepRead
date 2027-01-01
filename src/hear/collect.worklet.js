// Hands the microphone's sound to the page, a piece at a time (microphone.ts). In a file of its own, and plain
// JavaScript: the browser loads a sound worklet by its address and runs it as it is, away from the page.
class Collect extends AudioWorkletProcessor {
  constructor(options) {
    super();
    // `sampleRate` is the worklet's own word for how many samples a second the device records.
    this.size = Math.round(sampleRate * options.processorOptions.seconds);
    this.piece = new Float32Array(this.size);
    this.at = 0;
  }

  process(inputs) {
    const sound = inputs[0][0];
    if (!sound) return true;
    let from = 0;
    while (from < sound.length) {
      const fit = Math.min(sound.length - from, this.size - this.at);
      this.piece.set(sound.subarray(from, from + fit), this.at);
      this.at += fit;
      from += fit;
      if (this.at === this.size) {
        this.port.postMessage(this.piece, [this.piece.buffer]);
        this.piece = new Float32Array(this.size);
        this.at = 0;
      }
    }
    return true;
  }
}
registerProcessor("collect", Collect);
