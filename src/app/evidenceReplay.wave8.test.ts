// The integration replay, part 8 (wave 8, docs/briefs/iter2/wave8.md), on the whole evidence session.
// - Decision 1: a verdict that gives no usable words gives nothing. On track S hybrid, with each
//   silent or refused cell of the wave-7 matrix on every turn, the interviewer says exactly what it
//   says with no brain at all, line for line and at the same times.
//   Wave 10 (hybrid: layer 1 never words a reaction) retires "what it says with no brain" for hybrid:
//   with no engine left (no brain) layer 1 still speaks, but a silent or refused verdict now gives an
//   unanswered turn. What stays: the label of a verdict without usable words does not count, so
//   every silent cell gives the same replay, line for line, as a silent verdict with another label,
//   and every refused cell the same as a reply with no words at all; no layer-1 reaction is said; an
//   unanswered turn leaves the policy's view as it was; each turn ends held over with one system
//   line, or (silent cells, a turn layer 1 does not take as addressed) in the silence the model gave twice.
//   Wave 12 (P2): a soft guard refuses words once and the final attempt says them. The cells that
//   repeat the line said last still end as with no words (the extra attempt aside); the 60-word
//   cell now says its words on the final attempt (its own test).
// - Decision 5: headphones on, a wordless 400 ms voice 0.3 s into every line the speaker plays (a
//   cough, a keyboard). Every line it stops is said again from its start and heard in full, unless
//   the candidate's own words follow within 2.5 s or meet the second playing; the policy hears of
//   each line once; no line is played over the candidate. The recogniser shows words as they come (`liveWords`), so a line that meets the
//   candidate's recorded speech is stopped by their words, as on a device.

import { beforeAll, describe, expect, it } from 'vitest';
import type { BrainVerdict, TaskIO } from '@/contracts';
import { EVIDENCE_SEGMENTS } from '@/session/fixtures/evidenceCoinChange';
import { GUARD_WHY, NO_ANSWER, SAID_NOTHING } from '@/session/policy/unansweredWhy';
import { WORD_SEC, interviewerLines, replayEvidence, spokenSteps, turnSteps } from './evidenceReplayDriver';
import type { Playback, Replay, ReplayOptions, Track, TurnStep } from './evidenceReplayDriver';
import {
  SOFT_WHY, bankReactions, decidedSteps, earlierAttemptProblems, endsWithLastWord, expectHeldOver, expectLastWord, expectSilenceStands, isHeldOver, turnsById, viewBefore,
} from './evidenceReplayHeld';

type Input = TaskIO['interviewerTurn']['in'];

const must = <T>(value: T | undefined | null, what: string): T => {
  if (value === undefined || value === null) throw new Error(`missing: ${what}`);
  return value;
};

const base = (input: Input, patch: Partial<BrainVerdict>): BrainVerdict => ({
  heard: input.turn.heard, kind: 'answer', also: [], answersPending: false, approach: null, time: null, space: null, edgeIds: [],
  answerValue: null, lineRefs: [], act: 'silent', say: null, intent: null, guardNote: null, ...patch,
});
const LONG = Array.from({ length: 60 }, (_, i) => (i % 12 === 11 ? 'word.' : 'word')).join(' ');

/**
 * The silent and refused cells of the wave-7 matrix (decision 1 of wave 8 names them). Wave 12 (P2):
 * "reply, 60 words" left this list: "too long" is a soft guard, so the final attempt says the words
 * (its own test below). Words that are the line said last are still refused on the final attempt.
 */
const CELLS: { name: string; verdict: (input: Input) => BrainVerdict }[] = [
  ...(['startCoding', 'thinking', 'answer', 'approach'] as const).map((kind) => ({
    name: `silent ${kind}`, verdict: (input: Input) => base(input, { kind }),
  })),
  { name: 'reply, say null', verdict: (input) => base(input, { act: 'reply', intent: 'ack' }) },
  { name: 'reply, the previous line', verdict: (input) => base(input, { act: 'reply', say: input.brief.lastLine, intent: 'ack' }) },
  // Wave 8b (verify B1): words that repeat the last line are refused, so their label does not count either.
  {
    name: 'reply, the previous line labelled approach',
    verdict: (input) => base(input, {
      act: 'reply', say: input.brief.lastLine, intent: 'ack', kind: 'approach', approach: { id: 'dp-table', quality: 'optimal' },
    }),
  },
];

/** What the candidate hears and what the transcript shows, with times: the replay "line for line". */
const said = (r: Replay): string[] => [
  ...interviewerLines(r).map((l) => `line ${l.t} ${l.text}`),
  ...r.playback.map((p) => `play ${p.from.toFixed(2)}-${p.to?.toFixed(2) ?? 'open'} ${p.text}`),
];

// ---- decision 5: the noisy room ----------------------------------------------------------------

const COUGH_AFTER_MS = 300;
const COUGH_MS = 400;
/** Decision 5: the second playing starts within about this many seconds of the stop. */
const AGAIN_WITHIN_SEC = 4;
/** Words stop a line within this many seconds of the candidate starting (three words show at 0.8 s). */
const STOPPED_BY_WORDS_SEC = 1.5;
const EPS = 0.05;
/** Decision 5: words within this many seconds of the stop keep the line stopped. */
const RETRY_SEC = 2.5;

const speaking = (t: number): boolean => EVIDENCE_SEGMENTS.some((s) => s.startedAt - EPS <= t && t <= s.endedAt + EPS);

/** The replay with a wordless voice 0.3 s into every line that starts while the candidate is quiet. */
async function noisyReplay(opts: ReplayOptions): Promise<{ r: Replay; coughs: number[] }> {
  const coughs: number[] = [];
  const r = await replayEvidence({
    ...opts,
    liveWords: true,
    onLine: (h) => {
      const start = h.clock.setInterval(() => {
        h.clock.clearInterval(start);
        const at = h.clock.now() / 1000;
        if (speaking(at)) return;
        coughs.push(at);
        h.speech.voiceOn();
        const end = h.clock.setInterval(() => {
          h.clock.clearInterval(end);
          if (!speaking(h.clock.now() / 1000)) h.speech.voiceOff();
        }, COUGH_MS);
      }, COUGH_AFTER_MS);
    },
  });
  return { r, coughs };
}

const fullSec = (p: Playback): number => Math.max(1, p.text.split(/\s+/).length * WORD_SEC);
const full = (p: Playback): boolean => p.to !== null && p.to - p.from >= fullSec(p) - EPS;
/** The candidate's recorded speech that starts while `p` plays. */
const wordsDuring = (p: Playback) => EVIDENCE_SEGMENTS.find((s) => s.startedAt >= p.from - EPS && s.startedAt <= (p.to ?? Infinity) + EPS);

/** The playings of each line the policy heard of: the playbacks between its 'spoken' event and the one before. */
function linesHeard(r: Replay): { outcome: string; plays: Playback[] }[] {
  let from = -Infinity;
  return spokenSteps(r).map((s) => {
    const plays = r.playback.filter((p) => p.to !== null && p.from > from - EPS && p.to <= s.clockSec + EPS);
    from = s.clockSec;
    return { outcome: s.event.outcome, plays };
  });
}

/** Lines stopped by the noise that were not said again in full (and not stopped by the candidate's words). */
function lostLines(r: Replay): string[] {
  const out: string[] = [];
  for (const { outcome, plays } of linesHeard(r)) {
    const [first, again] = plays;
    if (!first || full(first) || wordsDuring(first)) continue;
    // Words that follow the stop before it is said again: the candidate took the floor (decision 5).
    const stop = must(first.to, 'stop');
    const until = again?.from ?? stop + RETRY_SEC;
    if (EVIDENCE_SEGMENTS.some((x) => x.startedAt >= stop - EPS && x.startedAt <= until + EPS)) continue;
    const what = `"${first.text}" stopped at ${first.to}`;
    if (!again) out.push(`${what}: not said again (${outcome})`);
    else if (again.text !== first.text) out.push(`${what}: then "${again.text}"`);
    else if (again.from - must(first.to, 'stop') > AGAIN_WITHIN_SEC) out.push(`${what}: said again at ${again.from}`);
    else if (!full(again) && !wordsDuring(again)) out.push(`${what}: second playing stopped at ${again.to} with no words`);
  }
  return out;
}

/** Lines that start inside the candidate's speech, or play on more than 1.5 s into it. */
function playedOver(r: Replay): string[] {
  const out: string[] = [];
  for (const p of r.playback) {
    for (const s of EVIDENCE_SEGMENTS) {
      const into = s.startedAt + STOPPED_BY_WORDS_SEC;
      if (p.from > s.startedAt + EPS && p.from < s.endedAt - EPS) out.push(`"${p.text}" starts at ${p.from}, inside ${s.startedAt}-${s.endedAt}`);
      else if (s.endedAt > into && p.from < into && (p.to ?? Infinity) > into + EPS) {
        out.push(`"${p.text}" (${p.from}-${p.to}) plays over "${s.draft}" (${s.startedAt}-${s.endedAt})`);
      }
    }
  }
  return out;
}

// ---- the runs ------------------------------------------------------------------------------------

const runs: Partial<Record<string, Replay>> = {};
const run = (key: string): Replay => must(runs[key], `replay ${key}`);
const coughsOf: Partial<Record<Track, number[]>> = {};

beforeAll(async () => {
  // No brain at all: the cloud is not there, so every turn is layer 1's alone.
  runs['S no brain'] = await replayEvidence({ track: 'S', noModel: true });
  for (const cell of CELLS) runs[`S ${cell.name}`] = await replayEvidence({ track: 'S', brain: ({ input }) => cell.verdict(input) });
  runs['S reply, 60 words'] = await replayEvidence({ track: 'S', brain: ({ input }) => base(input, { act: 'reply', say: LONG, intent: 'ack' }) });
  // Wave 10 references: a silent verdict and a reply with no words, both with a label no cell uses.
  runs['S silent smallTalk'] = await replayEvidence({ track: 'S', brain: ({ input }) => base(input, { kind: 'smallTalk' }) });
  runs['S no words smallTalk'] = await replayEvidence({ track: 'S', brain: ({ input }) => base(input, { act: 'reply', kind: 'smallTalk' }) });
  for (const track of ['S', 'R'] as const) {
    runs[`${track} quiet`] = await replayEvidence({ track, liveWords: true });
    const noisy = await noisyReplay({ track });
    runs[`${track} noisy`] = noisy.r;
    coughsOf[track] = noisy.coughs;
  }
}, 240_000);

describe('decision 1: a verdict without usable words gives nothing (track S hybrid)', () => {
  // Until wave 11 this run was compared, line for line, with Private mode (which never called the
  // brain). That mode is gone; what stays is the run itself: the engine is asked, is not there, and
  // layer 1 words every reply.
  it('no brain: the engine is asked and is not there; every line is layer 1\'s', () => {
    const r = run('S no brain');
    expect(r.calls.filter((c) => c.task === 'interviewerTurn').length).toBeGreaterThan(0);
    expect(said(r).length).toBeGreaterThan(10);
    expect(interviewerLines(r).filter((l) => l.words === 'brain')).toEqual([]);
  });

  it.each(CELLS.map((c) => c.name))('"%s" on every turn: the interviewer says what it says with any other verdict without usable words, line for line; no layer-1 reaction (wave 10)', (name) => {
    const r = run(`S ${name}`);
    const silent = name.startsWith('silent ');
    // Words that only repeat the line said last (a soft guard): refused once, and on the final attempt too.
    const refused = name.startsWith('reply, the previous line');
    const reference = run(silent ? 'S silent smallTalk' : 'S no words smallTalk');
    expect(r.calls.filter((c) => c.task === 'interviewerTurn').length).toBeGreaterThanOrEqual(turnSteps(r).length - 1);
    expect(said(r)).toEqual(said(reference));
    // Wave 12 (P2): a soft refusal asks again even on a turn layer 1 alone would let pass in silence,
    // so the refused cells have more attempts: compare what decided each turn (its last attempt) ...
    const row = (s: TurnStep) => [s.event.turn.text, s.decision.move, s.decision.say, s.decision.unanswered === true];
    expect(decidedSteps(r).map(row)).toEqual(decidedSteps(reference).map(row));
    // (The cells with no words at all still match attempt for attempt.)
    if (!refused) expect(turnSteps(r).map(row)).toEqual(turnSteps(reference).map(row));
    // ... and every earlier attempt is unanswered for want of usable words, or (refused cells only)
    // for a soft guard's reason.
    const noWords = [SAID_NOTHING, NO_ANSWER, 'gave no words'];
    expect(earlierAttemptProblems(r, (why) => noWords.includes(why) || (refused && SOFT_WHY.includes(why)))).toEqual([]);
    expect(earlierAttemptProblems(reference, (why) => noWords.includes(why))).toEqual([]);
    // Nothing the candidate said gets a reaction: no layer-1 line, and no words of the model's.
    expect(bankReactions(r)).toEqual([]);
    expect(turnSteps(r).filter((s) => s.decision.words === 'brain' && s.decision.say !== null).map((s) => s.decision.say)).toEqual([]);
    // An unanswered turn leaves the policy as it was.
    for (const s of turnSteps(r).filter((x) => x.decision.unanswered === true)) expect(s.view, `${s.at}`).toEqual(viewBefore(r, s));
    let held = 0;
    let lastWord = 0;
    for (const { id, attempts } of turnsById(r)) {
      if (isHeldOver(r, id)) {
        held += 1;
        expectHeldOver(r, id, 'noAnswer');
        continue;
      }
      // Fifth replay of wave 12 (silence is the worse failure): an owed turn's final attempt says
      // layer 1's line when the model's words are gone; never the model's words.
      if (endsWithLastWord(r, id)) {
        lastWord += 1;
        expectLastWord(r, id);
        continue;
      }
      const first = attempts[0];
      if (attempts.length > 1 && first) {
        expect(silent || refused, `${id}: a second reading that stood`).toBe(true);
        expect(r.briefs.find((b) => b.at === first.event.at && b.turnText === first.event.turn.text)?.brief.addressed, id).toBe(false);
        // Asked again, and silent again on a turn layer 1 does not take as addressed: decision 2.
        if (silent) expectSilenceStands(r, id);
        // Wave 12 (P2): refused once by a soft guard; the final attempt's words are still the line
        // said last, which is never said again, so the turn ends as with no words (no line).
        else {
          expect(SOFT_WHY, `${id}: why`).toContain(first.decision.unansweredWhy);
          expect(attempts.map((a) => [a.decision.say, a.decision.unanswered === true, a.event.finalAttempt === true]), id)
            .toEqual([[null, true, false], [null, false, true]]);
        }
      } else expect(attempts.map((a) => a.decision.say), `${id}: one attempt, no line`).toEqual([null]);
    }
    expect(held + lastWord, 'owed turns held over or ended with layer 1\'s line').toBeGreaterThan(5);
    expect(lastWord, 'owed turns ended with layer 1\'s line').toBeGreaterThan(0);
  });

  // Wave 12, P2: "too long" is a soft guard. The model's 60 words are refused once with the reason,
  // and the final attempt says them, unless they are the line said last (the policy never says a
  // line twice in a row) or a hard guard refuses them (a mandatory line without its facts).
  it('"reply, 60 words" on every turn (wave 12): refused once with a soft reason, then said on the final attempt unless it is the line said last; no layer-1 reaction', () => {
    const r = run('S reply, 60 words');
    expect(earlierAttemptProblems(r, (why) => SOFT_WHY.includes(why))).toEqual([]);
    const notSaid = [GUARD_WHY['repeats a recent line'], GUARD_WHY['mandatory facts missing']];
    let spoken = 0;
    for (const { id, attempts } of turnsById(r)) {
      const last = must(attempts.at(-1), id);
      // "I think I finished.": the judge runs (P1), the model is not asked.
      if (last.event.brain === null) {
        expect(last.decision.effects, id).toContain('judge');
        continue;
      }
      expect(attempts.map((a) => a.event.finalAttempt === true), `${id}: asked again once`).toEqual([false, true]);
      const before = r.playback.filter((p) => p.from < last.clockSec - 0.001).at(-1)?.text;
      const mandatory = last.decision.unansweredWhy === GUARD_WHY['mandatory facts missing'];
      if (before !== LONG && !mandatory) {
        expect([last.decision.words, last.decision.say], `${id}: the final attempt says the words`).toEqual(['brain', LONG]);
        spoken += 1;
      } else {
        // Not the model's words; fifth replay of wave 12: an owed turn gets layer 1's line instead.
        expect(last.decision.words, `${id}: never the model's words`).not.toBe('brain');
        if (last.decision.unanswered === true) expect(notSaid, `${id}: why`).toContain(last.decision.unansweredWhy);
        if (isHeldOver(r, id)) expectHeldOver(r, id, 'noAnswer');
        else if (last.decision.say !== null) expectLastWord(r, id);
      }
    }
    expect(spoken).toBeGreaterThanOrEqual(4);
    expect(interviewerLines(r).filter((l) => l.words === 'brain').every((l) => l.text === LONG)).toBe(true);
    const texts = interviewerLines(r).map((l) => l.text);
    expect(texts.filter((t, i) => i > 0 && t === texts[i - 1])).toEqual([]);
    expect(bankReactions(r)).toEqual([]);
  });
});

describe.each(['S', 'R'] as const)('decision 5, track %s: a wordless voice 0.3 s into every line (headphones)', (track) => {
  it('the noise came into most lines', () => {
    expect(must(coughsOf[track], 'coughs').length).toBeGreaterThanOrEqual(12);
  });

  it('every line the noise stopped is said again from its start within 4 s and heard in full, unless the candidate spoke within 2.5 s', () => {
    const r = run(`${track} noisy`);
    expect(lostLines(r)).toEqual([]);
    const again = linesHeard(r).filter((l) => l.plays.length === 2);
    expect(again.length).toBeGreaterThanOrEqual(8);
    expect(again.filter((l) => full(must(l.plays[1], 'second playing'))).length).toBeGreaterThanOrEqual(6);
  });

  it('the policy hears of each line once: one event for the first playing and the second together', () => {
    const r = run(`${track} noisy`);
    const heard = linesHeard(r);
    expect(heard.flatMap((l) => l.plays)).toEqual(r.playback.filter((p) => p.to !== null));
    for (const { plays } of heard) {
      expect(plays.length).toBeLessThanOrEqual(2);
      if (plays.length === 2) expect(plays[1]?.text).toBe(plays[0]?.text);
    }
  });

  it('no line is played over the candidate (no line starts inside their speech, words stop a line)', () => {
    expect(playedOver(run(`${track} noisy`))).toEqual([]);
    expect(playedOver(run(`${track} quiet`))).toEqual([]);
  });

  it('no "You started talking" note for the noise: only where the candidate\'s words stopped a line', () => {
    const r = run(`${track} noisy`);
    const notes = r.h.view().lines.filter((l) => l.who === 'system' && l.text.startsWith('You started talking'));
    const byWords = linesHeard(r).filter((l) => l.outcome === 'interrupted').length;
    expect(notes.length).toBeLessThanOrEqual(byWords);
  });

  it('every candidate turn that gets a line in the quiet room still gets one in the noisy room', () => {
    const replied = (r: Replay): string[] => turnSteps(r).filter((s) => s.decision.say !== null).map((s) => s.event.turn.text);
    const noisy = new Set(replied(run(`${track} noisy`)));
    expect(replied(run(`${track} quiet`)).filter((t) => !noisy.has(t))).toEqual([]);
  });
});
