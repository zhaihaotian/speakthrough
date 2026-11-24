// Energy voice activity detection on the 16 kHz capture: is the candidate making sound right now,
// and when did they last. The session's close timers run on lastVoiceAt, so it must not be moved by
// a cough-length click (attack) and must not flicker between words (hangover).
//
// The noise floor is a minimum tracker over the last few seconds (minimum statistics): even fast
// speech has quiet gaps between words, so the minimum follows the room, not the voice.

const RATE_PER_MS = 16;

export interface VadConfig {
  frameMs: number;
  /** Voiced frames in a row before voice counts as started. */
  attackMs: number;
  /** Quiet frames in a row before voice counts as stopped. */
  hangoverMs: number;
  /** A frame is voiced when its RMS exceeds the floor by this factor ... */
  ratio: number;
  /** ... and this absolute RMS (full scale = 1). */
  minRms: number;
  /** The floor is the quietest frame within about this window. */
  floorWindowMs: number;
}

export const VAD_DEFAULTS: VadConfig = {
  frameMs: 20,
  attackMs: 100,
  hangoverMs: 300,
  ratio: 3,
  minRms: 0.005,
  floorWindowMs: 3000,
};

const FLOOR_BLOCK_MS = 500;
/** Digital silence must not make every whisper of noise look like a factor-3 jump. */
const FLOOR_MIN = 0.0005;

export class EnergyVad {
  private readonly cfg: VadConfig;
  private readonly frameLen: number;
  private readonly frame: Float32Array;
  private filled = 0;
  private voicedRun = 0;
  private quietRun = 0;
  private activeNow = false;
  private gated = false;
  private last = 0;
  private blockMins: number[] = [];
  private blockMin = Infinity;
  private blockFrames = 0;
  private readonly onChange: (active: boolean) => void;

  constructor(onChange: (active: boolean) => void, config: Partial<VadConfig> = {}) {
    this.cfg = { ...VAD_DEFAULTS, ...config };
    this.frameLen = Math.round(this.cfg.frameMs * RATE_PER_MS);
    this.frame = new Float32Array(this.frameLen);
    this.onChange = onChange;
  }

  get active(): boolean { return this.activeNow; }

  /** performance.now() at the end of the last voiced frame; 0 before any voice. */
  get lastVoiceAt(): number { return this.last; }

  /** The current noise floor (RMS). */
  get floor(): number {
    const mins = this.blockFrames > 0 ? [...this.blockMins, this.blockMin] : this.blockMins;
    const min = mins.length > 0 ? Math.min(...mins) : FLOOR_MIN;
    return Math.max(FLOOR_MIN, min);
  }

  /**
   * While gated (the interviewer is speaking without headphones, or the Chinese hold), frames still
   * teach the floor but never count as voice: no lastVoiceAt update, no events. Entering the gate
   * ends an open voice first.
   */
  setGate(gated: boolean): void {
    if (gated === this.gated) return;
    if (gated && this.activeNow) this.change(false);
    this.gated = gated;
    this.voicedRun = 0;
    this.quietRun = 0;
  }

  /** 16 kHz samples whose last one was captured at `endAt` (performance.now()). */
  push(samples: Float32Array, endAt: number): void {
    const n = samples.length;
    for (let i = 0; i < n; i++) {
      this.frame[this.filled++] = samples[i] ?? 0;
      if (this.filled === this.frameLen) {
        this.filled = 0;
        this.onFrame(endAt - (n - 1 - i) / RATE_PER_MS);
      }
    }
  }

  private onFrame(frameEnd: number): void {
    let sum = 0;
    for (let i = 0; i < this.frameLen; i++) {
      const s = this.frame[i] ?? 0;
      sum += s * s;
    }
    const rms = Math.sqrt(sum / this.frameLen);
    const floor = this.floor;
    this.learnFloor(rms);
    if (this.gated) return;

    const voiced = rms > Math.max(floor * this.cfg.ratio, this.cfg.minRms);
    if (voiced) {
      this.quietRun = 0;
      this.voicedRun += 1;
      if (this.activeNow) {
        this.last = frameEnd;
      } else if (this.voicedRun * this.cfg.frameMs >= this.cfg.attackMs) {
        this.last = frameEnd;
        this.change(true);
      }
      return;
    }
    this.voicedRun = 0;
    if (!this.activeNow) return;
    this.quietRun += 1;
    if (this.quietRun * this.cfg.frameMs >= this.cfg.hangoverMs) this.change(false);
  }

  private learnFloor(rms: number): void {
    this.blockMin = Math.min(this.blockMin, rms);
    this.blockFrames += 1;
    if (this.blockFrames * this.cfg.frameMs < FLOOR_BLOCK_MS) return;
    this.blockMins.push(this.blockMin);
    const keep = Math.max(1, Math.round(this.cfg.floorWindowMs / FLOOR_BLOCK_MS));
    if (this.blockMins.length > keep) this.blockMins.shift();
    this.blockMin = Infinity;
    this.blockFrames = 0;
  }

  private change(active: boolean): void {
    this.activeNow = active;
    this.quietRun = 0;
    this.onChange(active);
  }
}
