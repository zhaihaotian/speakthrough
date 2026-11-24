// The integration replay, part 7 (wave 7, docs/briefs/iter2/wave7.md), on the whole evidence session.
// The scripted brain of the other replay tests is kinder than the real cloud model (the device still
// produced a silent turn, decision 1b), so here the brain's verdict is replaced by the bad answers a
// real model gives, and layer 1 must still answer:
// - Decision 1 / 1b (B1 of the wave-6 check): on track S hybrid, every candidate turn that layer 1's
//   own brief (before any verdict) owes a spoken reply ends with an interviewer line within 8 s of
//   the end of its speech, for every cell of the lead's verdict matrix: silent with kind
//   startCoding / thinking / answer / approach and answersPending false; reply with no words; reply
//   with words a guard rejects (the previous line again, 60 words); reply with good words and a wrong
//   kind. Once with the cell on every turn, and once with the cell on one owed turn at a time.
// - Decision 3: no "Go on." starts while the candidate starts again within 1 s of it (both tracks).
// - Decision 6 of wave 6: no interviewer line is the line just before it, in every run.

import { beforeAll, describe, expect, it } from 'vitest';
import type { BrainVerdict, TaskIO } from '@/contracts';
import { EVIDENCE_SEGMENTS } from '@/session/fixtures/evidenceCoinChange';
import { GO_ON, GO_ON_SHORT } from '@/session/policy/talkLines';
import { interviewerLines, replayEvidence, turnSteps } from './evidenceReplayDriver';
import type { Replay, TurnStep } from './evidenceReplayDriver';

/** Decision 1: a reply owed by layer 1 starts within this many seconds of the end of the speech. */
const REPLY_SEC = 8;
/** Decision 3: a "Go on." never starts this close before the candidate's next words. */
const GO_ON_CLEAR_SEC = 1;

type Input = TaskIO['interviewerTurn']['in'];
type Cell = { name: string; verdict: (input: Input) => BrainVerdict };

const must = <T>(value: T | undefined | null, what: string): T => {
  if (value === undefined || value === null) throw new Error(`missing: ${what}`);
  return value;
};

const base = (input: Input, patch: Partial<BrainVerdict>): BrainVerdict => ({
  heard: input.turn.heard, kind: 'answer', also: [], answersPending: false, approach: null, time: null, space: null, edgeIds: [],
  answerValue: null, lineRefs: [], act: 'silent', say: null, intent: null, guardNote: null, ...patch,
});
const LONG = Array.from({ length: 60 }, (_, i) => (i % 12 === 11 ? 'word.' : 'word')).join(' ');
const GOOD_WORDS = 'Okay, tell me a bit more about that.';

/** The lead's verdict matrix (wave7.md, "integration and the last check"). */
const CELLS: Cell[] = [
  ...(['startCoding', 'thinking', 'answer', 'approach'] as const).map((kind): Cell => ({
    name: `silent ${kind}`, verdict: (input) => base(input, { kind }),
  })),
  { name: 'reply, say null', verdict: (input) => base(input, { act: 'reply', intent: 'ack' }) },
  { name: 'reply, the previous line', verdict: (input) => base(input, { act: 'reply', say: input.brief.lastLine, intent: 'ack' }) },
  { name: 'reply, 60 words', verdict: (input) => base(input, { act: 'reply', say: LONG, intent: 'ack' }) },
  ...(['startCoding', 'thinking'] as const).map((kind): Cell => ({
    name: `reply, good words, kind ${kind}`, verdict: (input) => base(input, { act: 'reply', say: GOOD_WORDS, intent: 'ack', kind }),
  })),
];

/** The end of the candidate's last voice at or before `t` (seconds). */
const lastVoiceBefore = (t: number): number =>
  Math.max(-Infinity, ...EVIDENCE_SEGMENTS.filter((s) => s.startedAt <= t).map((s) => s.endedAt));
const nextVoiceAfter = (t: number): number => EVIDENCE_SEGMENTS.find((s) => s.startedAt > t + 0.01)?.startedAt ?? Infinity;

/** Layer 1's own brief for a turn (recorded before the brain ran). */
const ownBrief = (r: Replay, step: TurnStep) => r.briefs.find((b) => b.at === step.event.at && b.turnText === step.event.turn.text)?.brief;

/** Turns layer 1's own reading owes a spoken reply: a finished answer to the pending question, or said to the interviewer. */
const owedTurns = (r: Replay): TurnStep[] => turnSteps(r).filter((step) => {
  const brief = ownBrief(r, step);
  return brief !== undefined && brief.mustReply && brief.fallback.move !== 'silent' && brief.fallback.say !== null;
});

/**
 * Problems with the reply to one owed turn: no line within 8 s of the end of its speech, or a line
 * that repeats the line before it. A turn whose speaker starts again before any line is left out:
 * by decision 3 the reply then belongs to the joined turn, which is checked on its own.
 */
function replyProblems(r: Replay, step: TurnStep, label: string): { problems: string[]; checked: boolean } {
  const end = lastVoiceBefore(step.clockSec);
  const next = nextVoiceAfter(end);
  const first = r.playback.find((p) => p.from >= end - 0.01 && p.from < next);
  if (!first && next < end + REPLY_SEC) return { problems: [], checked: false };
  const said = `${label} "${step.event.turn.text}" (speech ended ${end})`;
  if (!first || first.from > end + REPLY_SEC) {
    return { problems: [`${said}: ${first ? `first line at ${first.from}: "${first.text}"` : 'no line'}`], checked: true };
  }
  const before = r.playback.filter((p) => p.from < first.from - 0.01).at(-1);
  return { problems: before && before.text.trim() === first.text.trim() ? [`${said}: "${first.text}" said twice`] : [], checked: true };
}

function repeats(r: Replay, key: string): string[] {
  const said = interviewerLines(r).map((l) => l.text.trim());
  return said.flatMap((line, i) => (i > 0 && line === said[i - 1] ? [`${key}: line ${i} "${line}" repeats the line before it`] : []));
}

const isGoOn = (text: string): boolean => [...GO_ON, ...GO_ON_SHORT].includes(text.trim() as never);

const runs: Partial<Record<string, Replay>> = {};
const run = (key: string): Replay => must(runs[key], `replay ${key}`);

beforeAll(async () => {
  for (const track of ['S', 'R'] as const) {
    for (const interviewMode of ['hybrid', 'private'] as const) runs[`${track}-${interviewMode}`] = await replayEvidence({ track, interviewMode });
  }
  for (const cell of CELLS) runs[`S-hybrid ${cell.name}`] = await replayEvidence({ track: 'S', brain: ({ input }) => cell.verdict(input) });
}, 240_000);

describe('decision 1 / 1b (B1): a bad verdict never takes away the reply layer 1 owes (track S hybrid)', () => {
  it.each(CELLS.map((c) => c.name))('the verdict on every turn is "%s": every owed turn gets a line within 8 s, not the line before it', (name) => {
    const key = `S-hybrid ${name}`;
    const r = run(key);
    const owed = owedTurns(r);
    const results = owed.map((step) => replyProblems(r, step, key));
    expect(results.flatMap((x) => x.problems)).toEqual([]);
    // The wave-6 check named turns at about 233, 249, 401, 536 and 548 s as left silent.
    expect(results.filter((x) => x.checked).length, key).toBeGreaterThanOrEqual(8);
    expect(repeats(r, key)).toEqual([]);
  });

  // The wave-6 check named the approach explanation (189-247 s, after "Before you code, can you walk
  // me through your approach?"; closed at 233 and 249 there), "…I forgot to return negative one…"
  // (401), "Yeah, we definitely return -1." (536) and "Oh no, this is so frustrating." (548).
  // Not with kind `approach` on every turn: that verdict on the halting turn at 128 s tells layer 1
  // the plan was already given, so by its own reading nothing is pending at 247 s (backlog, wave 7).
  const NAMED_CELLS = CELLS.map((c) => c.name).filter((n) => n !== 'silent approach');
  it.each(NAMED_CELLS)('"%s" on every turn: the turns the wave-6 check found silent are owed and get a line within 8 s', (name) => {
    const key = `S-hybrid ${name}`;
    const r = run(key);
    for (const end of [247, 399, 535, 547]) {
      const step = must(owedTurns(r).find((s) => lastVoiceBefore(s.clockSec) === end), `${key}: an owed turn whose speech ends at ${end}`);
      expect(replyProblems(r, step, key)).toEqual({ problems: [], checked: true });
    }
  });

  it('each cell on one owed turn at a time (the others keep the fixture\'s verdicts) ends with a line within 8 s', async () => {
    const fixture = run('S-hybrid');
    const owed = owedTurns(fixture);
    expect(owed.length).toBeGreaterThanOrEqual(8);
    const problems: string[] = [];
    let checked = 0;
    for (const step of owed) {
      const end = lastVoiceBefore(step.clockSec);
      for (const cell of CELLS) {
        const r = await replayEvidence({
          track: 'S', until: Math.min(600, Math.ceil(end + REPLY_SEC + 2)),
          brain: ({ input }) => (input.turn.draft === step.event.turn.draft ? cell.verdict(input) : undefined),
        });
        const again = turnSteps(r).find((s) => s.event.turn.text === step.event.turn.text);
        if (!again) {
          problems.push(`[${cell.name}] "${step.event.turn.text}": the turn did not happen`);
          continue;
        }
        const result = replyProblems(r, again, `[${cell.name}]`);
        if (result.checked) checked += 1;
        problems.push(...result.problems);
      }
    }
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThanOrEqual(8 * CELLS.length);
  }, 120_000);
});

describe.each(['S', 'R'] as const)('track %s (wave 7)', (track) => {
  const keys = (): string[] => [`${track}-hybrid`, `${track}-private`, ...(track === 'S' ? CELLS.map((c) => `S-hybrid ${c.name}`) : [])];

  it('decision 3: no "Go on." starts while the candidate starts again within 1 s of it', () => {
    for (const key of keys()) {
      for (const p of run(key).playback.filter((x) => isGoOn(x.text))) {
        const next = nextVoiceAfter(p.from - 0.02);
        expect(next - p.from, `${key}: "${p.text}" at ${p.from}, the candidate at ${next}`).not.toBeLessThan(GO_ON_CLEAR_SEC);
      }
    }
  });

  it('no interviewer line is the same as the interviewer line just before it', () => {
    for (const key of keys()) expect(repeats(run(key), key)).toEqual([]);
  });
});
