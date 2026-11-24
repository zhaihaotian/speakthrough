// The AudioWorklet that copies the microphone off the audio thread. It does nothing but batch raw
// samples and say on which audio frame each batch ended; resampling, the ring buffer and the VAD run
// on the main thread where they can be tested. Shipped as source text and loaded from a Blob URL so
// the bundler needs no worklet support.

export const WORKLET_NAME = 'speakthrough-capture';

/** About 21 ms at 48 kHz: few enough messages, short enough for the VAD's 20 ms frames. */
const BATCH = 1024;

export const WORKLET_SOURCE = `
class SpeakthroughCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(${BATCH});
    this.n = 0;
  }
  process(inputs) {
    const input = inputs[0];
    const ch = input && input[0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.buf[this.n++] = ch[i];
      if (this.n === this.buf.length) {
        this.port.postMessage({ samples: this.buf, endFrame: currentFrame + i + 1 }, [this.buf.buffer]);
        this.buf = new Float32Array(${BATCH});
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('${WORKLET_NAME}', SpeakthroughCapture);
`;

let cachedUrl: string | null = null;

/** A Blob URL for the worklet module, made once per page. */
export function workletUrl(): string {
  cachedUrl ??= URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'application/javascript' }));
  return cachedUrl;
}

/** What the worklet posts. */
export interface WorkletChunk {
  samples: Float32Array;
  /** Audio frame (context sample index) just after the last sample. */
  endFrame: number;
}
