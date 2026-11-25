// The integration replay, part 6 (wave 6, docs/briefs/iter2/wave6.md), on both tracks, with the
// model and with no model engine ('rules'). What "playing the owner" still found, checked on the whole evidence session:
// - Decision 6: no interviewer line is word for word the line said just before it.
// - Decision 2: a turn said to the interviewer that layer 1 has a spoken reply for is never left
//   silent by a silent brain (track S: the fixture's verdicts, and every verdict forced silent with
//   the kind of the lead's device case; track R: every model call misses). Wave 10 (hybrid: layer 1
//   never words a reaction): in hybrid mode such a turn is not answered by layer 1 either: the model
//   is asked again, then the turn is held over with one system line and read with the next turn.
//   A run with no model engine and track R (no model can be asked) keep layer 1's reply.
// - Decision 4: a reply to an explanation starts no earlier than 3.5 s after the candidate's last
//   voice, and no interviewer line starts while a candidate segment is being said.
// - Decision 1: the session's turn assembler and the policy read "cut off" with the one shared
//   function, and give the same verdict for every candidate turn of the replay.

import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { BrainVerdict, PendingAsk, UtteranceCategory } from '@/contracts';
import { EVIDENCE_SEGMENTS } from '@/session/fixtures/evidenceCoinChange';
import { dangling } from '@/session/policy/cues';
import { endingOf } from '@/session/turnText';
import { cutOff } from '@/shared/cutOff';
import { goTo, speak } from '@/session/testkit/v3';
import { interviewerLines, lines, replayEvidence, replyToLine, turnSteps } from './evidenceReplayDriver';
import type { Replay, Track } from './evidenceReplayDriver';
import { bankReactions, expectHeldOver, expectSilenceStands, turnsById } from './evidenceReplayHeld';

/** Every call of the shared cut-off rule, with the module that made it (from the call stack). */
const cutOffCalls = vi.hoisted(() => [] as { text: string; result: boolean; caller: 'session' | 'policy' | 'other' }[]);

vi.mock('@/shared/cutOff', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/shared/cutOff')>();
  return {
    ...real,
    cutOff: (text: string): boolean => {
      const result = real.cutOff(text);
      const stack = new Error().stack ?? '';
      const caller = /session\/policy\//.test(stack) ? 'policy' : /session\/turnText\.ts/.test(stack) ? 'session' : 'other';
      cutOffCalls.push({ text, result, caller });
      return result;
    },
  };
});

const TRACKS: Track[] = ['S', 'R'];
/** 'rules': no model engine can be asked (`noModel`), so layer 1 words the replies. */
const MODES = ['hybrid', 'rules'] as const;
/** Decision 2: the layer-1 categories that are said to the interviewer ('done' only without a judge). */
const TO_INTERVIEWER: ReadonlySet<UtteranceCategory> = new Set<UtteranceCategory>([
  'question', 'codeQuestion', 'checkIdea', 'clarifyLast', 'willRun', 'repeat', 'slower', 'timeAsk', 'howToSay', 'done',
]);
/** Decision 4: questions that are answered with an explanation. */
const EXPLAIN_ASKS: ReadonlySet<PendingAsk> = new Set<PendingAsk>(['approach', 'walkthrough', 'optimize', 'followUp', 'selfAssess']);
const DIRECT: ReadonlySet<UtteranceCategory> = new Set<UtteranceCategory>([...TO_INTERVIEWER, 'stuck']);
const EXPLAIN_QUIET_SEC = 3.5;

const must = <T>(value: T | undefined | null, what: string): T => {
  if (value === undefined || value === null) throw new Error(`missing: ${what}`);
  return value;
};

/** A brain that hears the turn and says nothing, labelled as in the lead's device case. */
const silentVerdict = (heard: string): BrainVerdict => ({
  heard, kind: 'startCoding', also: [], answersPending: false, approach: null, time: null, space: null, edgeIds: [],
  answerValue: null, lineRefs: [], act: 'silent', say: null, intent: null, guardNote: null,
});

const runs: Partial<Record<string, Replay>> = {};
const run = (key: string): Replay => must(runs[key], `replay ${key}`);
let replayCalls: typeof cutOffCalls = [];

beforeAll(async () => {
  cutOffCalls.length = 0;
  for (const track of TRACKS) {
    for (const interviewMode of MODES) runs[`${track}-${interviewMode}`] = await replayEvidence({ track, noModel: interviewMode === 'rules' });
  }
  replayCalls = [...cutOffCalls];
  for (const interviewMode of MODES) {
    runs[`S-${interviewMode}-silent`] = await replayEvidence({
      track: 'S', noModel: interviewMode === 'rules', brain: ({ input }) => silentVerdict(input.turn.heard),
    });
  }
}, 240_000);

/** The end of the candidate's last voice at or before `t` (seconds), from the segments said so far. */
const lastVoiceBefore = (t: number): number =>
  Math.max(-Infinity, ...EVIDENCE_SEGMENTS.filter((s) => s.startedAt <= t).map((s) => s.endedAt));

describe.each(TRACKS)('track %s (wave 6)', (track) => {
  const keys = MODES.map((m) => `${track}-${m}`);

  it('decision 6: no interviewer line is the same as the interviewer line just before it', () => {
    for (const key of [...keys, ...(track === 'S' ? MODES.map((m) => `S-${m}-silent`) : [])]) {
      const said = interviewerLines(run(key)).map((l) => l.text.trim());
      // Wave 10: with every verdict silent in hybrid mode, no reaction is said at all: only the
      // opening, the unprompted lines and the judge's lines remain (each said, none a reaction).
      if (key === 'S-hybrid-silent') {
        expect(said.length, key).toBeGreaterThanOrEqual(4);
        expect(bankReactions(run(key)), key).toEqual([]);
        expect(turnSteps(run(key)).filter((s) => s.decision.say !== null && s.decision.words === 'brain'), key).toEqual([]);
      } else expect(said.length, key).toBeGreaterThan(10);
      said.forEach((line, i) => {
        if (i > 0) expect(line, `${key}: line ${i} repeats the line before it`).not.toBe(said[i - 1]);
      });
    }
  });

  it('decision 2: a turn said to the interviewer that layer 1 has a spoken reply for is never left silent by a silent brain (hybrid S, wave 10: asked again, then held over with one system line, never layer 1\'s line)', () => {
    const silentKeys = track === 'S' ? [...keys, ...MODES.map((m) => `S-${m}-silent`)] : keys;
    for (const key of silentKeys) {
      const r = run(key);
      // Track R is rule-only: no model can be asked, so layer 1 answers there in both runs.
      const hybrid = track === 'S' && key.includes('hybrid');
      let checked = 0;
      for (const { id, attempts } of turnsById(r)) {
        const step = must(attempts[0], id);
        const v = step.event.brain?.verdict ?? null;
        const brainSilent = v === null || v.act === 'silent' || v.say === null;
        if (!brainSilent) continue;
        const brief = r.briefs.find((b) => b.at === step.event.at && b.turnText === step.event.turn.text)?.brief;
        if (!brief?.fallback.say) continue;
        if (!TO_INTERVIEWER.has(step.event.turn.info.category)) continue;
        // 'done' that goes to the judge is answered by the judge's lines, not by a reply.
        if (step.event.turn.info.category === 'done' && !brief.callBrain) continue;
        checked += 1;
        if (hybrid) {
          // Not left silent without a word: the model is asked again; then one system line tells the
          // candidate, and the turn is read with their next one. Layer 1's line is never said.
          // Except (decision 2 of wave 10) an optional reaction: a turn layer 1's own reading takes
          // neither as addressed nor as an answer to its open question, read silent twice by the
          // model, keeps its silence.
          const label = `${key}: "${step.event.turn.text}" (layer 1: "${brief.fallback.say}")`;
          // Policy third pass: an answer to the interviewer's own open question stays owed too.
          if (brief.addressed || brief.answersPending) expectHeldOver(r, id, 'noAnswer', label);
          else expectSilenceStands(r, id, label);
          continue;
        }
        expect(step.decision.say, `${key}: "${step.event.turn.text}" (layer 1: "${brief.fallback.say}")`).not.toBeNull();
        expect(replyToLine(r, step.event.turn.id).length, `${key}: no line after "${step.event.turn.text}"`).toBeGreaterThan(0);
      }
      // Forced silence and track R cover several such turns. S-hybrid (the fixture's verdicts) has
      // none since wave 10: the driver's default model answers the turns the fixture does not
      // script, and the fixture's own silent verdict (turn 22) is on a turn nobody addressed.
      expect(checked, key).toBeGreaterThan(key === 'S-hybrid' ? -1 : 2);
      if (hybrid) expect(bankReactions(r), key).toEqual([]);
    }
  });

  it('decision 2 (the lead\'s device case): "… let me run it first" with the brain silent (kind startCoding) gets "go ahead and run it" (hybrid S, wave 10: asked again, then held over, never layer 1\'s line)', async () => {
    for (const interviewMode of MODES) {
      // Without the Done button pressed at 377 s, which starts the tests and changes the reply.
      const r = await replayEvidence({
        track, noModel: interviewMode === 'rules', until: 400, doneButton: false, ...(track === 'S' ? { brain: ({ input }) => silentVerdict(input.turn.heard) } : {}),
      });
      const runFirst = must(turnSteps(r).find((s) => /let me run (it )?first/i.test(s.event.turn.text)), `${interviewMode}: the run-first turn`);
      expect(runFirst.event.brain?.verdict.say ?? null).toBeNull();
      if (track === 'S' && interviewMode === 'hybrid') {
        expectHeldOver(r, runFirst.event.turn.id, 'noAnswer', `${interviewMode}: the run-first turn`);
        expect(lines(r).filter((l) => /go ahead and run it/i.test(l.text))).toEqual([]);
      } else expect(replyToLine(r, runFirst.event.turn.id).map((l) => l.text).join(' '), interviewMode).toMatch(/go ahead and run it/i);
    }
  });

  it('decision 4: a reply to an explanation starts 3.5 s or more after the last voice; no line starts during a candidate segment', () => {
    for (const key of keys) {
      const r = run(key);
      let explained = 0;
      for (const step of turnSteps(r)) {
        const turn = step.event.turn;
        if (turn.typed || turn.closedBy === 'ask' || DIRECT.has(turn.info.category)) continue;
        if (endingOf(turn.text, { pending: false }) === 'addressed') continue;
        const brief = r.briefs.find((b) => b.at === step.event.at && b.turnText === turn.text)?.brief;
        const pending = brief?.pending?.ask ?? null;
        if (pending !== null && !EXPLAIN_ASKS.has(pending)) continue;
        if (turn.text.split(/\s+/).length < 6 || step.decision.say === null) continue;
        // The reply is the first line that starts after the decision and before the next voice.
        const nextVoice = EVIDENCE_SEGMENTS.find((s) => s.startedAt > step.clockSec)?.startedAt ?? Infinity;
        const reply = r.playback.find((p) => p.from >= step.clockSec - 0.01 && p.from < nextVoice);
        if (!reply) continue;
        explained += 1;
        expect(reply.from - lastVoiceBefore(reply.from), `${key}: "${reply.text}" after "${turn.text}"`).toBeGreaterThanOrEqual(EXPLAIN_QUIET_SEC - 0.01);
      }
      expect(explained, key).toBeGreaterThan(0);
      for (const p of r.playback) {
        const over = EVIDENCE_SEGMENTS.find((s) => p.from > s.startedAt + 0.01 && p.from < s.endedAt - 0.01);
        expect(over, `${key}: "${p.text}" starts at ${p.from} inside "${over?.draft}"`).toBeUndefined();
      }
    }
  });

  it('decision 1: the session and the policy give the same cut-off verdict for every candidate turn', () => {
    for (const key of keys) {
      const r = run(key);
      for (const step of turnSteps(r)) {
        const t = step.event.turn.text;
        const session = endingOf(t, { pending: false });
        if (session === 'addressed') continue;
        const words = t.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
        const fillerEnd = /^(um+|uh+|ah+|er+|hmm+|mm+)$/.test(words.at(-1) ?? '');
        if (fillerEnd) continue;
        expect(session === 'dangling', `${key}: "${t}"`).toBe(dangling(t));
        expect(dangling(t), `${key}: "${t}"`).toBe(cutOff(t));
        // What the policy itself asked during the replay about this turn's text, it got the same answer.
        for (const c of replayCalls.filter((x) => x.caller === 'policy' && x.text === t)) expect(c.result, t).toBe(cutOff(t));
      }
    }
  });
});

describe('decision 1: one cut-off function', () => {
  it('the policy\'s reading is the shared function, and both the session\'s assembler and the policy call it during the replay', () => {
    expect(dangling).toBe(cutOff);
    expect(replayCalls.some((c) => c.caller === 'session'), 'the session assembler').toBe(true);
    expect(replayCalls.some((c) => c.caller === 'policy'), 'the policy').toBe(true);
  });
});

describe('lead request (conversation request 3, review m4): a continued turn', () => {
  it('the brain gets the joined text once, and the transcript keeps each part as it was said', async () => {
    const seen: { text: string; recent: string[] }[] = [];
    const r = await replayEvidence({
      track: 'S', until: 188, zhHold: false,
      // A brain that answers (silently) on turns the fixture does not script, so no miss switches it off.
      brain: ({ input, scripted }) => {
        seen.push({ text: input.turn.heard, recent: input.recent.filter((x) => x.who === 'you').map((x) => x.text) });
        return scripted ? undefined : silentVerdict(input.turn.heard);
      },
    });
    const first = 'so I would fill a table where';
    const rest = 'each entry is the fewest coins for that amount';
    await speak(r.h, { startedAt: 192, endedAt: 192 + first.split(/\s+/).length * 0.4, draft: first });
    // The first part closes 4.5 s after "where" (a cut-off ending); the rest starts within 5 s of that close.
    await speak(r.h, { startedAt: 201, endedAt: 201 + rest.split(/\s+/).length * 0.4, draft: rest });
    await goTo(r.h, 215);
    const joined = must(seen.find((s) => s.text === `${first} ${rest}`), `the joined turn in ${JSON.stringify(seen.slice(-2))}`);
    expect(joined.recent.filter((x) => x.includes(first))).toEqual([]);
    const mine = lines(r).filter((l) => l.who === 'you' && l.t >= 191).map((l) => l.text);
    expect(mine).toEqual([first, rest]);
  });
});
