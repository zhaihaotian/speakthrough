// Which note a failure leaves (second outside review, #2): "press Ask" only where Ask can help,
// in the reply to a candidate turn; a session moment that failed says only that the interviewer
// could not answer, and a silence check-in owes nothing to a candidate who said nothing.

import { describe, expect, it } from 'vitest';
import { DEFAULT_STYLE } from '@/contracts';
import type { InterviewerAct, Policy, TaskIO } from '@/contracts';
import { setup } from '../testkit/harness';
import { TEST_PROBLEM } from '../testkit/problem';
import { goTo } from '../testkit/v3';
import { createLeadPolicy } from './policy';
import { NO_ACT_NOTE, NO_REPLY_NOTE } from './reply';

function act(patch: Partial<InterviewerAct> = {}): InterviewerAct {
  return {
    reply: '', addressed: true, action: 'none', hintLevel: null, followUpId: null, covered: [], approachId: null,
    approachQuality: 'unclear', time: null, space: null, ...patch,
  };
}

const init = () => createLeadPolicy({
  problem: TEST_PROBLEM, style: DEFAULT_STYLE, config: { totalSec: 2700, stuckAfterSec: 90, warnAtSecLeft: [900, 600], maxHintLevel: 5 },
});
const turn = { id: 'l1', text: 'No questions.', draft: 'No questions.', typed: true, lang: 'en' as const, closedBy: 'silence' as const, startedAt: 5 };

describe('lead policy: the note a failure leaves', () => {
  it('hidden tests finished and the call failed: the plain note, without "press Ask"', () => {
    const p = init();
    p.dispatch({ kind: 'start', at: 0 });
    expect(p.dispatch({ kind: 'acted', at: 30, askedAt: 29, reason: 'judged', act: null, latencyMs: null }))
      .toMatchObject({ say: null, note: NO_ACT_NOTE });
  });

  it('hidden tests finished and the model gave no words: the plain note', () => {
    const p = init();
    p.dispatch({ kind: 'start', at: 0 });
    const d = p.dispatch({ kind: 'acted', at: 30, askedAt: 29, reason: 'judged', act: act({ reply: '', addressed: false }), latencyMs: 300 });
    expect(d).toMatchObject({ say: null, note: NO_ACT_NOTE });
  });

  it('hidden tests finished and the model ended without words: the plain note, and nothing ends', () => {
    const p = init();
    p.dispatch({ kind: 'start', at: 0 });
    const d = p.dispatch({ kind: 'acted', at: 30, askedAt: 29, reason: 'judged', act: act({ reply: '', action: 'end' }), latencyMs: 300 });
    expect(d).toMatchObject({ say: null, note: NO_ACT_NOTE });
    expect(d.effects).not.toContain('finish');
    expect(p.view().ended).toBe(false);
  });

  it('a silence check-in the model ended without words: no note, and nothing ends', () => {
    const p = init();
    p.dispatch({ kind: 'start', at: 0 });
    const d = p.dispatch({ kind: 'acted', at: 100, askedAt: 95, reason: 'silence', act: act({ reply: '', addressed: false, action: 'end' }), latencyMs: 300 });
    expect(d).toMatchObject({ say: null, note: null });
    expect(d.effects).not.toContain('finish');
    expect(p.view().ended).toBe(false);
  });

  it('the reply to a candidate turn keeps "press Ask": a failed call, and an end without words', () => {
    const p = init();
    p.dispatch({ kind: 'start', at: 0 });
    expect(p.dispatch({ kind: 'turn', at: 6, heardAt: 6, turn, act: null, latencyMs: null })).toMatchObject({ note: NO_REPLY_NOTE });
    const d = p.dispatch({ kind: 'turn', at: 8, heardAt: 8, turn, act: act({ reply: '', addressed: false, action: 'end' }), latencyMs: 300 });
    expect(d).toMatchObject({ say: null, note: NO_REPLY_NOTE });
    expect(p.view().ended).toBe(false);
  });
});

describe('lead session: the note after the hidden tests', () => {
  it('the call after the hidden tests fails: the transcript says the interviewer could not answer, not "press Ask"', async () => {
    let policy: Policy | null = null;
    const h = setup({ createPolicy: (i) => (policy = createLeadPolicy(i)) });
    const acts: InterviewerAct[] = [act({ reply: 'Sure, let me run them.', action: 'run_hidden_tests' })];
    const inputs: TaskIO['interviewerAct']['in'][] = [];
    h.ai.on('interviewerAct', (input) => {
      inputs.push(input);
      const next = acts.shift();
      if (!next) throw new Error('no scripted answer');
      return next;
    });
    await h.start();
    h.actions.say("I think I'm done.");
    await goTo(h, 20);
    expect(policy).not.toBeNull();
    expect(inputs).toHaveLength(3);
    expect(h.systemLines().filter((t) => t === NO_ACT_NOTE)).toHaveLength(1);
    expect(h.systemLines()).not.toContain(NO_REPLY_NOTE);
    expect(h.view().askable).toBe(false);
  });
});
