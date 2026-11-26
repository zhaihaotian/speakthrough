// The integration replay, part 2 (part 1: evidenceReplay.test.ts): whole acceptance items that
// need their own run of the evidence session through the real session + policy + rule-only client:
// engine switching (A20), brain replies that break a rule (A21), and the immediate closes (A27).
// Wave 10 (hybrid: layer 1 never words a reaction): a turn with no usable model words is asked again
// (routing.brain.attempts), then held over with one system line and read with the candidate's next
// turn (evidenceReplayHeld.ts); the attempts of one turn count as one miss at most.

import { describe, expect, it } from 'vitest';
import { AiMissError, DEFAULT_ROUTING } from '@/contracts';
import type { TranscriptLine } from '@/contracts';
import { parseBrain } from '@/ai/tasks/interviewerTurn';
import { layer1Info } from '@/session/fixtures/evidenceCoinChange';
import { goTo, speak } from '@/session/testkit/v3';
import { lines, replayEvidence, replyTo, replyToLine, turnStep, turnSteps } from './evidenceReplayDriver';
import { attemptsOf, bankReactions, expectLastWord, expectRefusedOnceThenSaid } from './evidenceReplayHeld';

const text = (ls: TranscriptLine[]): string => ls.map((l) => l.text).join(' ');
const must = <T>(value: T | undefined | null, what: string): T => {
  if (value === undefined || value === null) throw new Error(`missing: ${what}`);
  return value;
};

// Wave 4, decision 1: the device words replies only with routing.deviceBrain true. These two keep
// the wave-3 behaviour under that flag; the default (false) is the describe block below.
const WITH_DEVICE_BRAIN = { deviceBrain: true, brain: DEFAULT_ROUTING.brain } as const;

describe('A20: the brain switches engines (hybrid, routing.deviceBrain true)', () => {
  it('A20: two cloud timeouts in a row: the first missed turn is asked again, and its final attempt says layer 1\'s line (fifth replay of wave 12: silence is the worse failure); the second miss switches, and the device answers that turn\'s next attempt and later turns; the cloud is tried again after 60 s', async () => {
    const r = await replayEvidence({
      track: 'S', routing: WITH_DEVICE_BRAIN, until: 300, zhHold: false,
      brain: ({ lastSeg, engine }) => (engine === 'cloud' && (lastSeg === 2 || lastSeg === 3)
        ? new AiMissError('interviewerTurn', 'cloud', 'timeout', 'deadline') : undefined),
    });
    const brainCalls = r.calls.filter((c) => c.task === 'interviewerTurn');
    // Turn 2: both attempts time out on the cloud; they count as one miss, so no switch yet. Fifth
    // replay of wave 12: the final attempt says layer 1's line instead of holding the turn over.
    const turn2 = must(turnStep(r, 2), 'turn 2');
    expectLastWord(r, turn2.event.turn.id, 'turn 2');
    expect(brainCalls.filter((c) => c.atSec <= turn2.clockSec).map((c) => c.opts?.engines)).toEqual([['cloud'], ['cloud']]);
    // Turn 3 is read alone: its first attempt is the second miss and switches; the second attempt
    // runs on the device, whose words answer it.
    const joined = must(turnStep(r, 3), 'turn 3');
    expect(joined.event.turn.text.includes(turn2.event.turn.text)).toBe(false);
    const attempts3 = attemptsOf(r, joined.event.turn.id);
    expect(attempts3.map((a) => a.decision.unanswered === true)).toEqual([true, false]);
    expect(must(attempts3.at(-1), 'turn 3 answered').event.brain?.engine).toBe('device');
    expect(replyToLine(r, joined.event.turn.id).map((l) => [l.words, l.source])).toEqual([['brain', 'on_device']]);
    expect(bankReactions(r)).toEqual([]);
    const switchAt = must(attempts3[0], 'turn 3').clockSec;
    const next = must(brainCalls.find((c) => c.atSec > switchAt + 0.5), 'the next brain call');
    expect(next.opts?.engines).toEqual(['device']);
    const back = must(brainCalls.find((c) => c.opts?.engines?.[0] === 'cloud' && c.atSec > switchAt), 'the cloud again');
    expect(back.atSec - switchAt).toBeGreaterThanOrEqual(DEFAULT_ROUTING.brain.cloudRetryAfterMs / 1000);
    // Turn 25 is the first scripted turn after the retry time: the cloud answers it again ('back').
    expect(must(turnStep(r, 25), 'turn 25').event.brain?.engine).toBe('cloud');
  });

  // PRIV-m2 (fix wave): a fast cloud miss tries the device in the time left, so the turn of the
  // 429 itself is answered by the device brain (before: layer 1's bank line).
  it('A20: a 429 switches at once: the same turn and the next run on the device and lastSwitch says quota', async () => {
    const r = await replayEvidence({
      track: 'S', until: 75, zhHold: false, routing: { deviceBrain: true },
      // Wave 9: a must-reply turn tries the cloud again even while it is switched off, so the
      // quota error stays for every later cloud call.
      brain: ({ lastSeg, engine }) => (engine === 'cloud' && (lastSeg ?? 0) >= 2 ? new AiMissError('interviewerTurn', 'cloud', 'quota', 'HTTP 429') : undefined),
    });
    expect(must(turnStep(r, 2), 'turn 2').event.brain?.engine).toBe('device');
    expect(replyTo(r, 2)[0]).toMatchObject({ words: 'brain', source: 'on_device' });
    const step3 = must(turnStep(r, 3), 'turn 3');
    expect(step3.event.brain?.engine).toBe('device');
    expect(r.h.view().interviewer?.lastSwitch).toMatchObject({ from: 'cloud', to: 'device', reason: 'quota' });
    expect(replyTo(r, 3)[0]?.source).toBe('on_device');
  });
});

describe('A20: the brain switches engines (hybrid, default routing: the device never words replies)', () => {
  it('A20: two cloud timeouts in a row: each missed turn is asked again, and its final attempt says layer 1\'s line (fifth replay of wave 12); the switch goes to the built-in rules, never the device; a turn owed a reply tries the cloud again', async () => {
    expect(DEFAULT_ROUTING.deviceBrain).toBe(false);
    const r = await replayEvidence({
      track: 'S', routing: { brain: DEFAULT_ROUTING.brain }, until: 300, zhHold: false,
      brain: ({ lastSeg, engine }) => (engine === 'cloud' && (lastSeg === 2 || lastSeg === 3)
        ? new AiMissError('interviewerTurn', 'cloud', 'timeout', 'deadline') : undefined),
    });
    // Turn 2, then turn 3: every attempt misses on the cloud; the final attempt of each says layer 1's
    // line (fifth replay of wave 12: no held-over system line), so each turn is read alone.
    const turn2 = must(turnStep(r, 2), 'turn 2');
    expectLastWord(r, turn2.event.turn.id, 'turn 2');
    const with2 = must(turnStep(r, 3), 'turn 3');
    expect(with2.event.turn.text.includes(turn2.event.turn.text)).toBe(false);
    const last3 = must(expectLastWord(r, with2.event.turn.id, 'turn 3'), 'turn 3 decided');
    // The next turn is read alone (never with turn 3's words); the cloud is asked again later and its
    // words answer the first turn they are used for: the switch to the rules is undone ('back').
    const with3 = must(turnSteps(r).find((x) => x.clockSec > last3.clockSec && x.event.turn.id !== with2.event.turn.id), 'the turn after turn 3');
    expect(with3.event.turn.text.includes(with2.event.turn.text)).toBe(false);
    const answer = must(turnSteps(r).find((x) => x.clockSec > last3.clockSec && x.decision.words === 'brain' && x.decision.say !== null), 'the first model words after turn 3');
    expect(answer.event.brain?.engine).toBe('cloud');
    expect(replyToLine(r, answer.event.turn.id).map((l) => [l.words, l.source])).toEqual([['brain', 'cloud']]);
    expect(r.h.view().interviewer?.lastSwitch).toMatchObject({ from: 'rules', to: 'cloud', reason: 'back' });
    const brainCalls = r.calls.filter((c) => c.task === 'interviewerTurn');
    expect(brainCalls.filter((c) => c.opts?.engines?.includes('device'))).toEqual([]);
    // The two attempts of turn 2 are one miss: turn 3's first attempt is still on the cloud.
    expect(brainCalls.filter((c) => c.atSec <= with2.clockSec).map((c) => c.opts?.engines)).toEqual([['cloud'], ['cloud'], ['cloud'], ['cloud']]);
    expect(must(turnStep(r, 25), 'turn 25').event.brain?.engine).toBe('cloud');
    expect(bankReactions(r)).toEqual([]);
    for (const l of r.h.view().lines.filter((x) => x.who === 'interviewer')) expect(l.source, l.text).not.toBe('on_device');
  });

  it('A20: a 429 moves to the built-in replies at once (lastSwitch quota, no device call); the cloud is still asked for a turn owed a reply, so each turn is asked again, and its final attempt says layer 1\'s line (fifth replay of wave 12)', async () => {
    const r = await replayEvidence({
      track: 'S', until: 75, zhHold: false,
      // Wave 9: a must-reply turn tries the cloud again even while it is switched off, so the
      // quota error stays for every later cloud call.
      brain: ({ lastSeg, engine }) => (engine === 'cloud' && (lastSeg ?? 0) >= 2 ? new AiMissError('interviewerTurn', 'cloud', 'quota', 'HTTP 429') : undefined),
    });
    expect(r.h.view().interviewer).toMatchObject({ engine: 'rules', lastSwitch: { from: 'cloud', to: 'rules', reason: 'quota' } });
    // A 429 is not "no model can be asked" (the cloud is not gone for good): layer 1 may not speak.
    const turn2 = must(turnStep(r, 2), 'turn 2');
    for (const a of attemptsOf(r, turn2.event.turn.id)) expect(a.event.rulesMaySpeak).toBe(false);
    expectLastWord(r, turn2.event.turn.id, 'turn 2');
    const with2 = must(turnStep(r, 3), 'turn 3');
    expect(with2.event.turn.text.includes(turn2.event.turn.text)).toBe(false);
    for (const a of attemptsOf(r, with2.event.turn.id)) expect(a.event.brain).toBeNull();
    expectLastWord(r, with2.event.turn.id, 'turn 3');
    const brainCalls = r.calls.filter((c) => c.task === 'interviewerTurn');
    expect(brainCalls.map((c) => c.opts?.engines)).toEqual([['cloud'], ['cloud'], ['cloud'], ['cloud']]);
    // The opening, then layer 1's line on each turn's final attempt: never the model's words.
    expect(lines(r).filter((l) => l.who === 'interviewer').map((l) => l.words ?? 'bank')).toEqual(['bank', 'bank', 'bank']);
  });
});

// Wave 12 (P2, A2): only a hard finding keeps a reply from the candidate on every attempt. A soft one
// (the AI layer's "says wrong" or "more than 2 sentences", the policy's repeated question) refuses
// the words once, so the session asks again with the reason, and the final attempt says them.
describe('A21: brain replies that break a rule: a hard rule keeps them from the candidate, a soft one refuses them once', () => {
  const raw = (verdict: object, say: string): string => JSON.stringify({ ...verdict, act: 'reply', say });

  it('A21: content rules: the AI guard removes a "wrong" reply on the first attempt (guardNote) and keeps it, with the note, on the final one, where it is said (wave 12: A2, P2 "says wrong" dropped)', async () => {
    const wrong = "That's wrong. There are at most twelve coin values.";
    const r = await replayEvidence({
      track: 'S', until: 75, zhHold: false,
      brain: ({ lastSeg, scripted, input }) => (lastSeg === 2 && scripted ? parseBrain(raw(scripted, wrong), input) : undefined),
    });
    const step = must(turnStep(r, 2), 'turn 2');
    const [first, last] = attemptsOf(r, step.event.turn.id);
    // The note stays on both; the words only on the final attempt (`final: true` reached the AI layer).
    expect(first?.event.brain?.verdict).toMatchObject({ say: null, guardNote: expect.stringMatching(/wrong/i) });
    expect(last?.event.brain?.verdict).toMatchObject({ say: wrong, guardNote: expect.stringMatching(/wrong/i) });
    expect(r.h.ai.callsOf('interviewerTurn').map((c) => c.input.final === true)).toEqual([false, true, false]);
    expectRefusedOnceThenSaid(r, step.event.turn.id, 'says "wrong"', 'turn 2');
    expect(lines(r).filter((l) => l.who === 'interviewer' && /wrong/i.test(l.text)).map((l) => l.text)).toEqual([wrong]);
    expect(bankReactions(r)).toEqual([]);
  });

  it('A21: content rules: code and "I will add a check" (hard) are removed on every attempt and never said; the final attempt says layer 1\'s line instead (fifth replay of wave 12); three sentences (soft) are removed once and said on the final attempt', async () => {
    for (const bad of ['Use dp = [0] * (amount + 1) here.', 'I will add a check for that.']) {
      const r = await replayEvidence({
        track: 'S', until: 45, zhHold: false,
        brain: ({ lastSeg, scripted, input }) => (lastSeg === 2 && scripted ? parseBrain(raw(scripted, bad), input) : undefined),
      });
      // Fifth replay of wave 12: the removed words are never said; asked again, then the final attempt
      // says layer 1's own line for the turn (silence is the worse failure).
      const step = must(turnStep(r, 2), `turn 2: ${bad}`);
      const attempts = attemptsOf(r, step.event.turn.id);
      expect(attempts.at(-1)?.event.finalAttempt, bad).toBe(true);
      for (const a of attempts) expect(a.event.brain?.verdict.say, bad).toBeNull();
      expectLastWord(r, step.event.turn.id, bad);
      expect(lines(r).filter((l) => l.text === bad), bad).toEqual([]);
    }
    const three = 'There are twelve values. They are small. The amount is large.';
    const r = await replayEvidence({
      track: 'S', until: 45, zhHold: false,
      brain: ({ lastSeg, scripted, input }) => (lastSeg === 2 && scripted ? parseBrain(raw(scripted, three), input) : undefined),
    });
    const step = must(turnStep(r, 2), 'turn 2: three sentences');
    const [first, last] = attemptsOf(r, step.event.turn.id);
    expect(first?.event.brain?.verdict).toMatchObject({ say: null, guardNote: expect.stringMatching(/sentences/i) });
    expect(last?.event.brain?.verdict).toMatchObject({ say: three, guardNote: expect.stringMatching(/sentences/i) });
    expectRefusedOnceThenSaid(r, step.event.turn.id, 'more than 2 sentences', 'three sentences');
    expect(bankReactions(r)).toEqual([]);
  });

  it('A21: policy rules: silence on a mustReply turn is never left as it is (asked again, then layer 1\'s line on the final attempt: fifth replay of wave 12); a hint nobody asked for is not granted (retest 2 replay, after wave 12 P3): refused once, then said on the final attempt and not counted', async () => {
    const hint = 'Try a dp array of size amount + 1.';
    const hintBriefs: (number | null)[] = [];
    const r = await replayEvidence({
      track: 'S', until: 300, zhHold: false,
      brain: ({ lastSeg, scripted, input }) => {
        if (lastSeg === 26 && scripted) return { ...scripted, act: 'silent', say: null, intent: null, answersPending: true };
        // Turn 27 has no scripted verdict (before wave 10 this case never ran): its layer-1 reading.
        if (lastSeg === 27) {
          hintBriefs.push(input.brief.hint?.level ?? null);
          const info = must(layer1Info(27, 'heard'), 'turn 27');
          return {
            heard: input.turn.heard, kind: info.category, also: info.also, answersPending: false, approach: info.approach, time: null, space: null,
            edgeIds: info.edgeIds, answerValue: null, lineRefs: [], act: 'reply', say: hint, intent: 'hint', guardNote: null,
          };
        }
        return undefined;
      },
    });
    // "Is that okay?" is owed a reply: a silent verdict, given twice, does not end it silently; the
    // final attempt says layer 1's line (fifth replay of wave 12), so turn 27 is read alone.
    const step26 = must(turnStep(r, 26), 'turn 26');
    expectLastWord(r, step26.event.turn.id, 'turn 26');
    const with26 = must(turnStep(r, 27), 'turn 27');
    expect(with26.event.turn.text.includes(step26.event.turn.text)).toBe(false);
    // Turn 27 ("What do you mean, what I assume?") is not a request
    // for help. The model wants a hint where none is allowed: the first attempt is refused with that
    // reason, no brief allows a rung, and on the final attempt the words are said (silence is the
    // worse failure) without counting as a hint (lead, retest 2 replay: the grant on any turn gave
    // "Is it correct?" a hint instead of an answer).
    const hintsBefore = with26.view.checklist.hintsUsed;
    const said = expectRefusedOnceThenSaid(r, with26.event.turn.id, 'gives a hint that is not allowed here', 'turn 27');
    expect(hintBriefs).toEqual([null, null]);
    expect(said.decision.say).toBe(hint);
    expect(said.view.hintLevel).toBe(0);
    expect(said.view.checklist.hintsUsed).toBe(hintsBefore);
    expect(lines(r).filter((l) => /amount \+ 1/.test(l.text)).map((l) => l.text)).toEqual([hint]);
    expect(bankReactions(r)).toEqual([]);
  });

  // ACC-m7: the repeat case, at the integration level (the policy part is guards.test.ts).
  it('A21: policy rules: a brain reply that asks a recent question again is refused once with the reason, then said on the final attempt (wave 12, P2: soft)', async () => {
    const r = await replayEvidence({ track: 'S', until: 382, zhHold: false });
    const asked = 'Take your time with the complexity: how does the work grow with the amount and the number of coins?';
    const again = await replayEvidence({
      track: 'S', until: 382, zhHold: false,
      brain: ({ lastSeg, scripted }) => (lastSeg === 30 && scripted ? { ...scripted, say: `Sure. ${asked}` } : undefined),
    });
    expect(text(replyTo(r, 26))).toContain(asked);
    // Wave 12: the model is told why and asked again; its final words are said.
    const step = must(turnStep(again, 30), 'turn 30');
    expectRefusedOnceThenSaid(again, step.event.turn.id, 'asks a question you already asked', 'turn 30');
    expect(lines(again).filter((l) => /how does the work grow/i.test(l.text) && l.t > 300).map((l) => l.text)).toEqual([`Sure. ${asked}`]);
    expect(bankReactions(again)).toEqual([]);
  });
});

describe('A27: typed text, Ask, Ctrl+Enter and the 45 s cap close the turn at once', () => {
  it('A27: a typed turn closes at once, skips hearing and is answered by the real policy', async () => {
    const r = await replayEvidence({ track: 'S', until: 20, zhHold: false });
    const { h } = r;
    const before = r.calls.filter((c) => c.task === 'hearTurn').length;
    h.actions.say('Can the amount be zero?');
    await h.settle();
    await goTo(h, 21);
    const step = must(turnSteps(r).find((s) => s.event.turn.typed), 'the typed turn');
    expect(step.event.turn.closedBy).toBe('typed');
    // The turn closes at once. TT-m5 (fix wave): its brief waits for the line still playing (the
    // opening, until 20.3 s), so the dispatch is bounded by that line's end, not by the close.
    expect(must(r.closedAt.get(step.event.turn.id), 'close of the typed turn')).toBeLessThanOrEqual(20.1);
    const opening = must(r.playback[0], 'the opening\'s playback');
    expect(step.clockSec).toBeLessThanOrEqual(Math.max(20, opening.to ?? 20) + 0.1);
    expect(r.calls.filter((c) => c.task === 'hearTurn').length).toBe(before);
    await goTo(h, 30);
    expect(replyToLine(r, step.event.turn.id).length).toBeGreaterThan(0);
  });

  it('A27: Ask (Ctrl+Enter) closes an open spoken turn at once', async () => {
    const r = await replayEvidence({ track: 'R', until: 20, zhHold: false });
    const { h } = r;
    h.speech.voiceOn();
    h.speech.segment('so how big can the amount get');
    await goTo(h, 21);
    h.speech.voiceOff();
    h.actions.ask();
    await h.settle();
    const step = must(turnSteps(r).find((s) => s.event.turn.closedBy === 'ask'), 'the asked turn');
    expect(step.clockSec).toBeLessThanOrEqual(21.1);
    await goTo(h, 30);
    expect(replyToLine(r, step.event.turn.id).length).toBeGreaterThan(0);
  });

  it('A27: 45 s of talk closes at the cap', async () => {
    const r = await replayEvidence({ track: 'R', until: 20, zhHold: false });
    const { h } = r;
    await speak(h, { startedAt: 20, endedAt: 70, draft: 'so I keep an array and I keep going and going without a pause' });
    const step = must(turnSteps(r).find((s) => s.event.turn.closedBy === 'cap'), 'the capped turn');
    expect(step.clockSec).toBeLessThanOrEqual(20 + DEFAULT_ROUTING.floor.maxTurnMs / 1000 + 0.2);
  });
});
