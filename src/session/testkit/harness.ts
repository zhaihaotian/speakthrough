// One call builds a whole session on fakes, with time driven by hand.

import { DEFAULT_ROUTING, DEFAULT_STYLE } from '@/contracts';
import type {
  CreatePolicy, InterviewerStyle, Problem, RoutingPolicy, SessionDeps, SessionRecord, SessionStore, SessionView,
  SpeechEngine,
} from '@/contracts';
import { createController } from '../controller';
import { FakeClock, flush } from './clock';
import { FakeAi, FakeMeter, FakeRunner } from './fakes';
import { ScriptedPolicy } from './scriptedPolicy';
import { TEST_PROBLEM } from './problem';
import { FakeSpeaker, FakeSpeech } from './speech';

export interface HarnessOptions {
  style?: Partial<InterviewerStyle>;
  debug?: boolean;
  online?: boolean;
  problem?: Problem;
  routing?: Partial<RoutingPolicy>;
  /** A real policy instead of the scripted one (`policy` in the result is then unused). */
  createPolicy?: CreatePolicy;
  /** SessionDeps.speechEngine (default 'nano'). */
  speechEngine?: SpeechEngine;
}

export const STARTED_AT = 1_800_000_000_000;

export function setup(options: HarnessOptions = {}) {
  const clock = new FakeClock();
  const ai = new FakeAi();
  const speech = new FakeSpeech();
  const speaker = new FakeSpeaker();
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
    ai, speech, speaker, runner, meter,
    routing: () => routing,
    online: () => world.online,
    speechEngine: options.speechEngine ?? 'nano',
    persist: async (record) => { persisted.push(record); },
    now: clock.now,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    debug: options.debug ?? false,
  };

  const session: SessionStore = createController(deps, {
    createPolicy: options.createPolicy ?? (() => policy),
    wallClock: () => STARTED_AT,
  });

  return {
    session, deps, clock, ai, speech, speaker, runner, meter, policy, persisted, world, routing,
    actions: session.actions,
    view: (): SessionView => session.getState(),
    /** Lets everything already in motion finish, without moving the clock. */
    settle: flush,
    /** Starts the interview and waits until the opening has been handled. */
    async start(): Promise<void> {
      await session.actions.start();
      await flush();
    },
    /** One typed turn (the test API), then `ms` of clock for everything it triggers. */
    async say(text: string, ms = 5000): Promise<void> {
      session.actions.say(text);
      await clock.advance(ms);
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
