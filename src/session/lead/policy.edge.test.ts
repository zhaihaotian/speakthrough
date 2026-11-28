// Edge cases of executing the model's decision: a follow-up named by its bare number, and an end
// that came without words (asked again once, then the failure is shown and the interview goes on;
// after a silence check-in nothing was owed, so nothing shows).

import { describe, expect, it } from 'vitest';
import { DEFAULT_STYLE } from '@/contracts';
import type { InterviewerAct, Policy, TaskIO } from '@/contracts';
import { setup } from '../testkit/harness';
import { TEST_PROBLEM } from '../testkit/problem';
import { goTo } from '../testkit/v3';
import { RETRY_NOTE } from './actor';
import { WRAP_UP_LINE, createLeadPolicy } from './policy';
import { NO_REPLY_NOTE } from './reply';

function act(patch: Partial<InterviewerAct> = {}): InterviewerAct {
  return {
    reply: '', addressed: true, action: 'none', hintLevel: null, followUpId: null, covered: [], approachId: null,
    approachQuality: 'unclear', time: null, space: null, ...patch,
  };
}

const init = () => createLeadPolicy({
  problem: TEST_PROBLEM, style: DEFAULT_STYLE, config: { totalSec: 2700, stuckAfterSec: 90, warnAtSecLeft: [900, 600], maxHintLevel: 5 },
});
const turn = (id: string, text: string) => ({ id, text, draft: text, typed: true, lang: 'en' as const, closedBy: 'silence' as const, startedAt: 5 });

describe('lead policy: follow-up ids', () => {
  it.each(['f2', 'F2', '2'])('"%s" names the second follow-up: it is recorded and the phase moves on', (id) => {
    const p = init();
    p.dispatch({ kind: 'start', at: 0 });
    const d = p.dispatch({
      kind: 'turn', at: 6, heardAt: 6, turn: turn('l1', 'Done.'), latencyMs: 300,
      act: act({ reply: 'What if the string came in as a stream?', action: 'ask_follow_up', followUpId: id }),
    });
    expect(d.say).toBe('What if the string came in as a stream?');
    expect(p.view().followUpsAsked).toEqual([1]);
    expect(p.view().phase).toBe('followUp');
    expect(p.view().checklist.followUp).toBeDefined();
  });

  it('an id the notes do not have records nothing', () => {
    const p = init();
    p.dispatch({ kind: 'start', at: 0 });
    p.dispatch({
      kind: 'turn', at: 6, heardAt: 6, turn: turn('l1', 'Done.'), latencyMs: 300,
      act: act({ reply: 'Anything else?', action: 'ask_follow_up', followUpId: '9' }),
    });
    expect(p.view().followUpsAsked).toEqual([]);
  });
});

describe('lead policy: an end without words', () => {
  it('does not end the interview: the failure note shows, and End still wraps up', () => {
    const p = init();
    p.dispatch({ kind: 'start', at: 0 });
    const d = p.dispatch({ kind: 'turn', at: 6, heardAt: 6, turn: turn('l1', 'No questions.'), latencyMs: 300, act: act({ reply: '', action: 'end' }) });
    expect(d.say).toBeNull();
    expect(d.effects).not.toContain('finish');
    expect(d.note).toBe(NO_REPLY_NOTE);
    expect(p.view().ended).toBe(false);
    expect(p.view().phase).not.toBe('ended');
    expect(p.dispatch({ kind: 'endPressed', at: 8 }).say).toBe(WRAP_UP_LINE);
  });

  it('a reply the checks empty (only code) is no goodbye either, also after a silence (which owed no note)', () => {
    const p = init();
    p.dispatch({ kind: 'start', at: 0 });
    const d = p.dispatch({ kind: 'acted', at: 100, askedAt: 95, reason: 'silence', latencyMs: 300, act: act({ reply: '```\nreturn 1\n```', addressed: false, action: 'end' }) });
    expect(d.effects).not.toContain('finish');
    expect(d.say).toBeNull();
    expect(d.note).toBeNull();
    expect(p.view().ended).toBe(false);
  });

  it('with a goodbye it ends', () => {
    const p = init();
    p.dispatch({ kind: 'start', at: 0 });
    const d = p.dispatch({ kind: 'turn', at: 6, heardAt: 6, turn: turn('l1', 'No questions.'), latencyMs: 300, act: act({ reply: 'Thanks, goodbye!', action: 'end' }) });
    expect(d.say).toBe('Thanks, goodbye!');
    expect(d.effects).toContain('finish');
    expect(p.view().ended).toBe(true);
  });
});

describe('lead actor: an end without words is asked again', () => {
  function lead() {
    let policy: Policy | null = null;
    const h = setup({ createPolicy: (i) => (policy = createLeadPolicy(i)) });
    const acts: InterviewerAct[] = [];
    const inputs: TaskIO['interviewerAct']['in'][] = [];
    h.ai.on('interviewerAct', (input) => {
      inputs.push(input);
      const next = acts.shift();
      if (!next) throw new Error('no scripted answer');
      return next;
    });
    return { h, acts, inputs, view: () => policy?.view() };
  }
  const notes = (h: ReturnType<typeof lead>['h']) => h.view().lines.filter((l) => l.who === 'system' && l.text === NO_REPLY_NOTE);

  it('once, with the retry note, even when the candidate did not address the interviewer; the goodbye then ends it', async () => {
    const { h, acts, inputs } = lead();
    await h.start();
    acts.push(act({ reply: '', addressed: false, action: 'end' }), act({ reply: 'Thanks for your time, goodbye!', addressed: false, action: 'end' }));
    h.actions.say('That is all from me.');
    await goTo(h, 10);
    expect(inputs).toHaveLength(2);
    expect(inputs[1]?.note).toBe(RETRY_NOTE);
    expect(h.speaker.texts().at(-1)).toBe('Thanks for your time, goodbye!');
    expect(h.view().status).not.toBe('live');
  });

  it('still no words: the transcript shows the failure, nothing is spoken, and the interview goes on', async () => {
    const { h, acts, inputs } = lead();
    await h.start();
    const before = h.speaker.texts().length;
    acts.push(act({ reply: '', addressed: false, action: 'end' }), act({ reply: '', addressed: false, action: 'end' }));
    h.actions.say('That is all from me.');
    await goTo(h, 10);
    expect(inputs).toHaveLength(2);
    expect(h.speaker.texts()).toHaveLength(before);
    expect(notes(h)).toHaveLength(1);
    expect(h.view().status).toBe('live');
  });
});
