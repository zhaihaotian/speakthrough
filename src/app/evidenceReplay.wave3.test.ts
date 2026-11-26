// The integration replay, part 3 (fix wave 2026-11-24, docs/briefs/iter2/fixwave.md): what the
// verifiers found the keyword tests let through, checked on the whole replayed conversation.
// - Turn-taking: no go-ahead without a time claim; the interviewer never talks over a turn.
// - Content: the V1 crash question names no subscript it cannot know; a stale crash says so.
// - ACC-m9: every replayed turn is a fixture turn; R's context differences are listed.
// - The interviewer's voice (decisions 1 and 2): one voice for the interview (a line that quotes
//   code is not marked localOnly); the speaker never gets a backtick, Replay and "repeat" included.
// Wave 11: the runs that used Private mode to get layer 1's own wording now use a run with no model
// engine (`noModel`), which says the same lines.

import { beforeAll, describe, expect, it } from 'vitest';
import { EVIDENCE_SEGMENTS, EVIDENCE_TURNS, layer1Info } from '@/session/fixtures/evidenceCoinChange';
import { spokenText } from '@/session/voice';
import { goTo, speak } from '@/session/testkit/v3';
import { interviewerLines, lastSegOfDraft, lines, replayEvidence, turnStep, turnSteps } from './evidenceReplayDriver';
import type { Replay, Track } from './evidenceReplayDriver';
import { expectHeldOver, expectRefusedOnceThenSaid, isHeldOver, turnsById } from './evidenceReplayHeld';

const TRACKS: Track[] = ['S', 'R'];
/** A candidate segment of this many words or fewer is a backchannel ("uh", "Um ah"), not a turn. */
const BACKCHANNEL_WORDS = 2;
/** "Go ahead" as agreement to code; "go ahead and run it" is not about the plan. */
const GO_AHEAD = /\bgo ahead\b(?!\s+and run)/i;

const must = <T>(value: T | undefined | null, what: string): T => {
  if (value === undefined || value === null) throw new Error(`missing: ${what}`);
  return value;
};

const hybrid: Partial<Record<Track, Replay>> = {};
const rules: Partial<Record<Track, Replay>> = {};
beforeAll(async () => {
  for (const track of TRACKS) {
    hybrid[track] = await replayEvidence({ track });
    rules[track] = await replayEvidence({ track, noModel: true });
  }
}, 60_000);
const replay = (track: Track): Replay => must(hybrid[track], `replay ${track}`);
/** No model engine can be asked: layer 1 words every reply. */
const rulesReplay = (track: Track): Replay => must(rules[track], `rules replay ${track}`);

const turnOfSeg = (i: number): number => EVIDENCE_TURNS.findIndex((t) => t.includes(i));

/**
 * Interviewer playback that talks over the candidate, from the driver's playback times: a line
 * that starts while a segment is being said, or one that starts in a pause INSIDE a turn and
 * plays into the turn's next segment (the ACC-M1 cut-in). A candidate who starts talking while
 * a line plays after their turn closed is a barge-in, which the voice handles (not modelled here).
 */
function talksOver(r: Replay): string[] {
  const found: string[] = [];
  for (const p of r.playback) {
    const end = p.to ?? Number.POSITIVE_INFINITY;
    EVIDENCE_SEGMENTS.forEach((s, i) => {
      if (s.draft.split(/\s+/).length <= BACKCHANNEL_WORDS) return;
      const what = `"${p.text}" (${p.from.toFixed(1)}-${end.toFixed(1)}) over segment ${i} (${s.startedAt}-${s.endedAt})`;
      if (p.from > s.startedAt && p.from < s.endedAt) found.push(`starts inside: ${what}`);
      const prev = EVIDENCE_SEGMENTS[i - 1];
      if (prev && turnOfSeg(i - 1) === turnOfSeg(i) && p.from >= prev.endedAt && p.from < s.startedAt && end > s.startedAt) {
        found.push(`cuts into the turn: ${what}`);
      }
    });
  }
  return found;
}

describe.each(TRACKS)('track %s (fix wave)', (track) => {
  it('ACC-M1 / decision 4: no agreeing go-ahead while no time complexity was stated', () => {
    const r = replay(track);
    for (const step of r.steps) {
      const say = step.decision.say ?? '';
      if (step.decision.move === 'goAhead' || GO_AHEAD.test(say)) expect(step.timeClaim, `"${say}" at ${step.at}`).not.toBeNull();
    }
    if (track === 'R') {
      // The candidate never states a complexity on this track: nothing may agree to one.
      expect(r.steps.every((s) => s.timeClaim === null)).toBe(true);
      expect(interviewerLines(r).filter((l) => GO_AHEAD.test(l.text)).map((l) => l.text)).toEqual([]);
    }
  });

  it('ACC-M1: no interviewer playback talks over a candidate segment longer than a backchannel', () => {
    expect(talksOver(replay(track))).toEqual([]);
  });

  it('ACC-M2 / decision 5: the V1 crash question never names "i - value" (dp[i] is the index out of range)', () => {
    const r = replay(track);
    // Quoting the whole line in backticks is a fact; asking about `i - value` is the guess.
    for (const l of interviewerLines(r)) expect(l.text.replace(/`[^`]*`/g, (q) => (q.length > 20 ? '<line>' : q)), `${l.t}`).not.toMatch(/\bi\s*-\s*value\b/);
    const crash = interviewerLines(r).filter((l) => /line 10/.test(l.text) && /\?/.test(l.text) && l.t > 389 && l.t < 420);
    expect(crash.length).toBeGreaterThan(0);
    for (const l of crash) expect(l.text).toMatch(/which index|how long/i);
  });

  it('ACC-M3 / decision 6: the answer at about 465 calls the line-10 crash the last run, before the edit (layer 1\'s wording: no model engine; S hybrid, wave 12: refused once, then the model\'s words)', () => {
    // Wave 10: this checks layer 1's own wording of the stale crash, which hybrid mode no longer says
    // as a reaction; a run with no model engine keeps it. (Track R is rule-only: the same line in both runs.)
    // Wave 12: on S hybrid the model's final words are said too, and they hold to the same rules.
    for (const r of [rulesReplay(track), replay(track)]) {
      const line = must(interviewerLines(r).find((l) => l.t >= 464 && l.t < 470), 'the line at about 465');
      expect(line.text).toMatch(/line 11/i);
      if (/line 10/.test(line.text)) expect(line.text).toMatch(track === 'R' ? /in the last run, before your edit/ : /in the last run/);
      // A crash of the old code is never stated as a fact about the code on screen.
      expect(line.text).not.toMatch(/\b(?:the tests|it|your code) (?:crash|crashes|raises)\b/i);
    }
    if (track === 'S') {
      // S hybrid: the model's answer quizzes the crash the edit removed. Wave 12, P2: that guard is
      // soft: the model is told why and asked again, and its final words (the scripted model says the
      // same) are said, never layer 1's line.
      const r = replay(track);
      const said = expectRefusedOnceThenSaid(r, must(turnStep(r, 34), 'turn 34').event.turn.id, 'asks about a crash their latest edit may have removed', 'turn 34');
      expect(interviewerLines(r).filter((l) => l.t >= 464 && l.t < 470).map((l) => [l.words, l.text])).toEqual([['brain', said.decision.say]]);
    }
  });

  it('decision 2: no backtick reaches the speaker; the transcript keeps them', () => {
    const r = replay(track);
    expect(r.playback.filter((p) => p.text.includes('`')).map((p) => p.text)).toEqual([]);
    expect(interviewerLines(r).some((l) => l.text.includes('`'))).toBe(true);
  });

  it('decision 1 (hybrid): a line that quotes the code is not localOnly; one voice for the interview', () => {
    const r = replay(track);
    const quoting = interviewerLines(r).filter((l) => l.text.includes('`'));
    expect(quoting.length).toBeGreaterThan(0);
    for (const l of quoting) {
      // Wave 4, decision 6: the speaker gets the spoken form of the code, not the code.
      const played = must(r.playback.find((p) => p.text === spokenText(l.text)), `playback of ${l.text}`);
      expect(played.localOnly, l.text).toBe(false);
    }
    expect(r.playback.every((p) => !p.localOnly)).toBe(true);
  });

  it('A22 (ACC-m11): an English turn of 6+ words that hearing leaves unchanged is polished, from the shown text', async () => {
    const r = await replayEvidence({ track, until: 300, zhHold: false });
    // No fixture segment lies in this clip: hearing misses on S, so the draft stands as the shown text.
    const said = 'so I keep one table entry for every amount';
    await speak(r.h, { startedAt: 300, endedAt: 304, draft: said });
    await goTo(r.h, 312);
    const line = must(lines(r).find((l) => l.who === 'you' && l.text === said), 'the plain English line');
    expect(line.heardAs ?? null).toBeNull();
    expect(r.h.ai.callsOf('polishEnglish').map((c) => c.input.utterance)).toContain(said);
  });

  it('Replay and "repeat": the speaker never gets a backtick (layer 1\'s lines: no model engine)', async () => {
    const r = await replayEvidence({ track, noModel: true });
    const { h } = r;
    const last = must(interviewerLines(r).at(-1), 'the last interviewer line');
    const quoting = must(interviewerLines(r).find((l) => l.text.includes('`')), 'a line that quotes code');
    h.actions.replay(last.id);
    await goTo(h, 602);
    h.actions.replay(quoting.id, 0.8);
    await goTo(h, 612);
    h.actions.say('Sorry, can you repeat that?');
    await goTo(h, 625);
    const replays = r.playback.filter((p) => p.from >= 600);
    expect(replays.length).toBeGreaterThanOrEqual(3);
    expect(r.playback.filter((p) => p.text.includes('`'))).toEqual([]);
  });
});

/**
 * Track R turns whose context differs from the fixture's (ACC-m9), each with the reason. (Seg 25
 * left this list in wave 4: R no longer asks for complexity on the cut-off turn 22, so the
 * explanation answers the approach question, as in the fixture.) LAYER1
 * assumes the question the evidence session had pending; on R the rule track asked something else.
 */
const R_CONTEXT: Readonly<Record<number, { category: string; why: string }>> = {
  36: { category: 'answer', why: 'the Translator keeps "line And something wrong": no question cue, read under the pending failing input' },
};

/**
 * Track S turns whose text differs from the fixture's heard text, each with the reason (wave 12).
 */
const S_CONTEXT: Readonly<Record<number, { category: string; why: string }>> = {
  36: {
    category: 'answer',
    why: 'decision S4: the draft "你 的 line And something wrong" has three or more Latin words, so it stands as English (hearing\'s English meaning is set aside): no question cue, read under the pending failing input',
  },
};

/**
 * The fixture turns read joined with a held-over turn. Wave 10 had S: [33, 36] (the replies to 30 and
 * 34 were refused); wave 12 (P2) says those replies on the final attempt, so none is joined.
 */
const S_JOINED: Readonly<Record<Track, number[]>> = { S: [], R: [] };

describe('fixture agreement', () => {
  it('ACC-m9: every replayed turn is one of the fixture turns, on both tracks, none skipped', () => {
    for (const track of TRACKS) {
      // Wave 10: a turn asked again is one turn (its attempts share its id). A turn read joined with a
      // held-over one keeps its own draft, so it is still its fixture turn.
      const replayed = turnsById(replay(track)).map((t) => lastSegOfDraft(must(t.attempts[0], t.id).event.turn.draft));
      expect(replayed, track).toEqual(EVIDENCE_TURNS.map((t) => t[t.length - 1]));
    }
  });

  it('layer 1 of the real rule-only client equals the fixture on every replayed turn (S: heard, R: draft), except the listed R context turns and the S turns read joined with a held-over one', () => {
    for (const track of TRACKS) {
      const r = replay(track);
      const joined = new Set<string>();
      for (const { id } of turnsById(r)) {
        if (!isHeldOver(r, id)) continue;
        const next = expectHeldOver(r, id, 'auto', `${track} ${id}`);
        if (next) joined.add(next.event.turn.id);
      }
      // A turn read with a held-over one is read as one text with it; layer 1 reads that joined
      // text, which the fixture has no row for (none on either track since wave 12).
      expect([...joined].map((id) => lastSegOfDraft(must(turnSteps(r).find((s) => s.event.turn.id === id), id).event.turn.draft)), track).toEqual(S_JOINED[track]);
      for (const step of turnSteps(r)) {
        if (joined.has(step.event.turn.id)) continue;
        const seg = must(lastSegOfDraft(step.event.turn.draft), `fixture turn of "${step.event.turn.draft}"`);
        const listed = (track === 'R' ? R_CONTEXT : S_CONTEXT)[seg];
        const want = listed?.category ?? (layer1Info(seg, track === 'S' ? 'heard' : 'draft') ?? layer1Info(seg, 'heard'))?.category;
        expect({ track, seg, category: step.event.turn.info.category }).toEqual({ track, seg, category: want });
      }
    }
    // The R explanation keeps its traced example, as on S (it decides the judge's question, A9).
    expect(must(turnStep(replay('R'), 25), 'R turn 25').event.turn.info.also).toContain('tracing');
  });
});
