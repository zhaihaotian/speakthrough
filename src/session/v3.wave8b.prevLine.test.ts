// Wave 8b, item 1 (wave-8 verify B1): a cloud reply whose words repeat the interviewer's last line
// is refused by the guard, so the turn is decided by layer 1 alone (wave 8, decision 1). The
// verifier's "reply = previous line" cell (say = brief.lastLine) with the kinds question, answer
// and approach, on its h script typed and spoken, its c script and its f3-pend-cont script, gives
// exactly the lines of the same run with no brain at all. Each case fails on d8f4a29.

import { describe, expect, it } from 'vitest';
import type { BrainVerdict, TaskIO, UtteranceCategory } from '@/contracts';
import { CODE_V1 } from './fixtures/evidenceCoinChange';
import { build } from './testkit/ownerKit';
import { NO_ANSWER_LINE } from './turnFlow';
import type { Opts } from './testkit/ownerKit';
import { goTo } from './testkit/v3';

type In = TaskIO['interviewerTurn']['in'];
type Brain = (i: In) => BrainVerdict | null;
type Kit = ReturnType<typeof build>;

const verdict = (i: In, p: Partial<BrainVerdict>): BrainVerdict => ({
  heard: i.turn.heard || i.turn.draft, kind: 'answer', also: [], answersPending: false, approach: null, time: null, space: null,
  edgeIds: [], answerValue: null, lineRefs: [], act: 'silent', say: null, intent: null, guardNote: null, ...p,
});

/** The previous line, said back with a kind (and, for `approach`, an approach the verdict claims). */
const previousLine = (kind: UtteranceCategory): Brain => (i) => verdict(i, {
  act: 'reply', say: i.brief.lastLine, intent: 'ack', kind,
  approach: kind === 'approach' ? { id: 'dp-table', quality: 'optimal' } : null,
});

/** What the candidate hears, with times: the interviewer's lines and every playing of a line. */
function heard(k: Kit): string[] {
  return [
    ...k.h.view().lines.filter((l) => l.who === 'interviewer').map((l) => `line ${(k.appearedAt.get(l.id) ?? l.t).toFixed(1)} ${l.text}`),
    ...k.plays.map((p) => `play ${p.from.toFixed(1)}-${p.to?.toFixed(1) ?? 'open'} ${p.text}`),
  ];
}

const H_QS = ['what are the limits on the input', 'can the amount be zero', 'can the coins be negative', 'can there be duplicate coins',
  'can the coin list be empty', 'what should I return if it is impossible', 'can I use the same coin more than once', 'is the coin list sorted',
  'can I reuse a coin', 'can coins repeat', 'is there a limit on how many of each coin', 'can I use the same coin twice'];

/** The verifier's h script: plain questions and reuse wordings, typed or spoken. */
async function scriptH(o: Opts, typed: boolean): Promise<string[]> {
  const k = build(o); const { h } = k;
  await h.start();
  let t = await k.waitQuiet(1.5, 60);
  for (const q of H_QS) {
    if (typed) { await goTo(h, t); h.actions.say(`${q.charAt(0).toUpperCase()}${q.slice(1)}?`); await h.settle(); } else await k.say(t, q);
    t = await k.waitQuiet(1.5, k.sec() + 30);
  }
  await goTo(h, k.sec() + 10);
  return heard(k);
}

/** The verifier's c script: two typed questions while a background voice keeps the microphone busy. */
async function scriptC(o: Opts): Promise<string[]> {
  const k = build(o); const { h } = k;
  await h.start();
  const t0 = await k.waitQuiet(1.5, 60);
  k.voiced.push({ from: t0, to: t0 + 40, text: '(background voice)', worded: false });
  h.speech.voiceOn();
  await goTo(h, t0 + 8);
  h.actions.say('Can the amount be zero?'); await h.settle();
  await goTo(h, t0 + 25);
  h.actions.say('Are the coin values always positive?'); await h.settle();
  await goTo(h, t0 + 40);
  h.speech.voiceOff();
  await goTo(h, t0 + 60);
  return heard(k);
}

/** The verifier's f3-pend-cont script: the failing-input question, holds, then a cut-off diagnosis and its rest. */
async function scriptPendCont(o: Opts): Promise<string[]> {
  const k = build(o); const { h } = k;
  await h.start();
  let t = await k.waitQuiet(1.5, 60);
  h.actions.setCode(CODE_V1); await goTo(h, t + 5);
  t = await k.waitQuiet(1.5, k.sec() + 30);
  await k.say(t, "I think I'm done");
  t = await k.waitQuiet(1.5, k.sec() + 30);
  await k.say(t, 'I would use dynamic programming with a table of size amount plus one');
  t = await k.waitQuiet(2, k.sec() + 30);
  let end = await k.say(t, 'hmm let me think about it');
  await goTo(h, end + 12);
  end = await k.say(k.sec(), 'give me a second');
  await goTo(h, end + 10);
  end = await k.say(k.sec(), 'so the table holds the');
  end = await k.say(end + 3, 'fewest coins for each amount and it is one too short so the last index is out of range');
  await goTo(h, end + 25);
  return heard(k);
}

const SCRIPTS: [string, (o: Opts) => Promise<string[]>][] = [
  ['h typed', (o) => scriptH(o, true)],
  ['h spoken', (o) => scriptH(o, false)],
  ['c', scriptC],
  ['f3-pend-cont', scriptPendCont],
];

const NO_BRAIN: Opts = { track: 'S', brain: () => null };

describe('B1: a reply that repeats the previous line is refused; the turn is layer 1\'s alone', () => {
  for (const [name, script] of SCRIPTS) {
    for (const kind of ['question', 'answer', 'approach'] as const) {
      it(`${name}, previous line labelled ${kind}: the lines of the same run with no brain`, async () => {
        const none = await script(NO_BRAIN);
        const got = await script({ track: 'S', brain: previousLine(kind) });
        expect(got).toEqual(none);
      }, 60_000);
    }
  }

  // Wave 8b review B-1: a lead word in front of the last line ("Got it. …", "Yes. …", "Great. …") is
  // still the last line said again; the comparison sets any such acknowledgement aside.
  for (const lead of ['Got it. ', 'Yes. ', 'Great. ']) {
    for (const [name, script] of SCRIPTS.filter(([n]) => n !== 'h spoken')) {
      it(`${name}, "${lead}" + previous line labelled approach: the lines of the same run with no brain`, async () => {
        const none = await script(NO_BRAIN);
        const got = await script({ track: 'S', brain: (i) => verdict(i, {
          act: 'reply', say: `${lead}${i.brief.lastLine ?? ''}`, intent: 'ack', kind: 'approach', approach: { id: 'dp-table', quality: 'optimal' },
        }) });
        expect(got).toEqual(none);
      }, 60_000);
    }
  }

  // Wave 10: the turn is asked again (the model is told its refused words) and refused again. Since
  // the retest 2 replay (lead, 2026-11-26) an owed turn then hears layer 1's own line, in bank words,
  // instead of the "no answer yet" system line: never the repeated line, never silence.
  it('guard: the cell really reaches the brain and its words are the line the candidate heard last', async () => {
    const seen: (string | null)[] = [];
    const retries: (string | null | undefined)[] = [];
    const k = build({ track: 'S', brain: (i) => {
      seen.push(i.brief.lastLine); retries.push(i.retry?.say);
      return previousLine('question')(i);
    } });
    await k.h.start();
    const t = await k.waitQuiet(1.5, 60);
    await goTo(k.h, t); k.h.actions.say('Can the amount be zero?'); await k.h.settle();
    await goTo(k.h, k.sec() + 10);
    expect(seen).toHaveLength(2);
    expect(seen[0]).toMatch(/^Hi, thanks for joining/);
    expect(retries[0]).toBeUndefined();
    expect(retries[1]).toBe(seen[0]);
    const lines = k.h.view().lines.filter((l) => l.who === 'interviewer');
    expect(lines).toHaveLength(2);
    expect(lines[0]?.text).toMatch(/^Hi, thanks for joining/);
    expect(lines[1]?.text).not.toBe(lines[0]?.text);
    expect(lines[1]?.words).toBe('bank');
    expect(k.h.systemLines()).not.toContain(NO_ANSWER_LINE);
  }, 60_000);
});
