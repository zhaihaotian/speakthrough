// The integration replay, part 2 (part 1: evidenceReplay.test.ts): whole acceptance items that
// need their own run of the evidence session through the real session + policy + rule-only client:
// engine switching (A20), brain replies that break a rule (A21), and the immediate closes (A27).

import { describe, expect, it } from 'vitest';
import { AiMissError, DEFAULT_ROUTING } from '@/contracts';
import type { TranscriptLine } from '@/contracts';
import { parseBrain } from '@/ai/tasks/interviewerTurn';
import { goTo, speak } from '@/session/testkit/v3';
import { replayEvidence, replyTo, replyToLine, turnStep, turnSteps } from './evidenceReplayDriver';

const text = (ls: TranscriptLine[]): string => ls.map((l) => l.text).join(' ');
const must = <T>(value: T | undefined | null, what: string): T => {
  if (value === undefined || value === null) throw new Error(`missing: ${what}`);
  return value;
};

// Wave 4, decision 1: the device words replies only with routing.deviceBrain true. These two keep
// the wave-3 behaviour under that flag; the default (false) is the describe block below.
const WITH_DEVICE_BRAIN = { deviceBrain: true, brain: DEFAULT_ROUTING.brain } as const;

describe('A20: the brain switches engines (hybrid, routing.deviceBrain true)', () => {
  it('A20: two cloud timeouts in a row: each missed turn gets layer 1\'s line; the device runs from the next turn and lastSwitch says why; the cloud is tried again after 60 s', async () => {
    const r = await replayEvidence({
      track: 'S', routing: WITH_DEVICE_BRAIN, until: 300, zhHold: false,
      brain: ({ lastSeg, engine }) => (engine === 'cloud' && (lastSeg === 2 || lastSeg === 3)
        ? new AiMissError('interviewerTurn', 'cloud', 'timeout', 'deadline') : undefined),
    });
    for (const seg of [2, 3]) {
      const reply = replyTo(r, seg);
      expect(reply.length, `turn ${seg}`).toBeGreaterThan(0);
      expect(reply[0]?.words).toBe('bank');
    }
    const switchAt = must(turnStep(r, 3), 'turn 3').clockSec;
    const brainCalls = r.calls.filter((c) => c.task === 'interviewerTurn');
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
  it('A20: two cloud timeouts in a row: each missed turn gets layer 1\'s line; then the built-in replies (rules), never the device; the cloud is tried again after 60 s', async () => {
    expect(DEFAULT_ROUTING.deviceBrain).toBe(false);
    const r = await replayEvidence({
      track: 'S', routing: { brain: DEFAULT_ROUTING.brain }, until: 300, zhHold: false,
      brain: ({ lastSeg, engine }) => (engine === 'cloud' && (lastSeg === 2 || lastSeg === 3)
        ? new AiMissError('interviewerTurn', 'cloud', 'timeout', 'deadline') : undefined),
    });
    for (const seg of [2, 3]) {
      const reply = replyTo(r, seg);
      expect(reply.length, `turn ${seg}`).toBeGreaterThan(0);
      expect(reply[0]?.words).toBe('bank');
    }
    const brainCalls = r.calls.filter((c) => c.task === 'interviewerTurn');
    expect(brainCalls.filter((c) => c.opts?.engines?.includes('device'))).toEqual([]);
    const switchAt = must(turnStep(r, 3), 'turn 3').clockSec;
    // Between the switch and the retry, turns get layer 1's line at once: no brain call at all.
    const retryAt = switchAt + DEFAULT_ROUTING.brain.cloudRetryAfterMs / 1000;
    expect(brainCalls.filter((c) => c.atSec > switchAt + 0.5 && c.atSec < retryAt)).toEqual([]);
    const back = must(brainCalls.find((c) => c.atSec > switchAt + 0.5), 'the cloud again');
    expect(back.opts?.engines).toEqual(['cloud']);
    expect(must(turnStep(r, 25), 'turn 25').event.brain?.engine).toBe('cloud');
    for (const l of r.h.view().lines.filter((x) => x.who === 'interviewer')) expect(l.source, l.text).not.toBe('on_device');
  });

  it('A20: a 429 moves to the built-in replies at once: the same turn gets layer 1\'s line, lastSwitch says quota, no device call', async () => {
    const r = await replayEvidence({
      track: 'S', until: 75, zhHold: false,
      // Wave 9: a must-reply turn tries the cloud again even while it is switched off, so the
      // quota error stays for every later cloud call.
      brain: ({ lastSeg, engine }) => (engine === 'cloud' && (lastSeg ?? 0) >= 2 ? new AiMissError('interviewerTurn', 'cloud', 'quota', 'HTTP 429') : undefined),
    });
    expect(replyTo(r, 2)[0]).toMatchObject({ words: 'bank' });
    expect(r.h.view().interviewer).toMatchObject({ engine: 'rules', lastSwitch: { from: 'cloud', to: 'rules', reason: 'quota' } });
    const step3 = must(turnStep(r, 3), 'turn 3');
    expect(step3.event.brain).toBeNull();
    expect(replyTo(r, 3).length).toBeGreaterThan(0);
    expect(replyTo(r, 3)[0]?.words).toBe('bank');
    expect(r.calls.filter((c) => c.task === 'interviewerTurn' && c.opts?.engines?.includes('device'))).toEqual([]);
  });
});

describe('A21: brain replies that break a rule never reach the candidate', () => {
  const raw = (verdict: object, say: string): string => JSON.stringify({ ...verdict, act: 'reply', say });

  it('A21: content rules: the AI guard drops a "wrong" reply (guardNote) and the policy answers with layer 1', async () => {
    const r = await replayEvidence({
      track: 'S', until: 45, zhHold: false,
      brain: ({ lastSeg, scripted, input }) => (lastSeg === 2 && scripted
        ? parseBrain(raw(scripted, "That's wrong. There are at most twelve coin values."), input) : undefined),
    });
    const step = must(turnStep(r, 2), 'turn 2');
    expect(step.event.brain?.verdict.say).toBeNull();
    expect(step.event.brain?.verdict.guardNote).toBeTruthy();
    const reply = replyTo(r, 2);
    expect(reply).toHaveLength(1);
    expect(reply[0]?.words).toBe('bank');
    expect(text(reply)).not.toMatch(/wrong/i);
  });

  it('A21: content rules: code, three sentences and "I will add a check" are dropped by the guard', async () => {
    for (const bad of [
      'Use dp = [0] * (amount + 1) here.',
      'There are twelve values. They are small. The amount is large.',
      'I will add a check for that.',
    ]) {
      const r = await replayEvidence({
        track: 'S', until: 45, zhHold: false,
        brain: ({ lastSeg, scripted, input }) => (lastSeg === 2 && scripted ? parseBrain(raw(scripted, bad), input) : undefined),
      });
      const reply = replyTo(r, 2);
      expect(reply.length, bad).toBe(1);
      expect(text(reply), bad).not.toBe(bad);
      expect(reply[0]?.words, bad).toBe('bank');
    }
  });

  it('A21: policy rules: silence on a mustReply turn and a hint nobody asked for are replaced', async () => {
    const r = await replayEvidence({
      track: 'S', until: 300, zhHold: false,
      brain: ({ lastSeg, scripted }) => {
        if (!scripted) return undefined;
        if (lastSeg === 26) return { ...scripted, act: 'silent', say: null, intent: null, answersPending: true };
        if (lastSeg === 27) return { ...scripted, say: 'Try a dp array of size amount + 1.', intent: 'hint' };
        return undefined;
      },
    });
    const r26 = replyTo(r, 26);
    expect(r26.length).toBeGreaterThan(0);
    expect(r26[0]?.words).toBe('bank');
    const r27 = text(replyTo(r, 27));
    expect(r27).not.toMatch(/amount \+ 1/);
    expect(replyTo(r, 27).length).toBeGreaterThan(0);
  });

  // ACC-m7: the repeat case, at the integration level (the policy part is guards.test.ts).
  it('A21: policy rules: a brain reply that asks a recent question again is replaced', async () => {
    const r = await replayEvidence({ track: 'S', until: 382, zhHold: false });
    const asked = 'Take your time with the complexity: how does the work grow with the amount and the number of coins?';
    const again = await replayEvidence({
      track: 'S', until: 382, zhHold: false,
      brain: ({ lastSeg, scripted }) => (lastSeg === 30 && scripted ? { ...scripted, say: `Sure. ${asked}` } : undefined),
    });
    expect(text(replyTo(r, 26))).toContain(asked);
    const reply = replyTo(again, 30);
    expect(reply.length).toBeGreaterThan(0);
    expect(reply[0]?.words).toBe('bank');
    expect(text(reply)).not.toMatch(/how does the work grow/i);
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
