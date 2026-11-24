// Streaming conversion of the AudioContext's rate (usually 48 kHz, or 16 kHz when Chrome honours
// the requested rate) to 16 kHz. Downsampling averages each output period (a box filter: cheap and
// enough to keep speech-band aliasing out); upsampling interpolates linearly.

export class Resampler {
  private readonly step: number;
  /** Input samples consumed so far. */
  private consumed = 0;
  /** Input position (in samples) where the current output period ends. */
  private boundary: number;
  private acc = 0;
  private count = 0;
  /** Upsampling: the last input sample and the next output position. */
  private prev = 0;
  private outPos = 0;

  constructor(readonly fromRate: number, readonly toRate = 16_000) {
    this.step = fromRate / toRate;
    this.boundary = this.step;
  }

  push(input: Float32Array): Float32Array {
    if (this.step === 1) return input.slice();
    return this.step > 1 ? this.down(input) : this.up(input);
  }

  private down(input: Float32Array): Float32Array {
    const out = new Float32Array(Math.ceil(input.length / this.step) + 1);
    let n = 0;
    for (let i = 0; i < input.length; i++) {
      this.acc += input[i] ?? 0;
      this.count += 1;
      this.consumed += 1;
      if (this.consumed >= this.boundary) {
        out[n++] = this.acc / this.count;
        this.acc = 0;
        this.count = 0;
        this.boundary += this.step;
      }
    }
    return out.subarray(0, n);
  }

  private up(input: Float32Array): Float32Array {
    const out: number[] = [];
    for (let i = 0; i < input.length; i++) {
      const cur = input[i] ?? 0;
      // Output samples that fall between the previous input sample (consumed - 1) and this one.
      while (this.outPos <= this.consumed) {
        const frac = this.outPos - (this.consumed - 1);
        out.push(this.consumed === 0 ? cur : this.prev + (cur - this.prev) * frac);
        this.outPos += this.step;
      }
      this.prev = cur;
      this.consumed += 1;
    }
    return Float32Array.from(out);
  }
}
