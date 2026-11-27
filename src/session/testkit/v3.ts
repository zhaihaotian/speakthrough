// Turn-path test helpers: a session on the coin-change problem, a fake speech engine that hears
// the words the candidate said inside each clip (the fake microphone's clips name their range), the
// candidate talking into the fake microphone on the harness clock, and a scripted interviewer model.

import { AiMissError } from '@/contracts';
import type { InterviewerAct, MissReason, Problem, RunOpts, TaskIO, TurnLang } from '@/contracts';
import { getProblem } from '@/content';
import { EVIDENCE_SEGMENTS, EVIDENCE_TURNS, scriptedReply, turnText } from '../fixtures/evidenceCoinChange';
import type { EvidenceSegment } from '../fixtures/evidenceCoinChange';
import { answered } from './fakes';
import { setup } from './harness';
import type { Harness, HarnessOptions } from './harness';

export const COIN_CHANGE: Problem = (() => {
  const problem = getProblem('coin-change');
  if (!problem) throw new Error('coin-change is missing from the bank');
  return problem;
})();

/** Moves the fake clock to `sec` seconds after the Start click (which happens at clock 0). */
export async function goTo(h: Harness, sec: number): Promise<void> {
  const ms = Math.round(sec * 1000) - h.clock.now();
  if (ms > 0) await h.clock.advance(ms);
}

type HearIn = TaskIO['hearTurn']['in'];

/** A Han character: the fake engine labels such text 'zh' (or 'mixed' with Latin words), as the real one does. */
const HAN = /\p{Script=Han}/u;

function langOf(text: string): TurnLang {
  if (!HAN.test(text)) return 'en';
  return /[A-Za-z]/.test(text) ? 'mixed' : 'zh';
}

/** The speech engine in tests: it hears the words said inside a clip's range, and nothing else. */
export class FakeEngine {
  /** Every word the candidate said, at the clock time it was said. */
  readonly said: { at: number; word: string }[] = [];
  readonly calls: { input: HearIn; opts: RunOpts | undefined; from: number; to: number }[] = [];
  /** The next calls miss with these reasons, oldest first. */
  misses: MissReason[] = [];
  /** When set, a call waits for it (an engine that is slow). */
  gate: Promise<void> | null = null;

  /** The words said in [from, to) by `now` (audio after now does not exist yet). */
  heard(from: number, to: number, now = Number.POSITIVE_INFINITY): string {
    return this.said.filter((w) => w.at >= from && w.at < to && w.at <= now).map((w) => w.word).join(' ');
  }

  /** The calls that were live captions (speculative), and the ones that were final hearings. */
  get captions(): number {
    return this.calls.filter((c) => c.opts?.speculative === true).length;
  }

  get finals(): number {
    return this.calls.filter((c) => c.opts?.speculative !== true).length;
  }
}

export function fakeEngine(h: Harness): FakeEngine {
  const engine = new FakeEngine();
  h.ai.on('hearTurn', async (input, opts) => {
    const [from = 0, to = 0] = (await input.audio.text()).split('-').map(Number);
    engine.calls.push({ input, opts, from, to });
    if (engine.gate) await engine.gate;
    const miss = engine.misses.shift();
    if (miss) throw new AiMissError('hearTurn', input.engine, miss, `scripted ${miss}`);
    const text = engine.heard(from, to, h.clock.now());
    if (text === '') throw new AiMissError('hearTurn', input.engine, 'badOutput', 'empty');
    const lang = input.purpose === 'zhHold' && langOf(text) === 'en' ? 'mixed' : langOf(text);
    return answered({ text, lang, original: lang === 'en' ? null : text, engine: input.engine }, { source: 'on_device', latencyMs: 300 });
  });
  return engine;
}

/** How long one spoken word takes in these tests. */
export const WORD_MS = 300;

/**
 * The candidate says `text` from now on: the VAD hears voice, one word every `wordMs` (each word is
 * said in the middle of its slot), then the voice stops. The clock moves with it.
 */
export async function talk(h: Harness, engine: FakeEngine, text: string, wordMs = WORD_MS): Promise<void> {
  h.speech.voiceOn();
  for (const word of text.split(/\s+/).filter(Boolean)) {
    engine.said.push({ at: h.clock.now() + wordMs / 2, word });
    await h.clock.advance(wordMs);
  }
  h.speech.voiceOff();
  await h.settle();
}

/**
 * One stretch of speech between two times (seconds since the Start click), its words spread over it.
 * An evidence segment says what a correct hearing gives (`heard`); a plain one says `text`.
 */
export async function speak(h: V3Harness, seg: { startedAt: number; endedAt: number } & ({ text: string } | Pick<EvidenceSegment, 'heard'>)): Promise<void> {
  await goTo(h, seg.startedAt);
  const text = 'text' in seg ? seg.text : seg.heard;
  const words = text.split(/\s+/).filter(Boolean);
  const wordMs = Math.max(50, ((seg.endedAt - seg.startedAt) * 1000) / Math.max(1, words.length));
  await talk(h, h.engine, text, wordMs);
}

export function segment(i: number): EvidenceSegment {
  const seg = EVIDENCE_SEGMENTS[i];
  if (!seg) throw new Error(`no segment ${i}`);
  return seg;
}

export type V3Harness = Harness & { engine: FakeEngine };

/** A session on the coin-change problem, with the fake speech engine. */
export function setupV3(options: HarnessOptions = {}): V3Harness {
  const h = setup({
    problem: COIN_CHANGE,
    style: { format: 'practice', strictness: 'strict', allowRun: true },
    ...options,
  });
  return Object.assign(h, { engine: fakeEngine(h) });
}

/** The interviewer model answers the evidence session's turns with the fixture's scripted replies. */
export function scriptFixtureReplies(h: Harness): void {
  h.ai.on('interviewerAct', (input) => {
    const lastSeg = EVIDENCE_TURNS.find((turn) => turnText(turn[turn.length - 1] ?? -1, 'heard') === input.turn)?.at(-1);
    const reply = lastSeg === undefined ? null : scriptedReply(lastSeg);
    return answered(interviewerAct({ reply: reply ?? '' }), { source: 'cloud', latencyMs: 1200 });
  });
}

/** The candidate lines of the transcript. */
export function candidateLines(h: Harness) {
  return h.view().lines.filter((l) => l.who === 'you');
}

/** An interviewer model decision (generic words; override what a test needs). */
export function interviewerAct(patch: Partial<InterviewerAct> = {}): InterviewerAct {
  return {
    reply: '', addressed: true, action: 'none', hintLevel: null, followUpId: null, covered: [], approachId: null,
    approachQuality: 'unclear', time: null, space: null, ...patch,
  };
}

/**
 * A fake interviewer model: `answer` gets the input and the call's number (from 1); every input is
 * recorded in order.
 */
export function fakeAct(
  h: Harness,
  answer: (input: TaskIO['interviewerAct']['in'], n: number) => Partial<InterviewerAct>,
): { inputs: TaskIO['interviewerAct']['in'][] } {
  const inputs: TaskIO['interviewerAct']['in'][] = [];
  h.ai.on('interviewerAct', (input) => {
    inputs.push(input);
    return answered(interviewerAct(answer(input, inputs.length)), { source: 'cloud', latencyMs: 300 });
  });
  return { inputs };
}
