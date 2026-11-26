// v0.3 test helpers: a session on the turn path, the evidence session's segments spoken into the
// fake microphone at their times, and the AI fakes scripted ONLY from the fixture's helpers
// (layer1Info, scriptedBrainTurn, turnText) for track S, or missing everything for track R.

import { AiMissError } from '@/contracts';
import type { BrainVerdict, Problem, TaskIO, TurnLang } from '@/contracts';
import { getProblem } from '@/content';
import {
  EVIDENCE_SEGMENTS, EVIDENCE_TURNS, LAYER1, layer1Info, scriptedBrainTurn, turnLang, turnText,
} from '../fixtures/evidenceCoinChange';
import type { EvidenceSegment } from '../fixtures/evidenceCoinChange';
import { answered } from './fakes';
import { setup } from './harness';
import type { Harness, HarnessOptions } from './harness';

export type Track = 'S' | 'R';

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

/** One recogniser segment, voiced from its start to its end; the segment's words arrive at its end. */
export async function speak(h: Harness, seg: Pick<EvidenceSegment, 'startedAt' | 'endedAt' | 'draft'>): Promise<void> {
  await goTo(h, seg.startedAt);
  h.speech.voiceOn();
  const first = seg.draft.split(/\s+/)[0] ?? '';
  h.speech.interim(first);
  await goTo(h, seg.endedAt);
  h.speech.segment(seg.draft);
  h.speech.interim('');
  h.speech.voiceOff();
  await h.settle();
}

/** The speech layer turns an interim that stopped changing into a final this long after the last word. */
export const PROMOTE_MS = 800;

/**
 * One segment as the real speech layer delivers it: the words show as an interim while voiced, the
 * voice stops at the segment's end, and the same words come as a final PROMOTE_MS later.
 */
export async function speakPromoted(h: Harness, seg: Pick<EvidenceSegment, 'startedAt' | 'endedAt' | 'draft'>): Promise<void> {
  await goTo(h, seg.startedAt);
  h.speech.voiceOn();
  h.speech.interim(seg.draft.split(/\s+/)[0] ?? '');
  await goTo(h, seg.endedAt);
  h.speech.interim(seg.draft);
  h.speech.voiceOff();
  await goTo(h, seg.endedAt + PROMOTE_MS / 1000);
  h.speech.segment(seg.draft);
  h.speech.interim('');
  await h.settle();
}

export function segment(i: number): EvidenceSegment {
  const seg = EVIDENCE_SEGMENTS[i];
  if (!seg) throw new Error(`no segment ${i}`);
  return seg;
}

/** The turn (by its last segment) whose text is `text`, as heard or as drafted. */
export function turnOf(text: string): { lastSeg: number; which: 'heard' | 'draft' } | null {
  for (const turn of EVIDENCE_TURNS) {
    const lastSeg = turn[turn.length - 1] ?? -1;
    if (turnText(lastSeg, 'heard') === text) return { lastSeg, which: 'heard' };
    if (turnText(lastSeg, 'draft') === text) return { lastSeg, which: 'draft' };
  }
  return null;
}

/** The turn whose first segment's start lies in the clip's range (the fake clip names its range). */
async function turnOfClip(audio: Blob): Promise<number | null> {
  const [from, to] = (await audio.text()).split('-').map(Number);
  if (from === undefined || to === undefined) return null;
  for (const turn of EVIDENCE_TURNS) {
    const first = EVIDENCE_SEGMENTS[turn[0] ?? -1];
    if (first && first.startedAt * 1000 >= from - 1000 && first.startedAt * 1000 <= to) return turn[turn.length - 1] ?? null;
  }
  return null;
}

/**
 * Scripts the AI fakes for a track. S: hearing gives the turn's `heard` text, classification is
 * layer1Info(…, 'heard'), the brain is scriptedBrainTurn. R: every direct task misses
 * ('unavailable'), classification is layer1Info(…, 'draft').
 */
export function scriptTrack(h: Harness, track: Track, opts: { code?: 'parses' | 'noColon' } = {}): void {
  const classify = (text: string) => {
    const found = turnOf(text);
    if (!found) return null;
    if (LAYER1[found.lastSeg] === undefined) return null;
    return layer1Info(found.lastSeg, found.which) ?? layer1Info(found.lastSeg, 'heard');
  };
  h.ai.on('classifyUtterance', (input) => {
    const info = classify(input.utterance);
    if (!info) return { category: 'thinking', also: [], time: null, space: null, edgeIds: [] };
    return answered({ category: info.category, also: info.also, time: info.time, space: info.space, edgeIds: info.edgeIds }, { source: 'rule' });
  });
  h.ai.on('classifyApproach', (input) => answered(classify(input.utterance)?.approach ?? { id: null, quality: 'unclear' }, { source: 'rule' }));
  // The supervisor asks for the brain exactly on the turns the fixture scripts.
  h.policy.briefPatch = (request) => {
    const found = turnOf(request.turn.text) ?? turnOf(request.turn.draft);
    return { callBrain: track === 'S' && found !== null && scriptedBrainTurn(found.lastSeg) !== null };
  };
  if (track === 'R') return;
  h.ai.on('hearTurn', async (input) => {
    const lastSeg = await turnOfClip(input.audio);
    if (lastSeg === null) throw new AiMissError('hearTurn', 'device', 'badOutput', 'not a turn of the fixture');
    const lang: TurnLang = turnLang(lastSeg);
    return answered({ text: turnText(lastSeg, 'heard'), lang, original: lang === 'en' ? null : turnText(lastSeg, 'draft') }, { source: 'on_device', latencyMs: 400 });
  });
  h.ai.on('interviewerTurn', (input, runOpts) => {
    const found = turnOf(input.turn.heard) ?? turnOf(input.turn.draft);
    const engine = runOpts?.engines?.[0] ?? 'device';
    const brain = found ? scriptedBrainTurn(found.lastSeg, { ...(opts.code ? { code: opts.code } : {}), engine }) : null;
    if (!brain) throw new AiMissError('interviewerTurn', engine, 'badOutput', 'not scripted');
    return answered(brain.verdict, { source: engine === 'cloud' ? 'cloud' : 'on_device', latencyMs: brain.latencyMs });
  });
}

/** A v0.3 session on the coin-change problem. Track S has the audio model; track R has none. */
export function setupV3(track: Track, options: HarnessOptions = {}): Harness {
  const h = setup({
    problem: COIN_CHANGE,
    style: { format: 'practice', strictness: 'strict', allowRun: true },
    interviewMode: 'hybrid',
    onDeviceAudio: track === 'S' ? 'available' : 'unavailable',
    ...options,
  });
  h.speech.audio = { capture: track === 'S' ? 'live' : 'recogniserOnly', trackFed: track === 'S', punctuation: false, reason: null };
  if (track === 'R') h.speech.clipResult = null;
  scriptTrack(h, track);
  return h;
}

/** The candidate lines of the transcript. */
export function candidateLines(h: Harness) {
  return h.view().lines.filter((l) => l.who === 'you');
}

/** Clock seconds of the Nth event of a kind the policy saw (precise `at`). */
export function eventsOf<K extends string>(h: Harness, kind: K) {
  return h.policy.events.filter((e) => e.kind === kind);
}

/** Wave 12: a plain verdict for the fake brain (generic words; override what a test needs). */
export function brainVerdict(patch: Partial<BrainVerdict> = {}): BrainVerdict {
  return {
    heard: '', kind: 'question', also: [], answersPending: false, approach: null, time: null, space: null, edgeIds: [],
    answerValue: null, lineRefs: [], act: 'reply', say: 'Okay.', intent: 'answer', guardNote: null, ...patch,
  };
}

/**
 * Wave 12, S6: a fake cloud brain that knows `final` (interviewerTurn.in.final): `answer` gets the
 * input, the call's number (from 1) and whether the call is the last attempt; every call's `final`
 * flag is recorded in order. `heard` defaults to the turn's heard text.
 */
export function fakeBrain(
  h: Harness,
  answer: (input: TaskIO['interviewerTurn']['in'], n: number, final: boolean) => Partial<BrainVerdict>,
): { finals: boolean[]; inputs: TaskIO['interviewerTurn']['in'][] } {
  const finals: boolean[] = [];
  const inputs: TaskIO['interviewerTurn']['in'][] = [];
  h.ai.on('interviewerTurn', (input) => {
    const final = input.final === true;
    finals.push(final);
    inputs.push(input);
    return answered(brainVerdict({ heard: input.turn.heard, ...answer(input, inputs.length, final) }), { source: 'cloud', latencyMs: 300 });
  });
  return { finals, inputs };
}
