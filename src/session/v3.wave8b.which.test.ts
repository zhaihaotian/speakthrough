// Wave 8b, item 2 (wave-8 verify M1): decision 4's "attempt in progress" applies only to a turn said
// after the approach question (or its re-ask). The answer to "Which part are you unsure about?",
// a line that ends in a question and is owed its reply (decision 2), is never held as an attempt:
// it gets a real line within the normal reply time, not "Go on." 8 s later, while the gate's
// approach question is still open. The verifier's which-long script; fails on d8f4a29.

import { describe, expect, it } from 'vitest';
import { AiMissError } from '@/contracts';
import type { BrainVerdict, TaskIO } from '@/contracts';
import { CODE_V1 } from './fixtures/evidenceCoinChange';
import { GO_ON, GO_ON_SHORT } from './policy/talkLines';
import { build } from './testkit/ownerKit';
import type { Opts } from './testkit/ownerKit';
import { goTo } from './testkit/v3';
import { GIVE_UP_LINE, NO_ANSWER_LINE } from './turnFlow';

type In = TaskIO['interviewerTurn']['in'];

const silentVerdict = (i: In): BrainVerdict => ({
  heard: i.turn.heard || i.turn.draft, kind: 'answer', also: [], answersPending: false, approach: null, time: null, space: null,
  edgeIds: [], answerValue: null, lineRefs: [], act: 'silent', say: null, intent: null, guardNote: null,
});

const ANSWER = 'I am not sure if the min with dp of i minus the value is right';
const isAnswer = (i: In): boolean => (i.turn.heard || i.turn.draft) === ANSWER;

// Wave 10: in hybrid mode layer 1 no longer words a reaction, so the earlier turns get a model that
// agrees with layer 1 (ownerKit `echo`): it asks "Which part are you unsure about?". On the answer:
// a model that agrees with layer 1 gives the real line at once. A miss is asked again and ends with
// the "could not answer in time" line; a silent verdict is asked again and, since an answer to the
// interviewer's own open question stays owed (policy third pass), ends with the "no answer to that
// yet" line. Neither is ever held as an attempt (no "Go on.").
const MODES: [string, Opts][] = [
  ['no model (layer 1 words the replies)', { track: 'R' }],
  ['hybrid, a model that agrees with layer 1', { track: 'S', echo: true }],
];
const HELD_OVER: [string, Opts, string][] = [
  ['hybrid, no brain', { track: 'S', echo: true, brain: (i) => (
    isAnswer(i) ? new AiMissError('interviewerTurn', 'cloud', 'timeout', 'deadline') : null) }, GIVE_UP_LINE],
  ['hybrid, a silent brain', { track: 'S', echo: true, brain: (i) => (isAnswer(i) ? silentVerdict(i) : null) }, NO_ANSWER_LINE],
];

/** The normal reply time after an answer: the 2.5 s close plus a little (base: +3.5 s). */
const REPLY_WITHIN_SEC = 5;
const GO_ONS: readonly string[] = [...GO_ON, ...GO_ON_SHORT];

/** Code typed (the gate asks for the approach), "can you check line 10", then `answer` to its question. */
async function which(o: Opts, answer: string) {
  const k = build(o); const { h } = k;
  await h.start();
  let t = await k.waitQuiet(1.5, 60);
  h.actions.setCode(CODE_V1); await goTo(h, t + 3);
  t = await k.waitQuiet(1.5, k.sec() + 30);
  const gate = h.view().lines.filter((l) => l.who === 'interviewer').at(-1)?.text ?? '';
  await k.say(t, 'can you check line 10 for me');
  t = await k.waitQuiet(1.5, k.sec() + 30);
  const asked = h.view().lines.filter((l) => l.who === 'interviewer').at(-1)?.text ?? '';
  const end = await k.say(t, answer);
  await goTo(h, k.sec() + 25);
  const after = k.plays.filter((p) => p.from >= end - 0.01);
  const system = h.view().lines.filter((l) => l.who === 'system').map((l) => ({ text: l.text, at: k.appearedAt.get(l.id) ?? l.t }));
  const answerCalls = k.calls.filter((c) => c.task === 'interviewerTurn' && c.at >= end).length;
  return { gate, asked, end, after, system, answerCalls, pending: k.policy().view().pending };
}

describe('M1: the answer to "Which part are you unsure about?" is not an attempt at the approach', () => {
  for (const [label, o] of MODES) {
    it(`${label}: "I am not sure if the min with dp of i minus the value is right" gets a real line at once`, async () => {
      const r = await which(o, ANSWER);
      expect(r.gate).toMatch(/approach/i);
      expect(r.asked).toMatch(/Which part are you unsure about\?$/);
      const first = r.after[0];
      expect(first, 'a line after the answer').toBeDefined();
      expect(first!.from - r.end).toBeLessThanOrEqual(REPLY_WITHIN_SEC);
      expect(GO_ONS).not.toContain(first!.text);
    }, 60_000);
  }
});

describe('M1, wave 10 and the retest 2 replay: in hybrid mode an answer with no usable words gets layer 1\'s line on the final attempt', () => {
  // Lead (2026-11-26, the owner's rule "silence is the worse failure"): after two attempts without
  // usable model words, an owed turn hears layer 1's own line instead of the "no answer" system
  // line. Still never a "Go on.", and still within the reply time.
  for (const [label, o, line] of HELD_OVER) {
    it(`${label}: the answer gets layer 1's question after two attempts, no "Go on." and no system line`, async () => {
      const r = await which(o, ANSWER);
      expect(r.gate).toMatch(/approach/i);
      expect(r.asked).toMatch(/Which part are you unsure about\?$/);
      expect(r.answerCalls).toBe(2);
      expect(r.after.map((p) => p.text)).toHaveLength(1);
      const first = r.after[0]!;
      expect(GO_ONS).not.toContain(first.text);
      expect(first.text).toMatch(/\?$/);
      expect(first.from - r.end).toBeLessThanOrEqual(REPLY_WITHIN_SEC);
      expect(r.system.filter((l) => l.at > r.end).map((l) => l.text)).not.toContain(line);
    }, 60_000);
  }
});
