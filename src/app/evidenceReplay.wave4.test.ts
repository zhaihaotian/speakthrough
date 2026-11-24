// The integration replay, part 4 (wave 4, docs/briefs/iter2/wave4.md): the lead's decisions checked
// on the whole replayed conversation, on both tracks.
// - Decision 1: private mode makes no interviewerTurn call (layer 1 words every reply).
// - Decision 2: private mode speaks every line deviceOnly; with no device voice it is text only.
// - Decision 4: typed text sent while a spoken draft is open is its own turn, answered as typed.
// - Decision 6: the speaker gets the spoken form of code; the transcript keeps the code.
// - Decision 7: the complexity question at most twice before the first judge, never parked after
//   the pass, and at most twice after it.
// - ACC-m5 / N10: no bank line has more than 2 sentences.

import { beforeAll, describe, expect, it } from 'vitest';
import type { JudgeResult, TranscriptLine } from '@/contracts';
import { CODE_V2, JUDGE_V2 } from '@/session/fixtures/evidenceCoinChange';
import { goTo, speak } from '@/session/testkit/v3';
import { spokenText, TEXT_ONLY_NOTE } from '@/session/voice';
import { interviewerLines, lines, replayEvidence, replyToLine, spokenSteps, turnSteps } from './evidenceReplayDriver';
import type { Replay, Track } from './evidenceReplayDriver';

const TRACKS: Track[] = ['S', 'R'];
const PARKING = /see it in code|after the code|come back to/i;

const must = <T>(value: T | undefined | null, what: string): T => {
  if (value === undefined || value === null) throw new Error(`missing: ${what}`);
  return value;
};

/** Sentences of a line as a listener hears them; code in backticks is one word. */
export function sentences(text: string): string[] {
  return text.replace(/`[^`]*`/g, 'code').split(/(?<=[.?!])\s+/).map((x) => x.trim()).filter((x) => /[a-z0-9]/i.test(x));
}

const asksComplexity = (line: string): boolean => {
  const asked = sentences(line).filter((x) => x.endsWith('?'));
  return asked.some((q) => /complexit|how does the work grow/i.test(q));
};

const runs: Partial<Record<string, Replay>> = {};
const run = (key: string): Replay => must(runs[key], `replay ${key}`);

beforeAll(async () => {
  for (const track of TRACKS) {
    runs[`${track}-hybrid`] = await replayEvidence({ track });
    runs[`${track}-private`] = await replayEvidence({ track, interviewMode: 'private' });
    runs[`${track}-textOnly`] = await replayEvidence({ track, interviewMode: 'private', deviceVoice: false });
  }
}, 120_000);

describe.each(TRACKS)('track %s (wave 4)', (track) => {
  it('decision 1: private mode makes no interviewerTurn call at all; every reply is layer 1\'s', () => {
    const r = run(`${track}-private`);
    expect(r.calls.filter((c) => c.task === 'interviewerTurn')).toEqual([]);
    expect(r.h.view().interviewer?.engine).toBe('rules');
    expect(interviewerLines(r).filter((l) => l.words === 'brain')).toEqual([]);
    expect(turnSteps(r).every((s) => s.event.brain === null)).toBe(true);
    // Every turn still gets the reply it is owed (the hybrid run answers the same turns).
    expect(interviewerLines(r).length).toBeGreaterThan(10);
  });

  it('decision 2: private mode speaks every line deviceOnly; hybrid mode never does', () => {
    const p = run(`${track}-private`);
    expect(p.playback.length).toBeGreaterThan(10);
    expect(p.playback.filter((x) => !x.deviceOnly).map((x) => x.text)).toEqual([]);
    expect(p.playback.every((x) => x.audible)).toBe(true);
    expect(p.h.view().lines.filter((l) => l.who === 'system' && l.text === TEXT_ONLY_NOTE)).toEqual([]);
    expect(run(`${track}-hybrid`).playback.filter((x) => x.deviceOnly)).toEqual([]);
  });

  it('decision 2: private mode without a device voice: one "text only" system line, every line shown, no audio', () => {
    const r = run(`${track}-textOnly`);
    expect(r.h.view().lines.filter((l) => l.who === 'system' && l.text === TEXT_ONLY_NOTE)).toHaveLength(1);
    // Wave 5, decision 3 (and speech-review m1): a line that makes no sound is never handed to the
    // speaker, so nothing waits on a voice list and nothing could reach an online voice.
    expect(r.playback.map((x) => x.text)).toEqual([]);
    expect(r.h.speaker.prefetched).toEqual([]);
    // The transcript is the same conversation as with a voice: the candidate loses no line.
    expect(interviewerLines(r).map((l) => l.text)).toEqual(interviewerLines(run(`${track}-private`)).map((l) => l.text));
  });

  it('decision 6: the speaker gets the spoken form of code (no brackets, no ==, no backtick); the transcript keeps the code', () => {
    const r = run(`${track}-hybrid`);
    const quoting = interviewerLines(r).filter((l) => /`[^`]*[[\]=]/.test(l.text));
    expect(quoting.length).toBeGreaterThan(0);
    for (const l of quoting) {
      const played = must(r.playback.find((p) => p.text === spokenText(l.text)), `playback of ${l.text}`);
      expect(played.text, l.text).not.toMatch(/[[\]`]|==/);
      expect(l.text).toMatch(/`[^`]+`/);
    }
    for (const p of r.playback) expect(p.text, p.text).not.toMatch(/`|==|\w\[/);
  });

  it('ACC-m5 / N10: no bank line has more than 2 sentences', () => {
    for (const key of [`${track}-hybrid`, `${track}-private`]) {
      const r = run(key);
      // The opening reads the problem; it is the problem statement, not a reply.
      const bank = interviewerLines(r).filter((l) => (l.words ?? 'bank') === 'bank').slice(1);
      expect(bank.length).toBeGreaterThan(track === 'S' && key.endsWith('hybrid') ? 0 : 5);
      const long = bank.filter((l) => sentences(l.text).length > 2).map((l) => `${l.t}: ${l.text}`);
      expect(long, key).toEqual([]);
    }
  });

  it('decision 7: the complexity question at most twice before the first judge', () => {
    for (const key of [`${track}-hybrid`, `${track}-private`]) {
      const r = run(key);
      const firstJudge = must(r.steps.find((s) => s.event.kind === 'judged'), 'first judge').at;
      const asks = spokenSteps(r).filter((s) => s.event.outcome !== 'dropped' && s.event.at < firstJudge && asksComplexity(s.event.line));
      expect(asks.length, key).toBeLessThanOrEqual(2);
    }
  });

  it('decision 4: typed text sent while a spoken draft is open is its own turn, answered as typed', async () => {
    const r = await replayEvidence({ track, until: 300, zhHold: false });
    const { h } = r;
    const garbage = 'bottom up bottom up greedy infinity';
    const typed = 'Can the amount be zero?';
    h.speech.voiceOn();
    h.speech.interim(garbage);
    await goTo(h, 301);
    h.actions.say(typed);
    await h.settle();
    h.speech.voiceOff();
    await goTo(h, 315);
    const after = turnSteps(r).filter((s) => s.event.at >= 300);
    const mine = must(after.find((s) => s.event.turn.typed), 'the typed turn');
    expect(mine.event.turn.text).toBe(typed);
    expect(mine.event.turn.closedBy).toBe('typed');
    // The spoken draft closed first, as a turn of its own (or was dropped); it never joined the typed text.
    for (const s of after) if (s !== mine) expect(s.event.turn.text).not.toContain(typed);
    expect(lines(r).filter((l) => l.who === 'you' && l.text.includes(garbage) && l.text.includes(typed))).toEqual([]);
    const reply = replyToLine(r, mine.event.turn.id);
    expect(reply.length).toBeGreaterThan(0);
    expect(reply.map((l) => l.text).join(' ')).toMatch(/amount|zero|\b0\b/i);
    expect(reply.map((l) => l.text).join(' ')).not.toMatch(/greedy|bottom up/i);
  });
});

/** The candidate fixes V2 (line 5 guarded), the tests pass, then answers the complexity question. */
const PASS: JudgeResult = {
  ...JUDGE_V2, passed: JUDGE_V2.total, allPassed: true, shortestFail: null,
  tests: JUDGE_V2.tests.map((t) => ({ ...t, ok: true, got: t.expected, error: null })),
};
const V3 = CODE_V2.replace('        dp[value] = 1 \n', '        if value <= amount: dp[value] = 1\n');

async function afterPass(track: Track, answers: string[]): Promise<{ r: Replay; from: number }> {
  const r = await replayEvidence({ track, until: 560 });
  r.h.runner.judgeOutcomes = [...r.h.runner.judgeOutcomes, PASS];
  await goTo(r.h, 580);
  r.h.actions.setCode(V3);
  await r.h.settle();
  await goTo(r.h, 600);
  r.h.actions.done();
  await r.h.settle();
  let at = 615;
  for (const text of answers) {
    await speak(r.h, { startedAt: at, endedAt: at + text.split(/\s+/).length * 0.4, draft: text });
    at += 25;
    await goTo(r.h, at - 2);
  }
  await goTo(r.h, at + 20);
  return { r, from: 598 };
}

const after = (r: Replay, from: number): TranscriptLine[] => interviewerLines(r).filter((l) => l.t >= from);

describe.each(TRACKS)('track %s (wave 4, decision 7 after the pass)', (track) => {
  it('decision 7: "I don\'t know" after the pass is never parked; the question comes at most twice after it', async () => {
    const { r, from } = await afterPass(track, ['I do not know', 'I am not sure', 'no idea really']);
    expect(r.steps.filter((s) => s.event.kind === 'judged').at(-1)?.event).toMatchObject({ result: { allPassed: true } });
    const said = after(r, from);
    expect(said.length).toBeGreaterThan(0);
    expect(said.filter((l) => PARKING.test(l.text)).map((l) => l.text)).toEqual([]);
    expect(said.filter((l) => asksComplexity(l.text)).length).toBeLessThanOrEqual(2);
  });

  it('decision 7: two bare answers after the pass: the question comes at most twice, never parked', async () => {
    const { r, from } = await afterPass(track, [
      'So we loop over the amount and for each amount we try every coin',
      'Yeah so that is how it works',
    ]);
    const said = after(r, from);
    expect(said.filter((l) => PARKING.test(l.text)).map((l) => l.text)).toEqual([]);
    expect(said.filter((l) => asksComplexity(l.text)).length).toBeLessThanOrEqual(2);
  });
});

describe.each(TRACKS)('track %s (wave 4, N4: a complexity said in words)', (track) => {
  it('N4: "O of amount times number of coins" is recorded in the candidate\'s words, never as letter soup, and not asked again', async () => {
    const claim = 'The time is O of amount times number of coins and the space is O of amount';
    const { r, from } = await afterPass(track, [claim]);
    const detail = r.policy().view().checklist.complexity?.detail ?? '';
    expect(detail).not.toMatch(/[a-z]\*[a-z]\*[a-z]/);
    expect(`${r.policy().view().complexity.time ?? ''} ${r.policy().view().complexity.space ?? ''}`).not.toMatch(/[a-z]\*[a-z]\*[a-z]/);
    const answeredAt = must(lines(r).find((l) => l.who === 'you' && l.text.startsWith('The time is O of amount')), 'the claim').t;
    expect(after(r, answeredAt).filter((l) => asksComplexity(l.text)).map((l) => l.text)).toEqual([]);
    expect(after(r, from).length).toBeGreaterThan(0);
  });
});
