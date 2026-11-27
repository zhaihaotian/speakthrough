// A busy cloud: a task retries its one model (rounds with backoff for the report, one quick retry for
// interactive calls) and never asks another model. A model out of daily quota fails at once for the
// rest of the page session.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiAbortedError, AiUnavailableError, DEFAULT_ROUTING } from '@/contracts';
import type { AiClient, AttemptInfo, ReportInput, RunOpts } from '@/contracts';
import { createClient } from './client';
import { PATIENT_BUDGET_MS, classifyFailure, shortReason } from './cloudRun';
import { ModelError } from './port';
import { CLOUD_INPUTS, FakePort, ManualTimers, NEVER, json, testWorld } from './testing';
import type { TestWorld } from './testing';

const MODEL = DEFAULT_ROUTING.models.finalReport;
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

function report(opts: RunOpts = {}): Promise<unknown> {
  return client.run('finalReport', REPORT_INPUT, opts).then((result) => result, (err: unknown) => err);
}

function validReport(): unknown {
  return {
    scores: ['clarify', 'solve', 'code', 'verify', 'communicate'].map((dimension) => ({ dimension, score: 3, evidence: 'Kept a window.', atSec: 3 })),
    summary: 'A fair session.', sayItBetter: [], nativeWalkthrough: 'I would keep a window.', nextTime: 'Trace an example.',
  };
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
  it('tries the same model again after a backoff, and says what it tries', async () => {
    let calls = 0;
    port.cloud = () => {
      calls += 1;
      if (calls <= 2) throw HIGH_DEMAND;
      return json(validReport());
    };
    const attempts: AttemptInfo[] = [];
    const pending = report({ onAttempt: (info) => attempts.push(info) });
    await timers.advance(1_999);
    expect(port.cloudAsked).toEqual([MODEL]);
    await timers.advance(1 + 5_000);
    expect(await pending).toMatchObject({ source: 'cloud', model: MODEL });
    expect(port.cloudAsked).toEqual([MODEL, MODEL, MODEL]);
    expect(attempts.map((a) => [a.attempt, a.model, a.reason])).toEqual([[1, MODEL, ''], [2, MODEL, '500 high demand'], [3, MODEL, '500 high demand']]);
    expect(attempts.every((a) => a.task === 'finalReport')).toBe(true);
    expect(warnings).toEqual([`[ai] finalReport ${MODEL} 500 high demand`, `[ai] finalReport ${MODEL} 500 high demand`]);
  });

  it('gives up after about 75 seconds, with no try cut too short and no timer left behind', async () => {
    port.cloud = () => NEVER;
    const pending = report();
    await timers.advance(PATIENT_BUDGET_MS + 15_000);
    expect(await pending).toBeInstanceOf(AiUnavailableError);
    const timeouts = port.calls.map((c) => c.timeoutMs);
    expect(Math.max(...timeouts)).toBeLessThanOrEqual(DEFAULT_ROUTING.strongTimeoutMs);
    expect(Math.min(...timeouts)).toBeGreaterThanOrEqual(4_000);
    expect(timeouts.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(PATIENT_BUDGET_MS);
    expect(new Set(port.cloudAsked)).toEqual(new Set([MODEL]));
    expect(timers.pending).toBe(0);
  });

  it('a model out of daily quota fails at once, and fails the next report without a request, saying why', async () => {
    port.cloud = () => { throw DAILY; };
    expect(await report()).toBeInstanceOf(AiUnavailableError);
    expect(port.cloudAsked).toEqual([MODEL]);
    const second = await report();
    expect(second).toBeInstanceOf(AiUnavailableError);
    expect((second as Error).message).toMatch(/daily limit/);
    expect(port.cloudAsked).toEqual([MODEL]);
  });

  it('stops at once on a refusal that another try would not change', async () => {
    port.cloud = () => { throw new ModelError('http', 'App Check token is invalid', 403); };
    expect(await report()).toBeInstanceOf(AiUnavailableError);
    expect(port.cloudAsked).toEqual([MODEL]);
  });

  it('a cancel during the pause between tries ends the run at once, with AiAbortedError', async () => {
    port.cloud = () => { throw HIGH_DEMAND; };
    const controller = new AbortController();
    const pending = report({ signal: controller.signal });
    await timers.advance(1_000);
    controller.abort();
    expect(await pending).toBeInstanceOf(AiAbortedError);
    expect(port.cloudAsked).toEqual([MODEL]);
    expect(timers.pending).toBe(0);
  });

  it('a progress callback that throws costs nothing', async () => {
    port.cloud = () => json(validReport());
    const result = await report({ onAttempt: () => { throw new Error('ui broke'); } });
    expect(result).toMatchObject({ source: 'cloud', model: MODEL });
  });
});

describe('a busy cloud, for interactive calls', () => {
  it('one try plus one quick retry of the same model', async () => {
    let calls = 0;
    port.cloud = () => {
      calls += 1;
      if (calls === 1) throw HIGH_DEMAND;
      return json({ meant: '左边界只能往右移', say: 'The left edge only moves forward.', alts: [] });
    };
    const pending = client.run('howToSay', CLOUD_INPUTS.howToSay);
    await timers.advance(700);
    expect(await pending).toMatchObject({ source: 'cloud', model: DEFAULT_ROUTING.models.howToSay });
    expect(port.cloudAsked).toEqual([DEFAULT_ROUTING.models.howToSay, DEFAULT_ROUTING.models.howToSay]);
  });

  it('logs no prompt and no word the candidate said, whatever the model answered', async () => {
    const said = 'SECRET-CANDIDATE-WORDS 窗口一直变大';
    port.cloud = () => `I think "${said}" is not JSON`;
    const pending = client.run('howToSay', { ...CLOUD_INPUTS.howToSay, zh: said }).catch((err: unknown) => err);
    await timers.advance(1_000);
    expect(await pending).toBeInstanceOf(AiUnavailableError);
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings.join('\n')).not.toMatch(/SECRET|窗口/);
  });
});
