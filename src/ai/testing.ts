// Test support for the AI layer: a scripted ModelPort, a manual clock and a recording meter.
// Imported by *.test.ts files only (here and in other workstreams); never by production code.

import { DEFAULT_ROUTING, EMPTY_METER } from '@/contracts';
import type { AiDeps, CallRecord, CloudTaskName, DeviceTaskName, Meter, RoutingPolicy, TaskIO } from '@/contracts';
import { ModelError } from './port';
import type { GenerateRequest, GenerateResult, ModelPort, Timers, TtsChunk, TtsRequest } from './port';

/** A clock that only moves when the test says so. */
export class ManualTimers implements Timers {
  private time = 0;
  private nextId = 1;
  private queue: { at: number; id: number; fn: () => void }[] = [];

  now = (): number => this.time;

  setTimer = (fn: () => void, ms: number): (() => void) => {
    const id = this.nextId;
    this.nextId += 1;
    this.queue.push({ at: this.time + ms, id, fn });
    return () => { this.queue = this.queue.filter((item) => item.id !== id); };
  };

  /** Timers that are set and neither fired nor cancelled: must be 0 after every call (no leaks). */
  get pending(): number {
    return this.queue.length;
  }

  /** Moves the clock forward, firing due timers in order, letting promises settle in between. */
  async advance(ms: number): Promise<void> {
    const target = this.time + ms;
    for (;;) {
      await settle();
      const due = this.queue.filter((item) => item.at <= target).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!due) break;
      this.queue = this.queue.filter((item) => item.id !== due.id);
      this.time = due.at;
      due.fn();
    }
    this.time = target;
    await settle();
  }
}

/** Lets every already-resolved promise chain run. No wall-clock waiting. */
export function settle(): Promise<void> {
  return new Promise<void>((resolve) => { setImmediate(resolve); });
}

export const NEVER = new Promise<never>(() => {});

type Reply = string | Promise<string>;

/** A ModelPort that behaves like the SDK's two modes: ONLY_ON_DEVICE never reaches the cloud, ONLY_IN_CLOUD never the device. */
export class FakePort implements ModelPort {
  availability: AvailabilityStatus | 'unsupported' = 'available';
  /** Every generate() request, in order. */
  calls: GenerateRequest[] = [];
  /** Cloud models that were actually asked, in order. */
  cloudAsked: string[] = [];
  deviceAsked = 0;
  availabilityAsked = 0;
  ttsRequests: TtsRequest[] = [];

  /** What the on-device model does. Throw a ModelError to fail; return NEVER to hang. */
  device: (req: GenerateRequest) => Reply = () => { throw new ModelError('device', 'on-device model not scripted'); };
  /** What a cloud model does. */
  cloud: (model: string, req: GenerateRequest) => Reply = () => { throw new ModelError('http', 'cloud not scripted', 500); };
  tts: (req: TtsRequest) => AsyncIterable<TtsChunk> = () => { throw new ModelError('http', 'tts not scripted', 500); };
  probe: () => Promise<AvailabilityStatus | 'unsupported'> = () => Promise.resolve(this.availability);
  download: (onProgress: (fraction: number) => void) => Promise<void> = async () => {};

  async generate(req: GenerateRequest): Promise<GenerateResult> {
    this.calls.push(req);
    if (req.mode === 'ONLY_ON_DEVICE') {
      this.deviceAsked += 1;
      return { text: await this.device(req), source: 'on_device' };
    }
    const model = req.cloudModel ?? '';
    this.cloudAsked.push(model);
    return { text: await this.cloud(model, req), source: 'cloud', model };
  }

  ttsStream(req: TtsRequest): AsyncIterable<TtsChunk> {
    this.ttsRequests.push(req);
    return this.tts(req);
  }

  onDeviceAvailability(): Promise<AvailabilityStatus | 'unsupported'> {
    this.availabilityAsked += 1;
    return this.probe();
  }

  downloadOnDevice(onProgress: (fraction: number) => void): Promise<void> {
    return this.download(onProgress);
  }

  /** Requests that were allowed to leave the device: any mode other than ONLY_ON_DEVICE. */
  get cloudCapable(): GenerateRequest[] {
    return this.calls.filter((call) => call.mode !== 'ONLY_ON_DEVICE');
  }
}

export interface RecordingMeter extends Meter {
  records: CallRecord[];
}

export function recordingMeter(): RecordingMeter {
  const records: CallRecord[] = [];
  return {
    records,
    record: (call) => { records.push(call); },
    privacy: () => {},
    snapshot: () => EMPTY_METER,
    privacyLog: () => [],
    subscribe: () => () => {},
    reset: () => { records.length = 0; },
  };
}

export function routingWith(patch: Partial<RoutingPolicy> = {}, models: Partial<Record<CloudTaskName, string>> = {}): RoutingPolicy {
  return { ...DEFAULT_ROUTING, ...patch, models: { ...DEFAULT_ROUTING.models, ...patch.models, ...models } };
}

export interface TestWorld {
  deps: AiDeps;
  meter: RecordingMeter;
  /** Mutable switches read by the deps. */
  state: { online: boolean; routing: RoutingPolicy; clock: number; getAiCalls: number };
}

export function testWorld(initial: Partial<TestWorld['state']> = {}): TestWorld {
  const meter = recordingMeter();
  const state = { online: true, routing: routingWith(), clock: 0, getAiCalls: 0, ...initial };
  const deps: AiDeps = {
    getAi: () => { state.getAiCalls += 1; return {}; },
    routing: () => state.routing,
    meter,
    online: () => state.online,
    sessionClock: () => state.clock,
  };
  return { deps, meter, state };
}

/** JSON a model would return, as text. */
export const json = (value: unknown): string => JSON.stringify(value);

// ---- ready-made inputs --------------------------------------------------------------------------

/** One valid input per Gemini Nano task. */
export const DEVICE_INPUTS: { [K in DeviceTaskName]: TaskIO[K]['in'] } = {
  polishEnglish: { utterance: 'I will use a set to remember the chars I already see' },
  refineTurn: { text: 'I will use a hash mat for the window', vocabulary: ['hash map', 'sliding window'], problemTitle: 'Longest Substring', statement: 'Find the longest substring without repeating characters.' },
};

/** A well-formed model answer for each of those inputs. */
export const DEVICE_REPLIES: Record<DeviceTaskName, string> = {
  polishEnglish: json({ improve: true, said: 'the chars I already see', better: "the characters I've already seen", why: 'verb tense' }),
  refineTurn: json({ text: 'I will use a hash map for the window' }),
};

export const DEVICE_TASK_NAMES = Object.keys(DEVICE_INPUTS) as DeviceTaskName[];

/** The candidate's words go to the cloud only through these text tasks (the voice reads the interviewer's). */
type WordsTask = 'howToSay' | 'coachTurns';
export const CLOUD_INPUTS: { [K in WordsTask]: TaskIO[K]['in'] } = {
  howToSay: { zh: '左边界只能往右移', recent: [], problemTitle: 'Longest Substring Without Repeating Characters', vocabulary: ['sliding window'] },
  coachTurns: {
    problemTitle: 'Longest Substring Without Repeating Characters',
    turns: [
      { id: 't1', text: 'so I will use the set for remember the chars I already see', before: 'How would you approach it?' },
      { id: 't2', text: 'okay', before: 'Sounds good. Go ahead and code it.' },
    ],
  },
};
export const CLOUD_REPLIES: Record<WordsTask, string> = {
  howToSay: json({ meant: '左边界只能往右移', say: 'The left edge only moves forward.', alts: ['Left never moves backwards.'] }),
  coachTurns: json({ items: [{ id: 't1', meant: 'I will keep the characters I have already seen in a set.', better: "I'll use a set to remember the characters I've already seen.", why: 'verb tense' }] }),
};
