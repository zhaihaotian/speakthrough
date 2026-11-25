// v0.3 session, wave 9 (decision 2): the cloud is asked when its words can be used, and only then
// can it be switched off. A turn the brief keeps silent (mustReply false, maySpeak false) is still
// sent, because the policy recomputes the brief with the verdict's kind (the path test at the end),
// but its miss does not count; while the cloud is off, a turn that owes a reply or is addressed still
// tries it; a call the app cancels is never a miss.

import { describe, expect, it } from 'vitest';
import { AiAbortedError, AiMissError, DEFAULT_ROUTING } from '@/contracts';
import type { BrainVerdict, PolicyEvent, TurnBrief } from '@/contracts';
import { CODE_V1, scriptedBrainTurn } from './fixtures/evidenceCoinChange';
import { replying } from './policy/wave7-kit';
import { converse } from './policy/wave8-kit';
import { answered } from './testkit/fakes';
import { goTo, setupV3, speak } from './testkit/v3';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
const turnsOf = (events: PolicyEvent[]): TurnEvent[] => events.filter((e): e is TurnEvent => e.kind === 'turn');

const NARRATION = 'so the table starts at zero';
const NARRATION_2 = 'and then a loop over the coins';
const QUESTION = 'can the amount be zero';
/** Other questions (a repeat of the last turn's words within 10 s is a late final, not a turn). */
const QUESTION_2 = 'are the coins sorted';
const QUESTION_3 = 'is a coin ever negative';
const ASKS = /^(?:can|are|is) /;
const OPTIONAL = 'I think a table works here';

/** What the brief says for each kind of turn in these tests (the scripted policy's brief). */
const SILENT: Partial<TurnBrief> = { callBrain: true, mustReply: false, maySpeak: false, addressed: false };
const MUST: Partial<TurnBrief> = { callBrain: true, mustReply: true, maySpeak: true, addressed: true };
const MAY: Partial<TurnBrief> = { callBrain: true, mustReply: false, maySpeak: true, addressed: false };

function verdict(heard: string): BrainVerdict {
  const scripted = scriptedBrainTurn(2);
  if (!scripted) throw new Error('the fixture has no scripted brain turn for segment 2');
  return { ...scripted.verdict, heard, say: 'There are at most twelve coin values.' };
}

function session() {
  const h = setupV3('R', { onDevice: 'unavailable' });
  h.policy.briefPatch = (request) => {
    const text = request.turn.text;
    if (ASKS.test(text)) return MUST;
    if (text.startsWith(OPTIONAL)) return MAY;
    return SILENT;
  };
  /** Resolves after `ms` on the session's own clock (a call that takes its whole deadline). */
  const after = (ms: number): Promise<void> => new Promise((resolve) => {
    const id = h.clock.setInterval(() => {
      h.clock.clearInterval(id);
      resolve();
    }, ms);
  });
  return { h, after };
}

async function oneTurn(h: ReturnType<typeof session>['h'], at: number, words: string): Promise<TurnEvent | undefined> {
  await speak(h, { startedAt: at, endedAt: at + 1, draft: words });
  await goTo(h, at + 8);
  return turnsOf(h.policy.events).at(-1);
}

const DEADLINE = DEFAULT_ROUTING.brain.cloudDeadlineMs;

describe('wave 9, decision 2: misses on a turn whose words cannot be said do not count', () => {
  it('two 2.8 s cloud timeouts on narration turns (mustReply false, maySpeak false) do not switch the cloud off', async () => {
    const { h, after } = session();
    h.ai.on('interviewerTurn', async (input) => {
      if (ASKS.test(input.turn.heard)) return answered(verdict(input.turn.heard), { source: 'cloud' });
      await after(DEADLINE);
      throw new AiMissError('interviewerTurn', 'cloud', 'timeout', 'deadline');
    });
    await h.start();
    await oneTurn(h, 10, NARRATION);
    await oneTurn(h, 20, NARRATION_2);
    // The verdict on such a turn can still be used (see the path test below), so it is still asked.
    expect(h.ai.callsOf('interviewerTurn')).toHaveLength(2);
    expect(h.view().interviewer).toMatchObject({ engine: 'cloud', lastSwitch: null });
    // The next question is answered by the cloud, not by the rules.
    const t3 = await oneTurn(h, 30, QUESTION);
    expect(t3?.brain?.engine).toBe('cloud');
    expect(h.ai.callsOf('interviewerTurn').map((c) => c.opts?.engines)).toEqual([['cloud'], ['cloud'], ['cloud']]);
  });

  it('narration misses do not add to a must-reply miss either: one must-reply miss between them switches nothing', async () => {
    const { h } = session();
    h.ai.on('interviewerTurn', () => { throw new AiMissError('interviewerTurn', 'cloud', 'timeout', 'deadline'); });
    await h.start();
    await oneTurn(h, 10, NARRATION);
    await oneTurn(h, 20, QUESTION);
    await oneTurn(h, 30, NARRATION_2);
    expect(h.view().interviewer).toMatchObject({ engine: 'cloud', lastSwitch: null });
    // A second must-reply miss is the second miss in a row that counts.
    await oneTurn(h, 40, QUESTION_2);
    expect(h.view().interviewer).toMatchObject({ engine: 'rules', lastSwitch: { from: 'cloud', to: 'rules', reason: 'misses' } });
  });

  it('a 429 still switches at once on a narration turn (it says the cloud is not there)', async () => {
    const { h } = session();
    h.ai.on('interviewerTurn', () => { throw new AiMissError('interviewerTurn', 'cloud', 'quota', 'HTTP 429'); });
    await h.start();
    await oneTurn(h, 10, NARRATION);
    expect(h.view().interviewer).toMatchObject({ engine: 'rules', lastSwitch: { reason: 'quota' } });
  });
});

describe('wave 9, decision 2: while the cloud is off, a turn that owes a reply still tries it', () => {
  async function switchedOff() {
    const s = session();
    let cloudUp = false;
    s.h.ai.on('interviewerTurn', (input) => {
      if (!cloudUp) throw new AiMissError('interviewerTurn', 'cloud', 'timeout', 'deadline');
      return answered(verdict(input.turn.heard), { source: 'cloud' });
    });
    await s.h.start();
    await oneTurn(s.h, 10, QUESTION);
    await oneTurn(s.h, 20, QUESTION_2);
    expect(s.h.view().interviewer).toMatchObject({ engine: 'rules', lastSwitch: { reason: 'misses' } });
    return { ...s, up: () => { cloudUp = true; } };
  }

  it('a must-reply turn 10 s after the switch calls the cloud with the normal deadline; its answer brings the cloud back', async () => {
    const { h, up } = await switchedOff();
    up();
    const t3 = await oneTurn(h, 30, QUESTION_3);
    const calls = h.ai.callsOf('interviewerTurn');
    expect(calls).toHaveLength(3);
    expect(calls.at(-1)?.opts).toMatchObject({ engines: ['cloud'], deadlineMs: DEADLINE });
    expect(t3?.brain?.engine).toBe('cloud');
    expect(h.view().interviewer).toMatchObject({ engine: 'cloud', lastSwitch: { from: 'rules', to: 'cloud', reason: 'back' } });
  });

  // Changed in wave 10 (decision 3): with no device, layer 1 may not word the reply, so an optional
  // turn (maySpeak only) tries the cloud too. Only a narration turn waits for the retry time.
  it('an addressed turn and an optional turn (maySpeak only) try the cloud too; a narration turn waits for the retry time', async () => {
    const { h } = await switchedOff();
    h.policy.briefPatch = (request) => (request.turn.text.startsWith('so is') ? { ...MAY, addressed: true } : request.turn.text.startsWith(OPTIONAL) ? MAY : SILENT);
    await oneTurn(h, 30, NARRATION);
    expect(h.ai.callsOf('interviewerTurn')).toHaveLength(2);
    await oneTurn(h, 40, OPTIONAL);
    expect(h.ai.callsOf('interviewerTurn')).toHaveLength(3);
    await oneTurn(h, 50, 'so is that allowed');
    expect(h.ai.callsOf('interviewerTurn')).toHaveLength(4);
    expect(h.ai.callsOf('interviewerTurn').slice(2).map((c) => c.opts)).toMatchObject([
      { engines: ['cloud'], deadlineMs: DEADLINE }, { engines: ['cloud'], deadlineMs: DEADLINE },
    ]);
  });
});

describe('wave 9, decision 2: a call the app cancels is never a miss', () => {
  it('two must-reply calls cancelled (AiAbortedError) leave the cloud on', async () => {
    const { h } = session();
    h.ai.on('interviewerTurn', () => { throw new AiAbortedError('interviewerTurn'); });
    await h.start();
    await oneTurn(h, 10, QUESTION);
    await oneTurn(h, 20, QUESTION_2);
    expect(h.ai.callsOf('interviewerTurn')).toHaveLength(2);
    expect(h.view().interviewer).toMatchObject({ engine: 'cloud', lastSwitch: null });
  });
});

describe('wave 9, decision 2: why a silent turn is still sent (the path, with the real policy)', () => {
  it('a narration turn whose layer-1 brief is mustReply false, maySpeak false is answered with the verdict\'s words when the verdict reads it as a question', () => {
    const words = 'The table has one entry per amount.';
    const run = (withBrain: boolean) => {
      const briefs: TurnBrief[] = [];
      const c = converse((brief) => {
        briefs.push(brief);
        return withBrain && brief.phase === 'coding' ? replying(words, { kind: 'question', intent: 'answer' }) : null;
      });
      c.say({ text: 'I would use dynamic programming with a table of the fewest coins for each amount from zero up', cat: 'approach', info: { approach: { id: 'dp-bottom-up', quality: 'optimal' } } });
      c.say({ text: "okay I'll start coding now", cat: 'startCoding' });
      c.setCode(CODE_V1);
      const r = c.say({ text: 'so the table starts at zero and then I loop over the coins', cat: 'thinking' });
      return { r, brief: briefs.at(-1) };
    };
    const alone = run(false);
    const withVerdict = run(true);
    expect(withVerdict.brief).toMatchObject({ phase: 'coding', mustReply: false, maySpeak: false, addressed: false, callBrain: true });
    expect(alone.r.d.say).toBeNull();
    // supervise.ts recomputes the brief with the verdict's kind: the turn becomes addressed, the guard passes.
    expect(withVerdict.r.d).toMatchObject({ say: words, words: 'brain' });
  });
});
