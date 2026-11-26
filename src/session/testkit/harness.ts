// One call builds a whole session on fakes, with time driven by hand.

import { DEFAULT_ROUTING, DEFAULT_STYLE } from '@/contracts';
import type {
  CreatePolicy, InterviewMode, InterviewerStyle, OnDeviceState, Problem, RoutingPolicy, SessionDeps, SessionRecord, SessionStore,
  SessionView,
} from '@/contracts';
import { createController } from '../controller';
import { FakeClock, flush } from './clock';
import { FakeAi, FakeMeter, FakeRunner } from './fakes';
import { ScriptedPolicy } from './scriptedPolicy';
import { TEST_PROBLEM } from './problem';
import { FakeSpeaker, FakeSpeech, FakeZh } from './speech';

export interface HarnessOptions {
  style?: Partial<InterviewerStyle>;
  headphones?: boolean;
  debug?: boolean;
  online?: boolean;
  onDevice?: OnDeviceState;
  /** SessionDeps.cloudMode: the user agreed to cloud mode on a machine without an on-device model. */
  cloudMode?: boolean;
  /** SessionDeps.voiceMuted: how the shared Speaker was left. */
  voiceMuted?: boolean;
  problem?: Problem;
  routing?: Partial<RoutingPolicy>;
  /** A real policy instead of the scripted one (`policy` in the result is then unused). */
  createPolicy?: CreatePolicy;
  /** v0.3: SessionDeps.interviewMode ('hybrid' runs the v0.3 turn path; absent or null the iteration-1 path). */
  interviewMode?: InterviewMode | null;
  /** v0.3: SessionDeps.onDeviceAudio. */
  onDeviceAudio?: OnDeviceState;
  /** SessionDeps.interviewer ('lead': the model interviewer). */
  interviewer?: 'lead' | null;
}

export const STARTED_AT = 1_800_000_000_000;

export function setup(options: HarnessOptions = {}) {
  const clock = new FakeClock();
  const ai = new FakeAi();
  const speech = new FakeSpeech();
  const speaker = new FakeSpeaker();
  const zh = new FakeZh();
  const runner = new FakeRunner();
  const meter = new FakeMeter();
  const policy = new ScriptedPolicy();
  const persisted: SessionRecord[] = [];
  const world = { online: options.online ?? true };
  const routing: RoutingPolicy = { ...DEFAULT_ROUTING, ...options.routing };
  ai.meter = meter;
  speech.clock = clock.now;

  const deps: SessionDeps = {
    problem: options.problem ?? TEST_PROBLEM,
    style: { ...DEFAULT_STYLE, ...options.style },
    ai, speech, speaker, zh, runner, meter,
    routing: () => routing,
    online: () => world.online,
    onDevice: options.onDevice ?? 'available',
    persist: async (record) => { persisted.push(record); },
    now: clock.now,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    debug: options.debug ?? false,
    headphones: options.headphones ?? false,
    ...(options.cloudMode === undefined ? {} : { cloudMode: options.cloudMode }),
    ...(options.voiceMuted === undefined ? {} : { voiceMuted: options.voiceMuted }),
    ...(options.interviewMode === undefined ? {} : { interviewMode: options.interviewMode }),
    ...(options.onDeviceAudio === undefined ? {} : { onDeviceAudio: options.onDeviceAudio }),
    ...(options.interviewer === undefined ? {} : { interviewer: options.interviewer }),
  };

  const session: SessionStore = createController(deps, {
    createPolicy: options.createPolicy ?? (() => policy),
    wallClock: () => STARTED_AT,
  });

  return {
    session, deps, clock, ai, speech, speaker, zh, runner, meter, policy, persisted, world, routing,
    actions: session.actions,
    view: (): SessionView => session.getState(),
    /** Lets everything already in motion finish, without moving the clock. */
    settle: flush,
    /** Starts the interview and waits until the opening has been handled. */
    async start(): Promise<void> {
      await session.actions.start();
      await flush();
    },
    /** One finished spoken utterance, then everything it triggers. */
    async hear(text: string): Promise<void> {
      speech.final(text);
      await flush();
    },
    /** Lines of the transcript as "who: text", for compact assertions. */
    transcript(): string[] {
      return session.getState().lines.map((l) => `${l.who}: ${l.text}`);
    },
    interviewerLines(): string[] {
      return session.getState().lines.filter((l) => l.who === 'interviewer').map((l) => l.text);
    },
    systemLines(): string[] {
      return session.getState().lines.filter((l) => l.who === 'system').map((l) => l.text);
    },
  };
}

export type Harness = ReturnType<typeof setup>;
