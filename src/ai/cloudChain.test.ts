import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiAbortedError, AiUnavailableError, DEFAULT_ROUTING } from '@/contracts';
import type { AiClient, ReportInput } from '@/contracts';
import { createClient } from './client';
import type { AiRunOpts } from './client';
import { STRONG_BUDGET_MS, classifyFailure, shortReason } from './cloudChain';
import type { AttemptInfo } from './cloudChain';
import { ModelError } from './port';
import { FakePort, ManualTimers, NEVER, PRIVATE_INPUTS, json, testWorld } from './testing';
import type { TestWorld } from './testing';

const [STRONG, FLASH, LITE] = DEFAULT_ROUTING.strongModelChain as [string, string, string];
const HIGH_DEMAND = new ModelError('http', '[500 ] This model is currently experiencing high demand. Please try again later.', 500);
const DAILY = new ModelError('http', '[429 ] Generate content requests per day limit exceeded on Free Tier, limit: 20', 429);

const REPORT_INPUT: ReportInput = {
  problem: { title: 'Longest substring', statement: 's' }, durationSec: 1500, style: { format: 'google', strictness: 'strict', allowRun: true },
  transcript: [{ t: 3, who: 'you', text: 'i keep a window' }], checklist: [], hintsUsed: 0, solutions: [], tips: [], selfAssessment: null,
};

let world: TestWorld;
let port: FakePort;
let timers: ManualTimers;
let client: AiClient;
let warnings: string[];

beforeEach(() => {
  world = testWorld();
  port = new FakePort();
  timers = new ManualTimers();
  client = createClient(world.deps, port, timers);
  warnings = [];
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => { warnings.push(args.map(String).join(' ')); });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function report(opts: AiRunOpts = {}): Promise<unknown> {
  return client.run('finalReport', REPORT_INPUT, opts).then((result) => result, (err: unknown) => err);
}

describe('failure classes', () => {
  it('reads the free-tier answers the first real run got', () => {
    expect(classifyFailure(HIGH_DEMAND)).toBe('busy');
    expect(classifyFailure(DAILY)).toBe('exhausted');
    expect(classifyFailure(new ModelError('http', 'Resource has been exhausted (e.g. check quota). per minute', 429))).toBe('busy');
    expect(classifyFailure(new ModelError('http', 'models/gemini-x is not found', 404))).toBe('gone');
    expect(classifyFailure(new ModelError('http', 'App Check token is invalid', 403))).toBe('stop');
    expect(classifyFailure(new ModelError('timeout', 'no answer within 11000 ms'))).toBe('slow');
    expect(classifyFailure(new ModelError('bad_output', 'not json'))).toBe('next');
    expect(classifyFailure(new ModelError('aborted', 'cancelled'))).toBe('stop');
  });

  it('words a failure in a few fixed words, never the server text', () => {
    expect(shortReason(HIGH_DEMAND)).toBe('500 high demand');
    expect(shortReason(DAILY)).toBe('429 daily limit exceeded');
    expect(shortReason(new ModelError('http', 'Invalid value at "contents": "the candidate said X"', 400))).toBe('400 request refused');
    expect(shortReason(new ModelError('bad_output', 'expected JSON, got: the candidate said X'))).toBe('bad_output unusable answer');
  });
});

describe('a busy cloud, for the report', () => {
  it('rounds over the chain with backoff, skips a model out of daily quota, and says what it tries', async () => {
    let liteCalls = 0;
    port.cloud = (model) => {
      if (model === STRONG) throw HIGH_DEMAND;
      if (model === FLASH) throw DAILY;
      liteCalls += 1;
      if (liteCalls === 1) throw HIGH_DEMAND;
      return json(validReport());
    };
    const attempts: AttemptInfo[] = [];
    const pending = report({ onAttempt: (info) => attempts.push(info) });
    await timers.advance(1_999);
    expect(port.cloudAsked).toEqual([STRONG, FLASH, LITE]);
    await timers.advance(1);
    await pending;
    // Round 2 after a 2 s pause, without the exhausted model.
    expect(port.cloudAsked).toEqual([STRONG, FLASH, LITE, STRONG, LITE]);
    expect(attempts.map((a) => [a.attempt, a.model, a.reason])).toEqual([
      [1, STRONG, ''], [2, FLASH, '500 high demand'], [3, LITE, '429 daily limit exceeded'], [4, STRONG, '500 high demand'], [5, LITE, '500 high demand'],
    ]);
    expect(attempts.every((a) => a.task === 'finalReport')).toBe(true);
    expect(warnings.slice(0, 3)).toEqual([
      `[ai] finalReport ${STRONG} 500 high demand`, `[ai] finalReport ${FLASH} 429 daily limit exceeded`, `[ai] finalReport ${LITE} 500 high demand`,
    ]);
  });

  it('answers with the model that worked; a later report does not ask the exhausted model again', async () => {
    port.cloud = (model) => {
      if (model === FLASH) throw DAILY;
      if (model === STRONG) throw HIGH_DEMAND;
      return json(validReport());
    };
    const first = await report();
    expect(first).toMatchObject({ source: 'cloud', model: LITE });
    port.cloudAsked = [];
    await report();
    expect(port.cloudAsked).toEqual([STRONG, LITE]);
  });

  it('gives up after about 75 seconds, with no try cut too short and no timer left behind', async () => {
    port.cloud = () => NEVER;
    const pending = report();
    await timers.advance(STRONG_BUDGET_MS + 15_000);
    const error = await pending;
    expect(error).toBeInstanceOf(AiUnavailableError);
    // Each try gets at most strongTimeoutMs, none is cut below a useful length, and together they
    // stay inside the budget, walking the chain in order.
    const timeouts = port.calls.map((c) => c.timeoutMs);
    expect(Math.max(...timeouts)).toBeLessThanOrEqual(DEFAULT_ROUTING.strongTimeoutMs);
    expect(Math.min(...timeouts)).toBeGreaterThanOrEqual(4_000);
    expect(timeouts.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(STRONG_BUDGET_MS);
    expect(port.cloudAsked.slice(0, 2)).toEqual([STRONG, FLASH]);
    expect(timers.pending).toBe(0);
  });

  it('when every model is out of daily quota, fails at once and says why', async () => {
    port.cloud = () => { throw DAILY; };
    const first = report();
    await timers.advance(20_000);
    expect(await first).toBeInstanceOf(AiUnavailableError);
    const asked = port.cloudAsked.length;
    expect(asked).toBe(3);
    const second = await report();
    expect(second).toBeInstanceOf(AiUnavailableError);
    expect((second as Error).message).toMatch(/daily limit/);
    expect(port.cloudAsked).toHaveLength(asked);
  });

  it('stops at once on a refusal that no other model would change', async () => {
    port.cloud = () => { throw new ModelError('http', 'App Check token is invalid', 403); };
    expect(await report()).toBeInstanceOf(AiUnavailableError);
    expect(port.cloudAsked).toEqual([STRONG]);
  });

  it('a cancel during the pause between rounds ends the run at once, with AiAbortedError', async () => {
    port.cloud = () => { throw HIGH_DEMAND; };
    const controller = new AbortController();
    const pending = report({ signal: controller.signal });
    await timers.advance(1_000);
    controller.abort();
    expect(await pending).toBeInstanceOf(AiAbortedError);
    expect(port.cloudAsked).toEqual([STRONG, FLASH, LITE]);
    expect(timers.pending).toBe(0);
  });

  it('a progress callback that throws costs nothing', async () => {
    port.cloud = () => json(validReport());
    const result = await report({ onAttempt: () => { throw new Error('ui broke'); } });
    expect(result).toMatchObject({ source: 'cloud', model: STRONG });
  });
});

describe('a busy cloud, for interactive calls', () => {
  it('one pass plus one quick retry', async () => {
    world.state.cloudAllowed = true;
    port.availability = 'unavailable';
    const [first, second] = DEFAULT_ROUTING.cloudModelChain as [string, string];
    let firstCalls = 0;
    port.cloud = (model) => {
      if (model === second) throw HIGH_DEMAND;
      firstCalls += 1;
      if (firstCalls === 1) throw HIGH_DEMAND;
      return json({ category: 'approach', also: [], edgeIds: [] });
    };
    const pending = client.run('classifyUtterance', PRIVATE_INPUTS.classifyUtterance);
    await timers.advance(700);
    expect(await pending).toMatchObject({ source: 'cloud', model: first });
    expect(port.cloudAsked).toEqual([first, second, first]);
  });

  it('logs no prompt and no word the candidate said, whatever the model answered', async () => {
    world.state.cloudAllowed = true;
    port.availability = 'unavailable';
    const said = 'SECRET-CANDIDATE-WORDS so the window keeps growing';
    port.cloud = () => `I think "${said}" is thinking`;
    const pending = client.run('classifyUtterance', { ...PRIVATE_INPUTS.classifyUtterance, utterance: said });
    await timers.advance(1_000);
    expect((await pending).source).toBe('rule');
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings.join('\n')).not.toMatch(/SECRET|window/);
  });
});

function validReport(): unknown {
  return {
    scores: ['clarify', 'solve', 'code', 'verify', 'communicate'].map((dimension) => ({ dimension, score: 3, evidence: 'Kept a window.', atSec: 3 })),
    summary: 'A fair session.', sayItBetter: [], nativeWalkthrough: 'I would keep a window.', nextTime: 'Trace an example.',
  };
}
