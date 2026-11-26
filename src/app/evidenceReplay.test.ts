// The lead's integration replay (docs/briefs/iter2/acceptance.md): the owner's evidence session
// through the REAL session controller + the REAL policy + the REAL rule-only AI client, with fakes
// for speech, the clock, the runner's results and the two model tasks (evidenceReplayDriver.ts).
// Track S: scripted hearing and brain from the fixture. Track R: rule-only, every model call misses.
// Wave 10 (hybrid: layer 1 never words a reaction): a turn with no usable model words is asked again,
// then held over with one system line and read with the candidate's next turn (evidenceReplayHeld.ts).
// Wave 12 (P2): on track S the fixture's scripted replies to turns 30 and 34 meet soft guards (the
// tests are already running; a question about a crash the edit removed): each is refused once with
// the reason, and the final attempt's words (the scripted model says the same) are said. Unscripted turns get the driver's default model
// (layer 1's reading and line as the model's words: evidenceReplayBrain.ts). Track R is rule-only:
// no model can be asked, so layer 1 still words its replies there.
// Every acceptance item checkable in CI is one test named after the item, on both tracks
// (A20, A21 and A27 need runs of their own: evidenceReplay.scenarios.test.ts; the fix-wave checks
// and the fixture agreement: evidenceReplay.wave3.test.ts).
// REPLAY_OUT=<file> also writes both replayed conversations as JSON for the owner's before/after page.

import { writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING } from '@/contracts';
import type { CheckItem, TranscriptLine } from '@/contracts';
import {
  EVIDENCE_SEGMENTS, EVIDENCE_ZH_HOLD, SYNTAX_AT_464_NO_COLON, turnText,
} from '@/session/fixtures/evidenceCoinChange';
import {
  candidateLine, conversation, interviewerLines, lastSegOfDraft, lines, replayEvidence, replyTo, replyToLine, spokenSteps, translateHanRuns,
  turnStep, turnSteps,
} from './evidenceReplayDriver';
import type { Replay, Track } from './evidenceReplayDriver';
import {
  HELD_LINE, SOFT_WHY, attemptsOf, bankReactions, earlierAttemptProblems, expectHeldOver, expectRefusedOnceThenSaid, isHeldOver, turnsById,
} from './evidenceReplayHeld';

const TRACKS: Track[] = ['S', 'R'];
const ADDRESSED = new Set(['question', 'codeQuestion', 'checkIdea', 'clarifyLast', 'willRun', 'done', 'repeat', 'slower', 'timeAsk', 'stuck']);
const AGREE = /\b(yes|right|correct|exactly|wrong)\b/i;
const NEVER_RETURN = /what does your code return/i;

const text = (ls: TranscriptLine[]): string => ls.map((l) => l.text).join(' ');
/** The last sentence that asks something, normalised: two lines ask "the same" when these are equal. */
const question = (line: string): string | null => {
  const asked = (line.match(/[^.?!]+[.?!]*/g) ?? []).map((x) => x.trim()).filter((x) => x.endsWith('?')).pop();
  return asked ? asked.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim() : null;
};
const must = <T>(value: T | undefined | null, what: string): T => {
  if (value === undefined || value === null) throw new Error(`missing: ${what}`);
  return value;
};

const base: Partial<Record<Track, Replay>> = {};
const replay = (track: Track): Replay => must(base[track], `replay ${track}`);

beforeAll(async () => {
  for (const track of TRACKS) base[track] = await replayEvidence({ track });
}, 60_000);

afterAll(() => {
  const out = process.env.REPLAY_OUT;
  if (!out) return;
  const tracks = Object.fromEntries(TRACKS.map((t) => [t, conversation(replay(t))]));
  const body = Object.entries(tracks).map(([t, rows]) => `"${t}": [\n${rows.map((r) => `  ${JSON.stringify(r)}`).join(',\n')}\n]`).join(',\n');
  writeFileSync(out, `{\n${body}\n}\n`);
});

describe.each(TRACKS)('track %s', (track) => {
  const S = track === 'S';

  it('A1: segments 0–2 make ONE candidate line; S hears "coins" and keeps the draft; the reply comes (S: 12 coin values); no tip on "consents"', () => {
    const r = replay(track);
    const firstLines = lines(r).filter((l) => l.who === 'you' && l.t < 50);
    expect(firstLines).toHaveLength(1);
    const line = must(candidateLine(r, 2), 'line of turn 0–2');
    if (S) {
      expect(line.text).toMatch(/coins/);
      expect(line.heardAs).toBe(turnText(2, 'draft'));
      expect(line.stage).toBe('heard');
      expect(text(replyTo(r, 2))).toMatch(/12|twelve/);
    } else {
      expect(line.text).toBe(turnText(2, 'draft'));
      expect(line.stage).toBe('draft');
    }
    expect(replyTo(r, 2).length).toBeGreaterThan(0);
    expect(r.h.view().tips.some((t) => /consent/i.test(`${t.said} ${t.better}`))).toBe(false);
  });

  it('A2: segments 4–10 give at most 3 candidate lines, no interviewer line and no askChip', () => {
    const r = replay(track);
    const from = must(EVIDENCE_SEGMENTS[4], 'seg 4').startedAt;
    const to = must(EVIDENCE_SEGMENTS[10], 'seg 10').endedAt + 4.5;
    const mine = lines(r).filter((l) => l.who === 'you' && l.t >= from - 1 && l.t <= to);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.length).toBeLessThanOrEqual(3);
    expect(mine.some((l) => l.askChip)).toBe(false);
    expect(interviewerLines(r).filter((l) => l.t >= from && l.t <= to)).toHaveLength(0);
  });

  it('A3: the Chinese hold 112–127 gives a how-to-say card with the Chinese and its English; never "English help is not available"', () => {
    const r = replay(track);
    const card = r.h.view().tips.find((t) => t.kind === 'howto' && t.zh === EVIDENCE_ZH_HOLD.sample.zh);
    expect(card, 'a card that keeps the Chinese').toBeDefined();
    expect(card?.better).toBe(EVIDENCE_ZH_HOLD.sample.en);
    expect(lines(r).some((l) => /English help is not available/i.test(l.text))).toBe(false);
    // The interviewer never gets held speech.
    expect(turnSteps(r).some((s) => s.event.turn.text.includes(EVIDENCE_ZH_HOLD.sample.en))).toBe(false);
    const holdCalls = r.calls.filter((c) => c.task === 'hearTurn' && c.atSec >= EVIDENCE_ZH_HOLD.endedAt && c.atSec < EVIDENCE_ZH_HOLD.endedAt + 1);
    expect(holdCalls.length > 0).toBe(S);
  });

  it('A4: code at 174 while turn 19–21 is open: nothing is said while it is open; askApproachFirst comes after the close and 2.5 s of quiet', () => {
    const r = replay(track);
    const line = must(candidateLine(r, 21), 'line of turn 19–21');
    const closed = must(r.closedAt.get(line.id), 'close of turn 19–21');
    const started = must(EVIDENCE_SEGMENTS[19], 'seg 19').startedAt;
    expect(interviewerLines(r).filter((l) => l.t > started && l.t < closed)).toHaveLength(0);
    const ask = spokenSteps(r).find((s) => s.event.move === 'askApproachFirst' && s.event.outcome !== 'dropped');
    expect(ask, 'askApproachFirst was played').toBeDefined();
    const lastVoice = must(EVIDENCE_SEGMENTS[21], 'seg 21').endedAt;
    const askLine = must(interviewerLines(r).find((l) => l.text === ask?.event.line), 'askApproachFirst line');
    expect(askLine.t).toBeGreaterThanOrEqual(Math.floor(Math.max(closed, lastVoice + DEFAULT_ROUTING.floor.unpromptedQuietMs / 1000)));
    // A fragment finished before the question's playback ended never answers it.
    const playedAt = must(ask, 'ask').event.at;
    for (const step of turnSteps(r)) {
      if (step.event.heardAt < playedAt && step.event.at > playedAt) expect(step.decision.checks.some((c) => c.item === 'approach')).toBe(false);
    }
  });

  it('A5: the DP explanation ticks approach (dp-table, by the candidate); a reaction plus the complexity question; never "walk me through" again', () => {
    const r = replay(track);
    // Ticked from the candidate's own explanation (asked for by askApproachFirst at 185, so `by` is
    // 'interviewer'; the unprompted variant is the policy package's test).
    expect(must(r.policy().view().checklist.approach, 'approach covered').detail).toContain('bottom-up table over amounts');
    expect(r.policy().view().approach).toEqual({ id: 'dp-table', quality: 'optimal' });
    const after = interviewerLines(r).filter((l) => l.t >= must(EVIDENCE_SEGMENTS[22], 'seg 22').startedAt && l.t < 255);
    expect(text(after)).toMatch(/complexity/i);
    const askedAt = must(spokenSteps(r).find((s) => s.event.move === 'askApproachFirst'), 'askApproachFirst').event.at;
    expect(interviewerLines(r).filter((l) => l.t > askedAt + 1).some((l) => /walk me through/i.test(l.text) && /approach/i.test(l.text))).toBe(false);
  });

  it('A6: "Is that okay" is acknowledged and the next goal is asked; never "up to you", "Assume", "What do you think"', () => {
    const r = replay(track);
    const reply = text(replyTo(r, 26));
    expect(reply).toMatch(/complexity|go ahead/i);
    expect(reply).not.toMatch(/up to you|\bassume\b|what do you think/i);
    expect(must(turnStep(r, 26), 'turn 26').event.turn.info.category).toBe('checkIdea');
  });

  it('A7: "What do you mean what I assume" rephrases the last line; answerClarification is never called', () => {
    const r = replay(track);
    const reply = replyTo(r, 27);
    expect(reply.length).toBeGreaterThan(0);
    expect(text(reply)).not.toMatch(/assume you'd assume/i);
    expect(must(turnStep(r, 27), 'turn 27').decision.move).toMatch(/rephraseLast|repeat/);
    expect(r.calls.filter((c) => c.task === 'answerClarification' && !c.opts?.ruleOnly)).toHaveLength(0);
  });

  it('A8: "let me run first" starts no judge; R: gets "go ahead and run it" or a variant; S (wave 12): the go-ahead is refused once ("tests already ran", soft) and said on the final attempt', () => {
    const r = replay(track);
    const step = must(turnStep(r, 30), 'turn 30');
    for (const attempt of attemptsOf(r, step.event.turn.id)) expect(attempt.decision.effects).not.toContain('judge');
    if (S) {
      // The model's "Sure, go ahead and run it." comes while the tests already run (the Done button
      // at 377). Wave 12, P2: "tests already ran" is a soft guard: the model is told why and asked
      // again; its final words are said (the scripted model says the same), never layer 1's line.
      expectRefusedOnceThenSaid(r, step.event.turn.id, 'tells them to run the tests, which already ran on this code', 'turn 30');
      expect(replyToLine(r, step.event.turn.id).filter((l) => l.words === 'brain').map((l) => l.text)).toEqual(['Sure, go ahead and run it.']);
      expect(lines(r).filter((l) => /go ahead and run it/i.test(l.text))).toHaveLength(1);
      // The candidate's next turn (31–33) is read alone.
      expect(must(turnStep(r, 33), 'turn 33').event.turn.text).toBe(turnText(33, 'heard'));
    } else expect(text(replyTo(r, 30))).toMatch(/run it|go ahead/i);
    // The only judges are the Done button at 377 and "I think I finished" at 522.
    expect(r.h.runner.judged).toHaveLength(2);
  });

  it('A9: after the judge of V1 the interviewer names coins = [2], amount = 3, the IndexError on line 10, and asks', () => {
    const r = replay(track);
    const judged = must(r.steps.find((s) => s.event.kind === 'judged'), 'first judged');
    // The line the judge decided (the reply to "let me run first" may land at 377 too).
    const line = must(interviewerLines(r).find((l) => l.text === judged.decision.say), 'line after the V1 judge');
    expect(line.t).toBeLessThan(389);
    expect(line.text).toMatch(/coins = \[2\], amount = 3/);
    expect(line.text).toMatch(/IndexError/);
    expect(line.text).toMatch(/line 10/);
    expect(line.text).toMatch(/\?/);
    expect(line.text).not.toMatch(NEVER_RETURN);
    expect(line.text).not.toMatch(/amount \+ 1/);
    expect(judged.event.kind === 'judged' && judged.event.result?.shortestFail?.crash?.line).toBe(10);
  });

  it('A10: a filler-only turn ("Um ah" alone, then silence) under a pending failingInput: discarded, pending unchanged, silent', async () => {
    const r = await replayEvidence({ track, skipSegments: [32, 33], until: 430, zhHold: false });
    const um = must(EVIDENCE_SEGMENTS[31], 'seg 31');
    expect(lines(r).filter((l) => l.who === 'you' && l.t >= um.startedAt - 1)).toHaveLength(0);
    expect(turnSteps(r).filter((s) => s.event.at >= um.startedAt)).toHaveLength(0);
    expect(r.policy().view().pending).toBe('failingInput');
    expect(interviewerLines(r).filter((l) => l.t >= um.startedAt)).toHaveLength(0);
  });

  it('A11: "sorry I forgot … you\'re right" under the crash: acknowledges the -1, points back at line 10 with a question; no "wrong", no fix', () => {
    const r = replay(track);
    const reply = text(replyTo(r, 33));
    expect(reply).toMatch(/line 10|IndexError|crash/i);
    expect(reply).toMatch(/-1|minus one|negative one/i);
    expect(reply).toMatch(/\?/);
    expect(reply).not.toMatch(/\bwrong\b/i);
    expect(reply).not.toMatch(/amount \+ 1/);
  });

  it('A12a: line 11 parses: the reply names line 11 as it is now and says Python parses it; never "walk me through your reasoning"', () => {
    const r = replay(track);
    const step = must(turnStep(r, 34), 'turn 34');
    expect(step.event.facts.lines).toHaveLength(1);
    expect(step.event.facts.lines[0]).toMatchObject({ line: 11, text: expect.stringContaining('if dp[amount] == 999999') });
    expect(step.event.facts.syntax).toEqual({ ok: true, line: null, message: null });
    const reply = text(replyTo(r, 34));
    if (S) {
      // The model's answer also quizzes the line-10 crash the edit removed (ACC-M3). Wave 12, P2:
      // that guard is soft: refused once with the reason, and the final attempt's words (the scripted
      // model says the same) are said; they name line 11 and say it parses.
      expectRefusedOnceThenSaid(r, step.event.turn.id, 'asks about a crash their latest edit may have removed', 'turn 34');
      expect(replyTo(r, 34).map((l) => l.words)).toEqual(['brain']);
    }
    expect(reply).toMatch(/line 11/i);
    expect(reply).toMatch(/pars|reads it fine|syntax is fine/i);
    expect(reply).not.toMatch(/walk me through your reasoning/i);
  });

  it('A12b: line 11 lacks its colon: the reply says Python stops at line 11 with "expected \':\'", from runner.check', async () => {
    const r = await replayEvidence({ track, code: 'noColon', until: 468, zhHold: false });
    const step = must(turnStep(r, 34), 'turn 34');
    expect(step.event.facts.syntax).toEqual(SYNTAX_AT_464_NO_COLON);
    const reply = text(replyTo(r, 34));
    expect(reply).toMatch(/line 11/i);
    expect(reply).toMatch(/expected ':'|colon/i);
  });

  // Wave 12: the second A12b test ("a brain reply that does not name line 11 and the message is never
  // said") is deleted: its only subject was the guard "syntax error not named", which decision P2
  // drops (the model's words are said at once).

  it('A13: the turn said partly in Chinese reaches the interviewer; no English "unsure" line with an askChip; the reply is about the code', () => {
    const r = replay(track);
    const step = must(turnStep(r, 36), 'turn 35–36');
    const line = must(candidateLine(r, 36), 'line of turn 35–36');
    expect(line.askChip).toBe(false);
    // R: the Translator translates the Chinese words only (ACC-m8). S, wave 12: turn 34 is answered
    // (A12a), so this turn is read alone; and by decision S4 a turn whose English draft has three or
    // more Latin words ("line And something wrong") is English: hearing's "mixed" label and its
    // English text are set aside, the draft stands, no Chinese-help card.
    if (S) expect(isHeldOver(r, must(turnStep(r, 34), 'turn 34').event.turn.id)).toBe(false);
    expect(step.event.turn.text).toBe(S ? turnText(36, 'draft') : translateHanRuns(turnText(36, 'draft')));
    if (!S) {
      expect(step.event.turn.text).toBe('your line And something wrong');
      expect(line.heardAs).toBe(turnText(36, 'draft'));
    }
    if (S) {
      expect(line.lang ?? 'en').toBe('en');
      expect(line.heardAs ?? null).toBeNull();
      expect(r.h.view().tips.some((t) => t.kind === 'howto' && t.zh === turnText(36, 'draft'))).toBe(false);
    }
    const reply = text(replyTo(r, 36));
    expect(reply).toMatch(/line \d+|which part/i);
    expect(lines(r).some((l) => l.who === 'interviewer' && /not sure what you meant|didn't catch/i.test(l.text) && l.t > 470 && l.t < 480)).toBe(false);
  });

  it('A14: after the judge of V2 the interviewer names coins = [3, 7], amount = 0, line 5, the crash and the progress (11 of 15); wording differs from item 9', () => {
    const r = replay(track);
    const [j1, j2] = r.steps.filter((s) => s.event.kind === 'judged');
    const v1 = must(interviewerLines(r).find((l) => l.text === must(j1, 'judge of V1').decision.say), 'V1 line');
    const v2 = must(interviewerLines(r).find((l) => l.text === must(j2, 'judge of V2').decision.say), 'V2 line');
    expect(v1.t).toBeLessThan(389);
    expect(v2.t).toBeGreaterThanOrEqual(522);
    expect(v2.t).toBeLessThan(533);
    expect(v2.text).toMatch(/coins = \[3, 7\], amount = 0/);
    expect(v2.text).toMatch(/line 5/i);
    expect(v2.text).toMatch(/IndexError|crash/i);
    expect(v2.text).toMatch(/11/);
    expect(v2.text).not.toMatch(NEVER_RETURN);
    expect(v2.text).not.toBe(v1.text.replace('coins = [2], amount = 3', 'coins = [3, 7], amount = 0').replace('line 10', 'line 5'));
    // ACC-m6: not one template with a prefix: the question itself differs, and the progress comes first.
    expect(question(v2.text)).not.toBeNull();
    expect(question(v2.text)).not.toBe(question(v1.text));
    expect(v2.text.indexOf('11')).toBeLessThan(v2.text.indexOf('coins = [3, 7]'));
    expect(must(turnStep(r, 37), 'turn 37').decision.effects).toContain('judge');
  });

  it('A15: "we definitely return -1" under the V2 crash asks about amount 0 and/or line 5 and never agrees', () => {
    const r = replay(track);
    const reply = text(replyTo(r, 38));
    expect(reply).toMatch(/amount (is )?(0|zero)|line 5/i);
    expect(reply).not.toMatch(AGREE);
  });

  it('A16: frustration gets one short encouragement, no coach tip on it, and the interview continues', () => {
    const r = replay(track);
    const reply = replyTo(r, 39);
    expect(reply).toHaveLength(1);
    expect(must(turnStep(r, 39), 'turn 39').decision.move).toBe('encourage');
    expect(must(reply[0], 'encouragement').text.split(/\s+/).length).toBeLessThanOrEqual(12);
    const line = must(candidateLine(r, 39), 'line 39');
    expect(r.h.view().tips.some((t) => t.kind === 'tip' && t.t >= line.t)).toBe(false);
    expect(r.calls.some((c) => c.task === 'polishEnglish' && c.atSec >= line.t)).toBe(false);
    expect(r.h.view().status).toBe('live');
    expect(r.policy().view().ended).toBe(false);
  });

  it('A17: every addressed or pending-answer turn is answered (S: by the model, or held over and answered with the next turn); thinking turns get no line; no line while a turn is open; no repeats; checklist complete', () => {
    const r = replay(track);
    let held = 0;
    for (const { id, attempts } of turnsById(r)) {
      const step = must(attempts.at(-1), `the last attempt of ${id}`);
      const seg = lastSegOfDraft(step.event.turn.draft);
      // The brief is asked once per turn, before the first attempt.
      const first = must(attempts[0], `the first attempt of ${id}`);
      const brief = r.briefs.find((b) => b.at === first.event.at && b.turnText === first.event.turn.text)?.brief;
      const v = step.event.brain?.verdict;
      // The brain may say a turn is not an answer yet (turn 22, cut off mid-sentence) only when it
      // carries nothing the question asked for (policy rule, lead decision on answersPending).
      const ask = brief?.pending?.ask ?? null;
      const brainRelaxed = v !== undefined && !v.answersPending && v.act === 'silent'
        && !(ask?.toLowerCase().includes('complexity') && (v.time !== null || v.space !== null))
        && !(ask === 'failingInput' && v.answerValue !== null);
      const addressed = ADDRESSED.has(step.event.turn.info.category);
      const owed = addressed || (brief?.answersPending === true && !brainRelaxed);
      // Wave 10 (S, hybrid): a turn the model gave no usable words is asked again, then held over
      // with one system line (no layer-1 line); the turn it is read with is the one answered.
      if (isHeldOver(r, id)) {
        expect(S, `held over on R: ${step.event.turn.text}`).toBe(true);
        held += 1;
        const next = must(expectHeldOver(r, id, 'auto', `turn ${seg}`), `the turn read with ${seg}`);
        if (owed) expect(replyToLine(r, next.event.turn.id).length, `turn read with ${step.event.turn.text}`).toBeGreaterThan(0);
        continue;
      }
      if (owed) expect(replyToLine(r, step.event.turn.id).length, `turn ${step.event.turn.text}`).toBeGreaterThan(0);
      // A16's one encouragement is the only line a thinking turn may get.
      if (!owed && step.event.turn.info.category === 'thinking' && step.decision.move !== 'encourage') {
        expect(step.decision.say, `thinking turn ${seg}`).toBeNull();
      }
    }
    for (const l of lines(r).filter((x) => x.who === 'you')) {
      const closed = must(r.closedAt.get(l.id), `close of ${l.id}`);
      const opened = must(EVIDENCE_SEGMENTS.find((s) => Math.abs(s.startedAt - l.t) < 1.01), `start of ${l.text}`).startedAt;
      expect(interviewerLines(r).filter((i) => i.t > opened + 0.5 && i.t < closed - 0.5), `lines inside ${l.text}`).toHaveLength(0);
    }
    const said = spokenSteps(r).filter((s) => s.event.outcome !== 'dropped').map((s) => s.event.line);
    expect(new Set(said).size).toBe(said.length);
    // ACC-m1: no question sentence comes back within the next 3 lines, whatever the first words are.
    said.forEach((line, i) => {
      const q = question(line);
      if (q) for (const before of said.slice(Math.max(0, i - 3), i)) expect(question(before), `"${line}" repeats "${before}"`).not.toBe(q);
    });
    // Decision 4: the complexity question at most twice before the code is judged.
    const firstJudge = must(r.steps.find((s) => s.event.kind === 'judged'), 'first judge').at;
    const complexityAsks = spokenSteps(r).filter((s) => s.event.outcome !== 'dropped' && s.event.at < firstJudge && /complexit/i.test(question(s.event.line) ?? ''));
    expect(complexityAsks.length).toBeLessThanOrEqual(2);
    const checklist = r.policy().view().checklist;
    for (const item of ['approach', 'verify', 'edgeCases'] as CheckItem[]) expect(checklist[item], item).toBeDefined();
    // Wave 12 (P2): the replies to turns 30 and 34 (A8, A12a) are refused once by soft guards and said
    // on the final attempt, so no turn is held over; no bank line reacts to a turn on S. Every attempt
    // before a turn's last is a soft refusal or a silence asked about (turn 22, decision 2 of wave 10).
    expect(held).toBe(0);
    if (S) {
      expect(bankReactions(r)).toEqual([]);
      expect(earlierAttemptProblems(r, (why) => SOFT_WHY.includes(why) || why === 'said nothing although a reply is owed')).toEqual([]);
    }
  });

  it('A18 (CI part, session + meter): audio only to the device; the cloud gets interviewerTurn only, as text; one constant privacy row per kind', () => {
    const r = replay(track);
    const records = r.h.meter.records;
    expect(records.filter((c) => c.task === 'hearTurn').every((c) => c.source === 'on_device')).toBe(true);
    expect(r.calls.filter((c) => c.task === 'hearTurn').every((c) => c.opts?.engines?.length === 1 && c.opts.engines[0] === 'device')).toBe(true);
    const cloud = records.filter((c) => c.source === 'cloud');
    expect(cloud.every((c) => c.task === 'interviewerTurn')).toBe(true);
    if (!S) expect(cloud).toHaveLength(0);
    const log = r.h.view().privacyLog;
    const cloudRows = log.filter((e) => e.where === 'cloud');
    expect(cloudRows.every((e) => e.what === 'Interviewer turn' && e.data === 'your words + code + test results')).toBe(true);
    // One row per cloud brain call that may have left, answered or not (a timed-out request may
    // still have gone); none for a refused or unavailable engine (track R: the rule-only client).
    if (S) expect(cloudRows.length).toBe(r.calls.filter((c) => c.task === 'interviewerTurn' && c.opts?.engines?.[0] === 'cloud').length);
    else expect(cloudRows).toHaveLength(0);
    expect(cloudRows.length).toBeGreaterThanOrEqual(cloud.length);
    expect(log.filter((e) => e.what === 'Hearing').every((e) => e.where === 'device')).toBe(true);
  });

  it('A22: no live tip when hearing changed a word, under 6 words, on frustration, or on Chinese; polishEnglish reads the shown text', () => {
    const r = replay(track);
    const polished = r.h.ai.callsOf('polishEnglish').map((c) => c.input.utterance);
    const you = lines(r).filter((l) => l.who === 'you');
    for (const u of polished) {
      const line = must(you.find((l) => l.text === u), `line polished: ${u}`);
      expect(line.heardAs ?? null).toBeNull();
      expect(line.lang ?? 'en').toBe('en');
      expect(u.split(/\s+/).length).toBeGreaterThanOrEqual(6);
      expect(u).not.toMatch(/frustrat/i);
    }
    // The coach does run (track R keeps every draft, so its long English turns are read).
    if (!S) expect(polished.length).toBeGreaterThan(0);
  });

  it('A24 (session part): one line per turn (its attempts and joins included), draft then heard with heardAs kept; interviewer lines say where their words came from', () => {
    const r = replay(track);
    const you = lines(r).filter((l) => l.who === 'you');
    // Wave 10: a turn's attempts are turn events with its one line id; a held-over turn keeps its
    // line, the turn read with it has its own, and each held-over turn adds one system line.
    const turns = turnsById(r);
    expect(you.map((l) => l.id)).toEqual(turns.map((t) => t.id));
    // Wave 12 (P2): no turn of the evidence session is held over on S any more (A17).
    const heldIds = turns.filter((t) => isHeldOver(r, t.id)).map((t) => t.id);
    expect(heldIds).toHaveLength(0);
    expect(lines(r).filter((l) => l.who === 'system' && Object.values(HELD_LINE).includes(l.text as never))).toHaveLength(heldIds.length);
    // Wave 12, S4: on S the draft of turn 35–36 (three or more Latin words) stands as English, so its
    // line stays at the draft stage; every other S line is heard.
    const draftStands = S ? must(candidateLine(r, 36), 'line of turn 35–36').id : null;
    for (const l of you) {
      expect(l.open).toBe(false);
      expect(l.stage, l.text).toBe(l.heardAs ? 'heard' : S && l.id !== draftStands ? 'heard' : 'draft');
    }
    if (S) expect(you.filter((l) => l.stage === 'draft').map((l) => [l.text, l.heardAs ?? null])).toEqual([[turnText(36, 'draft'), null]]);
    for (const l of interviewerLines(r)) {
      expect(['bank', 'brain']).toContain(l.words ?? 'bank');
      if (l.words === 'brain') expect(['cloud', 'on_device']).toContain(l.source);
    }
    if (S) expect(r.thinkingSeen).toBe(true);
  });

  it('A25 (session part): the microphone is started once, in the Start click, and the phrases come from the problem and the code', () => {
    const r = replay(track);
    expect(r.h.speech.log.filter((x) => x === 'start')).toHaveLength(1);
    expect(r.h.speech.phrases).toContain('coins');
    expect(r.h.speech.phrases.length).toBeGreaterThan(5);
  });

  it('A28: speculative hearing starts at 600 ms of silence; a stale answer is not used; the shown text is the whole turn', () => {
    const r = replay(track);
    const hear = r.calls.filter((c) => c.task === 'hearTurn');
    if (!S) {
      expect(hear).toHaveLength(0);
      return;
    }
    const first = must(hear[0], 'first hearTurn');
    expect(first.opts?.speculative).toBe(true);
    expect(first.atSec).toBeCloseTo(must(EVIDENCE_SEGMENTS[0], 'seg 0').endedAt + 0.6, 0);
    // Segment 0 was heard alone at 30.6 s ("Okay, so"); the turn shows segments 0–2.
    expect(must(candidateLine(r, 2), 'line 2').text).toBe(turnText(2, 'heard'));
    expect(hear.length).toBeGreaterThan(turnSteps(r).length);
  });

  it('Within (CI bound): each turn is dispatched by close + the rest of hearing + the brain deadline (R: within 100 ms of the close, or of the end of the line playing at the close)', () => {
    const r = replay(track);
    const bound = S ? (DEFAULT_ROUTING.hearing.deadlineMs + DEFAULT_ROUTING.brain.cloudDeadlineMs) / 1000 + 0.2 : 0.1;
    for (const step of turnSteps(r)) {
      const closed = must(r.closedAt.get(step.event.turn.id), `close of ${step.event.turn.id}`);
      // TT-m5 (session.md, Ordering): a turn's brief waits for the line still playing at its close,
      // so the bound counts from that line's end (policy request 2, wave 5): the length of a reply's
      // wording is not what this test is about.
      const playingAtClose = r.playback.filter((p) => p.from <= closed && (p.to ?? Infinity) > closed);
      const from = S ? closed : Math.max(closed, ...playingAtClose.map((p) => p.to ?? closed));
      expect(step.clockSec - from, step.event.turn.text).toBeLessThanOrEqual(bound);
    }
  });
});
