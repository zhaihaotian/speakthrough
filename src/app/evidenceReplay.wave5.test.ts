// The integration replay, part 5 (wave 5, docs/briefs/iter2/wave5.md): the owner's first complaint
// was "I answer the interviewer's question and it says nothing". These checks run the whole
// evidence session (real session + policy + rule-only client) on both tracks.
// - Decision 1 (reply-always net): every turn that answers the pending question or speaks to the
//   interviewer is followed by an interviewer line within 6 s of its close, also when it ends on
//   "that's the approach I'm going with" or is a real cut-off.
// - Decision 6: no question about a crash the editor's code no longer has (wave 12, P2: the model's
//   words a soft guard refused once are said on the final attempt, so that one line is exempt).
// - Spoken code (session item 5): the speaker never gets "[", "]", "==" or "^"; the transcript keeps the code.
// - Decision 5: a typed message sent while a spoken draft is open is answered within 1 s (track R).
// - Decision 2: voice without words for 30 s, then a question: the turn starts at the question.

import { beforeAll, describe, expect, it } from 'vitest';
import { EVIDENCE_CODE_EVENTS } from '@/session/fixtures/evidenceCoinChange';
import { GO_ON_REST_MS } from '@/session/outbox';
import { GUARD_WHY } from '@/session/policy/unansweredWhy';
import { goTo, speak } from '@/session/testkit/v3';
import { interviewerLines, lines, replayEvidence, replyToLine, turnSteps } from './evidenceReplayDriver';
import type { Playback, Replay, Track } from './evidenceReplayDriver';
import { turnsById } from './evidenceReplayHeld';

const TRACKS: Track[] = ['S', 'R'];
/** Categories that speak to the interviewer: each is owed a reply (same set as A17). */
const ADDRESSED = new Set(['question', 'codeQuestion', 'checkIdea', 'clarifyLast', 'willRun', 'done', 'repeat', 'slower', 'timeAsk', 'stuck']);
/** Decision 1: about 5 s of quiet, then the net's line; 6 s with the next tick. */
const NET_SEC = 6;
/** The reason the model reads when the stale-crash guard refuses its words (wave 12: a soft guard). */
const STALE_CRASH_WHY = GUARD_WHY['quizzes a crash the edit removed'];

const must = <T>(value: T | undefined | null, what: string): T => {
  if (value === undefined || value === null) throw new Error(`missing: ${what}`);
  return value;
};

const questionsOf = (text: string): string[] =>
  text.replace(/`[^`]*`/g, (span) => span).split(/(?<=[.?!])\s+/).filter((x) => x.trim().endsWith('?'));

const runs: Partial<Record<string, Replay>> = {};
const run = (key: string): Replay => must(runs[key], `replay ${key}`);

beforeAll(async () => {
  for (const track of TRACKS) {
    runs[`${track}-hybrid`] = await replayEvidence({ track });
    runs[`${track}-rules`] = await replayEvidence({ track, noModel: true });
  }
}, 120_000);

/**
 * Interviewer lines whose playback starts in [from, to] seconds. Transcript times are whole
 * seconds (floored), so the playback's own start is the exact time the candidate hears the line.
 */
const linesIn = (r: Replay, from: number, to: number): Playback[] =>
  r.playback.filter((p) => p.from >= from - 0.05 && p.from <= to);

describe.each(TRACKS)('track %s (wave 5)', (track) => {
  it('decision 1: every turn that answers the pending question or speaks to the interviewer gets a line within 6 s of its close', () => {
    for (const key of [`${track}-hybrid`, `${track}-rules`]) {
      const r = run(key);
      const you = lines(r).filter((l) => l.who === 'you');
      let owedCount = 0;
      for (const step of turnSteps(r)) {
        const brief = r.briefs.find((b) => b.at === step.event.at && b.turnText === step.event.turn.text)?.brief;
        const owed = ADDRESSED.has(step.event.turn.info.category) || brief?.answersPending === true;
        if (!owed) continue;
        const closed = must(r.closedAt.get(step.event.turn.id), `close of ${step.event.turn.text}`);
        // The candidate went on talking within the window: the reply belongs to the later turn (A17).
        const next = you.find((l) => l.t > closed - 0.05 && l.id !== step.event.turn.id);
        if (next && next.t < closed + NET_SEC) continue;
        owedCount += 1;
        expect(linesIn(r, closed, closed + NET_SEC).length, `${key}: no line within ${NET_SEC} s of "${step.event.turn.text}" (closed ${closed})`).toBeGreaterThan(0);
      }
      expect(owedCount, key).toBeGreaterThan(3);
    }
  });

  for (const [name, answer] of [
    ['ends on "that\'s the approach I\'m going with"', "I would use dynamic programming, a dp array of size amount plus one, that's the approach I'm going with"],
    ['is cut off ("… which means you need")', 'so I would keep a dp array of size amount plus one which means you need'],
  ] as const) {
    it(`decision 1: an answer to the approach question that ${name} gets a line within 6 s of its close`, async () => {
      for (const interviewMode of ['hybrid', 'rules'] as const) {
        const r = await replayEvidence({ track, until: 188, zhHold: false, noModel: interviewMode === 'rules' });
        expect(r.policy().view().pending, interviewMode).not.toBeNull();
        const words = answer.split(/\s+/).length;
        await speak(r.h, { startedAt: 192, endedAt: 192 + words * 0.4, draft: answer });
        await goTo(r.h, 230);
        const line = must(lines(r).find((l) => l.who === 'you' && l.t >= 191), 'the answer');
        const closed = must(r.closedAt.get(line.id), 'close of the answer');
        const said = linesIn(r, closed, closed + NET_SEC);
        const story = `${interviewMode}: closed ${closed}: ${r.playback.filter((p) => p.from > 190).map((p) => `${p.from}-${p.to} ${p.text}`).join(' | ')}`;
        expect(said.length, story).toBeGreaterThan(0);
        // A short "Go on." is not the reply the net owes: the turn gets a reaction within the window.
        // Wave 7 (decision 3 and the session's review M2): after a played "Go on." the candidate gets
        // GO_ON_REST_MS of quiet to start again, so then the reaction comes within that rest (plus
        // the next tick) after the "Go on." ends, never later.
        const isGoOn = (p: Playback): boolean => /^(okay, )?go on\.?$/i.test(p.text.trim());
        const goOn = said.find(isGoOn);
        const reactBy = goOn ? must(goOn.to, 'end of the "Go on."') + GO_ON_REST_MS / 1000 + 0.5 : closed + NET_SEC;
        expect(linesIn(r, closed, reactBy).some((p) => !isGoOn(p)), story).toBe(true);
      }
    });
  }

  // Decision 1 says "that" and "then" at the end are finished; the session's turn assembler held
  // them for the 4.5 s dangling wait (policy refix, request 2), so the reply came 3 s later.
  for (const answer of ['I would use dynamic programming with a table then', 'yeah I agree with that']) {
    it(`decision 1: "${answer}" closes as a finished answer, not after the dangling wait`, async () => {
      const r = await replayEvidence({ track, until: 188, zhHold: false });
      const endedAt = 192 + answer.split(/\s+/).length * 0.4;
      await speak(r.h, { startedAt: 192, endedAt, draft: answer });
      await goTo(r.h, 215);
      const line = must(lines(r).find((l) => l.who === 'you' && l.t >= 191), 'the answer');
      expect(must(r.closedAt.get(line.id), 'close') - endedAt).toBeLessThanOrEqual(2.6);
      expect(replyToLine(r, line.id).length).toBeGreaterThan(0);
    });
  }

  it('N9 (ai, end to end): "how many coins will it have" gets the one fact about the number of coin values', () => {
    const r = run(`${track}-hybrid`);
    const first = must(lines(r).find((l) => l.who === 'you'), 'the first question');
    const reply = replyToLine(r, first.id).map((l) => l.text).join(' ');
    expect(reply).toMatch(/(12|twelve) coin values/);
    // Track S words this turn with the scripted cloud brain; track R is the rule (N9's fix).
    if (track === 'R') expect(reply).not.toMatch(/20,000|each at most/);
  });

  it('decision 6: no interviewer question is about a crash the editor\'s code no longer has (wave 12: except the model\'s final words after that guard refused them once)', () => {
    for (const key of [`${track}-hybrid`, `${track}-rules`]) {
      const r = run(key);
      const judged = r.steps.filter((s) => s.event.kind === 'judged');
      // Wave 12, P2: "quizzes a crash the edit removed" is a soft guard: the model is told why and
      // asked again, and its final words are said. The scripted model of track S says the same at
      // 465, so that one line is the decided exception; every other line still holds to decision 6.
      const afterRefusal = new Set(turnsById(r).flatMap(({ attempts }) => {
        const [first] = attempts;
        const last = attempts.at(-1);
        return first && last && attempts.length > 1 && first.decision.unansweredWhy === STALE_CRASH_WHY
          && last.event.finalAttempt === true && last.decision.words === 'brain' && last.decision.say !== null ? [last.decision.say] : [];
      }));
      expect([...afterRefusal].length, key).toBe(key === 'S-hybrid' ? 1 : 0);
      let staleLines = 0;
      for (const l of interviewerLines(r)) {
        if (afterRefusal.has(l.text)) continue;
        const last = judged.filter((s) => s.event.at < l.t).at(-1);
        const result = last?.event.kind === 'judged' ? last.event.result : null;
        const crash = result?.shortestFail?.crash ?? null;
        if (!last || !crash || crash.line === null) continue;
        const edited = EVIDENCE_CODE_EVENTS.some((e) => e.at > last.event.at && e.at < l.t);
        if (!edited) continue;
        staleLines += 1;
        const crashWords = new RegExp(`\\bline ${crash.line}\\b|${crash.type}|that run|the last run`, 'i');
        for (const q of questionsOf(l.text)) {
          // Decision 6 allows naming the old crash only to offer a new run; it never asks about it.
          if (/\brun\b/i.test(q) && /\b(again|now)\b/i.test(q)) continue;
          expect(crashWords.test(q), `${key} ${l.t}: "${q}"`).toBe(false);
        }
      }
      // The evidence edits the code at 464, after the V1 judge: the 465 and 476 answers are covered.
      expect(staleLines, key).toBeGreaterThan(0);
    }
  });

  it('spoken code: the speaker never gets "[", "]", "==" or "^" from any line; the transcript keeps the code and the inputs', () => {
    for (const key of [`${track}-hybrid`, `${track}-rules`]) {
      const r = run(key);
      expect(r.playback.length, key).toBeGreaterThan(10);
      for (const p of r.playback) expect(p.text, `${key}: ${p.text}`).not.toMatch(/[[\]^`]|==/);
      const said = interviewerLines(r).map((l) => l.text).join('\n');
      expect(said).toMatch(/`[^`]*\[[^`]*`/);
      expect(said).toMatch(/coins = \[2\], amount = 3/);
      expect(said).toMatch(/coins = \[3, 7\], amount = 0/);
    }
  });

  it('decision 2: voice without words for 30 s, then a question: the turn starts at the question and is answered', async () => {
    const r = await replayEvidence({ track, until: 300, zhHold: false });
    const { h } = r;
    h.speech.voiceOn();
    await goTo(h, 330);
    const question = 'can the amount be zero';
    h.speech.interim(question);
    await goTo(h, 332);
    h.speech.segment(question);
    h.speech.interim('');
    h.speech.voiceOff();
    await h.settle();
    await goTo(h, 345);
    const mine = lines(r).filter((l) => l.who === 'you' && l.t >= 300);
    const line = must(mine.find((l) => l.text.toLowerCase().includes('amount be zero')), 'the question');
    expect(line.t).toBeGreaterThanOrEqual(328.5);
    expect(line.t).toBeLessThanOrEqual(330.1);
    if (track === 'S') {
      const clip = r.h.ai.callsOf('hearTurn').filter((c) => c.input.purpose !== 'zhHold').at(-1);
      const [from] = (await must(clip, 'the hearing of the question').input.audio.text()).split('-').map(Number);
      expect(must(from, 'clip start')).toBeGreaterThanOrEqual(328_500);
    }
    expect(replyToLine(r, line.id).length).toBeGreaterThan(0);
  });
});

describe('decision 5 (track R): typed text while a spoken draft is open', () => {
  it('decision 5: a typed message sent while a spoken draft is open is answered within 1 s', async () => {
    const r = await replayEvidence({ track: 'R', until: 300, zhHold: false });
    const { h } = r;
    h.speech.voiceOn();
    h.speech.interim('so I think the');
    await goTo(h, 301);
    const typedAt = 301;
    h.actions.say('Can the amount be zero?');
    await h.settle();
    h.speech.voiceOff();
    await goTo(h, 310);
    const mine = must(turnSteps(r).find((s) => s.event.turn.typed), 'the typed turn');
    const reply = must(replyToLine(r, mine.event.turn.id)[0], 'the reply to the typed turn');
    expect(reply.t - typedAt).toBeLessThanOrEqual(1);
    expect(reply.text).toMatch(/amount|zero|\b0\b/i);
  });
});
