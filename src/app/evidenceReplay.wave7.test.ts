// The integration replay, part 7 (wave 7, docs/briefs/iter2/wave7.md), on the whole evidence session.
// The scripted brain of the other replay tests is kinder than the real cloud model (the device still
// produced a silent turn, decision 1b), so here the brain's verdict is replaced by the bad answers a
// real model gives, and layer 1 must still answer:
// - Decision 1 / 1b (B1 of the wave-6 check): on track S hybrid, every candidate turn that layer 1's
//   own brief (before any verdict) owes a spoken reply is never left without a word within 8 s of
//   the end of its speech, for every cell of the lead's verdict matrix: silent with kind
//   startCoding / thinking / answer / approach and answersPending false; reply with no words; reply
//   with words a guard rejects (the previous line again, 60 words); reply with good words and a wrong
//   kind. Once with the cell on every turn, and once with the cell on one owed turn at a time.
//   Wave 10 (hybrid: layer 1 never words a reaction) changes what "a word" is: the model's own line,
//   or, when the model gave no usable words on every attempt, the one system line that tells the
//   candidate (the turn is held over and read with their next one). Never layer 1's line. One case
//   of the lead's decision 2: a turn layer 1 did not take as addressed, read silent twice by the
//   model (silent, not an answer), keeps its silence (see `outcome`).
//   Wave 12 (P2): words a soft guard refuses (60 words: "too long") are refused once and said on the
//   final attempt, unless they are the line said last; so in that cell 535 is answered by the model
//   and 547 is read alone.
// - Decision 3: no "Go on." starts while the candidate starts again within 1 s of it (both tracks).
// - Decision 6 of wave 6: no interviewer line is the line just before it, in every run.

import { beforeAll, describe, expect, it } from 'vitest';
import type { BrainVerdict, TaskIO } from '@/contracts';
import { EVIDENCE_SEGMENTS } from '@/session/fixtures/evidenceCoinChange';
import { GO_ON, GO_ON_SHORT } from '@/session/policy/talkLines';
import { interviewerLines, replayEvidence } from './evidenceReplayDriver';
import type { Replay, TurnStep } from './evidenceReplayDriver';
import { bankReactions, endsWithLastWord, heldOver, heldProblems, isHeldOver, turnsById } from './evidenceReplayHeld';
import type { TurnAttempts } from './evidenceReplayHeld';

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

/**
 * Turns layer 1's own reading owes a spoken reply: a finished answer to the pending question, or said
 * to the interviewer (by the brief asked before the first attempt). Wave 10: an answer to a question
 * about the problem (layer 1's move 'answer', worded by the clarifier) is owed too: in hybrid mode the
 * model words it like any other reply.
 */
const owedTurns = (r: Replay): TurnAttempts[] => turnsById(r).filter(({ attempts }) => {
  const brief = attempts[0] && ownBrief(r, attempts[0]);
  return brief !== undefined && brief.mustReply && brief.fallback.move !== 'silent' && (brief.fallback.say !== null || brief.fallback.move === 'answer');
});

/**
 * Problems with the reply to one owed turn: no line within 8 s of the end of its speech, or a line
 * that repeats the line before it. A turn whose speaker starts again before any line is left out:
 * by decision 3 the reply then belongs to the joined turn, which is checked on its own.
 * Wave 10: a turn held over (every attempt unanswered) has no spoken reply; its word is the one
 * system line, which must come within the same 8 s, with no reaction, and the next turn read with it.
 */
function replyProblems(r: Replay, turn: TurnAttempts, label: string): { problems: string[]; checked: boolean } {
  const step = must(turn.attempts[0], turn.id);
  const end = lastVoiceBefore(step.clockSec);
  const next = nextVoiceAfter(end);
  const shown = step.event.turn.text.length > 80 ? `…${step.event.turn.text.slice(-80)}` : step.event.turn.text;
  const said = `${label} "${shown}" (speech ended ${end})`;
  if (isHeldOver(r, turn.id)) {
    const held = heldOver(r, turn.id);
    const line = held.systemLines[0];
    // The candidate spoke again before the last attempt: no system line, the turn is joined (session rule).
    if (!line && held.shownBefore === undefined && next < end + REPLY_SEC) return { problems: [], checked: false };
    // Attempts, no reaction, the next turn read with its own words, and one system line unless one
    // was shown in the 20 s before (session third pass: at most one such line per 20 s).
    const problems = heldProblems(r, turn.id, 'auto', said);
    // The candidate hears of it within 8 s: this turn's line, or the one shown less than 20 s before.
    // Counted from the close when the turn closed later than its last voice (the 45 s cap).
    const from = Math.max(end, r.closedAt.get(turn.id) ?? end);
    if (line && line.t > from + REPLY_SEC) problems.push(`${said}: system line at ${line.t}`);
    return { problems, checked: true };
  }
  if (endsWithLastWord(r, turn.id)) {
    // Fifth replay of wave 12 (silence is the worse failure): layer 1's line on the final attempt
    // stands in for the held-over system line, and is timed like it: from the turn's close, or its
    // first dispatch when a line of the interviewer's was still playing then.
    const from = Math.max(end, r.closedAt.get(turn.id) ?? end, step.clockSec);
    const word = r.playback.find((p) => p.from >= from - 0.01);
    if (!word && next < from + REPLY_SEC) return { problems: [], checked: false };
    if (!word || word.from > from + REPLY_SEC) return { problems: [`${said}: layer 1's line ${word ? `at ${word.from}` : 'missing'}`], checked: true };
    return { problems: [], checked: true };
  }
  const last = must(turn.attempts.at(-1), turn.id);
  if (turn.attempts.length > 1 && last.decision.say === null && last.event.brain?.verdict.act === 'silent') {
    // Lead decision 2 (wave 10, policy third pass): silent twice stands only for an optional
    // reaction: a turn layer 1 neither takes as addressed nor as an answer to its own open question.
    // Any other second silence on an owed turn is a problem.
    const brief = ownBrief(r, step);
    const allowed = brief?.addressed === false && brief.answersPending === false && last.event.brain?.verdict.answersPending === false;
    return { problems: allowed ? [] : [`${said}: left silent after ${turn.attempts.length} silent readings`], checked: false };
  }
  const first = r.playback.find((p) => p.from >= end - 0.01 && p.from < next);
  if (!first && next < end + REPLY_SEC) return { problems: [], checked: false };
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

/** The turns the wave-6 check found left silent (the end of their speech, seconds). */
const SILENT_IN_WAVE_6 = [247, 399, 535, 547];

const isGoOn = (text: string): boolean => [...GO_ON, ...GO_ON_SHORT].includes(text.trim() as never);

const runs: Partial<Record<string, Replay>> = {};
const run = (key: string): Replay => must(runs[key], `replay ${key}`);

beforeAll(async () => {
  for (const track of ['S', 'R'] as const) {
    for (const interviewMode of ['hybrid', 'rules'] as const) runs[`${track}-${interviewMode}`] = await replayEvidence({ track, noModel: interviewMode === 'rules' });
  }
  for (const cell of CELLS) runs[`S-hybrid ${cell.name}`] = await replayEvidence({ track: 'S', brain: ({ input }) => cell.verdict(input) });
}, 240_000);

describe('decision 1 / 1b (B1): a bad verdict never takes away the reply layer 1 owes (track S hybrid)', () => {
  it.each(CELLS.map((c) => c.name))('the verdict on every turn is "%s": every owed turn gets the model\'s line or the held-over system line within 8 s (never layer 1\'s), not the line before it', (name) => {
    const key = `S-hybrid ${name}`;
    const r = run(key);
    const owed = owedTurns(r);
    const results = owed.map((turn) => replyProblems(r, turn, key));
    expect(results.flatMap((x) => x.problems)).toEqual([]);
    // The wave-6 check named turns at about 233, 249, 401, 536 and 548 s as left silent.
    expect(results.filter((x) => x.checked).length, key).toBeGreaterThanOrEqual(8);
    expect(repeats(r, key)).toEqual([]);
    expect(bankReactions(r), key).toEqual([]);
  });

  // The wave-6 check named the approach explanation (189-247 s, after "Before you code, can you walk
  // me through your approach?"; closed at 233 and 249 there), "…I forgot to return negative one…"
  // (401), "Yeah, we definitely return -1." (536) and "Oh no, this is so frustrating." (548).
  // Every cell, `silent approach` included: since wave 8 (decision 1) a silent verdict's kind is not
  // used, so it can no longer tell layer 1 the plan was given at 128 s.
  it.each(CELLS.map((c) => c.name))('"%s" on every turn: the turns the wave-6 check found silent are owed and get the model\'s line or the held-over system line within 8 s', (name) => {
    const key = `S-hybrid ${name}`;
    const r = run(key);
    const turnEnding = (end: number): TurnAttempts =>
      must(turnsById(r).find((t) => t.attempts[0] && lastVoiceBefore(t.attempts[0].clockSec) === end), `${key}: the turn whose speech ends at ${end}`);
    for (const end of SILENT_IN_WAVE_6) {
      // Policy third pass: 535 ("…return -1." under the failing-input question) answers the
      // interviewer's own open question, so it stays owed after a second silent verdict and is held
      // over; 547 is read with it and answers the same question. No silence stands here any more.
      const turn = turnEnding(end);
      if (!owedTurns(r).some((t) => t.id === turn.id)) {
        // Wave 12 (P2): a soft guard ("too long") refuses the model's words once and the final
        // attempt says them, so 535 is answered by the model and 547 is read alone: a sigh of
        // frustration alone is not owed by layer 1's brief. It still gets its word within 8 s.
        expect(end, `${key}: the turn whose speech ends at ${end} is owed`).toBe(547);
        const before = turnEnding(535);
        expect(isHeldOver(r, before.id), `${key}: 535 held over`).toBe(false);
        expect(before.attempts.at(-1)?.decision.words, `${key}: 535 answered by the model`).toBe('brain');
        expect(turn.attempts[0]?.event.turn.text.includes(before.attempts[0]?.event.turn.text ?? '-'), `${key}: 547 read alone`).toBe(false);
      }
      expect(replyProblems(r, turn, key)).toEqual({ problems: [], checked: true });
    }
  });

  it('each cell on one owed turn at a time (the others keep the fixture\'s verdicts) ends with the model\'s line or the held-over system line within 8 s', async () => {
    const fixture = run('S-hybrid');
    const owed = owedTurns(fixture);
    expect(owed.length).toBeGreaterThanOrEqual(8);
    const problems: string[] = [];
    let checked = 0;
    for (const { attempts } of owed) {
      const step = must(attempts[0], 'owed turn');
      const end = lastVoiceBefore(step.clockSec);
      for (const cell of CELLS) {
        const r = await replayEvidence({
          track: 'S', until: Math.min(600, Math.ceil(end + REPLY_SEC + 2)),
          brain: ({ input }) => (input.turn.draft === step.event.turn.draft ? cell.verdict(input) : undefined),
        });
        const again = turnsById(r).find((t) => t.attempts[0]?.event.turn.text === step.event.turn.text);
        if (!again) {
          problems.push(`[${cell.name}] "${step.event.turn.text}": the turn did not happen`);
          continue;
        }
        problems.push(...bankReactions(r).map((x) => `[${cell.name}] bank reaction ${x}`));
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
  const keys = (): string[] => [`${track}-hybrid`, `${track}-rules`, ...(track === 'S' ? CELLS.map((c) => `S-hybrid ${c.name}`) : [])];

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
