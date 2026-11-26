// Test support for the AI layer: a scripted ModelPort, a manual clock and a recording meter.
// Imported by *.test.ts files only (here and in other workstreams); never by production code.

import { DEFAULT_ROUTING, EMPTY_METER } from '@/contracts';
import type { AiDeps, CallRecord, InferenceModeName, Meter, RoutingPolicy, TaskIO, TaskName } from '@/contracts';
import { APPROACHES, AVOID, EXAMPLES, FACTS, FOLLOW_UPS, HINT_LEADING, STATEMENT } from './fixtures';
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

/**
 * A ModelPort that behaves like the SDK's hybrid modes: ONLY_ON_DEVICE never reaches the cloud,
 * PREFER_ON_DEVICE uses the device when the model is available and the cloud otherwise.
 */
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
    const onDevice = req.mode === 'ONLY_ON_DEVICE' || (req.mode === 'PREFER_ON_DEVICE' && this.availability === 'available');
    if (onDevice) {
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

export function routingWith(patch: Partial<RoutingPolicy> = {}, modes: Partial<Record<TaskName, InferenceModeName>> = {}): RoutingPolicy {
  const tasks = { ...DEFAULT_ROUTING.tasks };
  for (const [task, mode] of Object.entries(modes) as [TaskName, InferenceModeName][]) tasks[task] = { mode };
  return { ...DEFAULT_ROUTING, ...patch, tasks };
}

export interface TestWorld {
  deps: AiDeps;
  meter: RecordingMeter;
  /** Mutable switches read by the deps. */
  state: { online: boolean; cloudAllowed: boolean; routing: RoutingPolicy; clock: number; getAiCalls: number };
}

export function testWorld(initial: Partial<TestWorld['state']> = {}): TestWorld {
  const meter = recordingMeter();
  const state = { online: true, cloudAllowed: false, routing: routingWith(), clock: 0, getAiCalls: 0, ...initial };
  const deps: AiDeps = {
    getAi: () => { state.getAiCalls += 1; return {}; },
    routing: () => state.routing,
    meter,
    online: () => state.online,
    cloudAllowedForPrivate: () => state.cloudAllowed,
    sessionClock: () => state.clock,
  };
  return { deps, meter, state };
}

/** JSON a model would return, as text. */
export const json = (value: unknown): string => JSON.stringify(value);

// ---- ready-made inputs --------------------------------------------------------------------------

// Wave 12: howToSay left PRIVATE_TASKS (it is a SPOKEN_TEXT_TASKS task: below) and coachTurns joined it.
type PrivateTask = 'classifyUtterance' | 'classifyApproach' | 'answerClarification' | 'interviewerReply' | 'pickHint' | 'polishEnglish' | 'pickFollowUp' | 'coachTurns' | 'refineTurn';

/** One valid input per on-device task that no prefilter answers, so a model is really needed. */
export const PRIVATE_INPUTS: { [K in PrivateTask]: TaskIO[K]['in'] } = {
  classifyUtterance: { utterance: 'so the window keeps growing while the letters are new', recent: [], pending: null, coding: false, edgeCases: [] },
  classifyApproach: { utterance: 'I move two ends over the string', recent: [], approaches: APPROACHES },
  answerClarification: { question: 'Can the string be empty?', recent: [], statement: STATEMENT, examples: EXAMPLES, facts: FACTS, avoid: AVOID, secLeft: 600 },
  interviewerReply: { move: 'askComplexity', canonical: "What's the time complexity?", recent: [{ who: 'you', text: 'then I return the best length' }], strictness: 'strict' },
  pickHint: { level: 2, rung: HINT_LEADING, recent: [{ who: 'you', text: 'I do not know what to do with the left side' }], code: '' },
  polishEnglish: { utterance: 'I will use a set to remember the chars I already see' },
  pickFollowUp: { followUps: FOLLOW_UPS, secLeft: 1200, summary: 'optimal solution, complexity discussed' },
  coachTurns: {
    problemTitle: 'Longest Substring Without Repeating Characters',
    turns: [
      { id: 't1', text: 'so I will use the set for remember the chars I already see', before: 'How would you approach it?' },
      { id: 't2', text: 'okay', before: 'Sounds good. Go ahead and code it.' },
    ],
  },
  refineTurn: { text: 'I will use a hash mat for the window', vocabulary: ['hash map', 'sliding window'] },
};

/** A well-formed model answer for each of those inputs. */
export const MODEL_REPLIES: Record<PrivateTask, string> = {
  classifyUtterance: json({ category: 'approach', also: [], edgeIds: [] }),
  classifyApproach: json({ id: 'window-set', verdict: 'match' }),
  answerClarification: json({ answer: 'Yes, it can be empty. Return 0 in that case.' }),
  interviewerReply: json({ text: "And what's the time complexity of that?" }),
  pickHint: json({ text: "Let's stay with that moment: when you see a character that's already in your window, what has to happen to the window?" }),
  polishEnglish: json({ improve: true, said: 'the chars I already see', better: "the characters I've already seen", why: 'verb tense' }),
  pickFollowUp: json({ index: 1 }),
  coachTurns: json({ items: [{ id: 't1', meant: 'I will keep the characters I have already seen in a set.', better: "I'll use a set to remember the characters I've already seen.", why: 'verb tense' }] }),
  refineTurn: json({ text: 'I will use a hash map for the window' }),
};

export const PRIVATE_TASK_NAMES = Object.keys(PRIVATE_INPUTS) as PrivateTask[];

/** Wave 12: SPOKEN_TEXT_TASKS (the text of what was just said; the cloud first on any machine). */
type SpokenTextTask = 'howToSay';
export const SPOKEN_TEXT_INPUTS: { [K in SpokenTextTask]: TaskIO[K]['in'] } = {
  howToSay: { english: 'The left boundary can only move to the right', recent: [] },
};
export const SPOKEN_TEXT_REPLIES: Record<SpokenTextTask, string> = {
  howToSay: json({ say: 'The left edge only moves forward.', alts: ['Left never moves backwards.'] }),
};
export const SPOKEN_TEXT_TASK_NAMES = Object.keys(SPOKEN_TEXT_INPUTS) as SpokenTextTask[];
