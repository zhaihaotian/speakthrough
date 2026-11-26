import { describe, expect, it } from 'vitest';
import type { InterviewerAct, Policy, TaskIO } from '@/contracts';
import { setup } from '../testkit/harness';
import type { HarnessOptions } from '../testkit/harness';
import { goTo, speak } from '../testkit/v3';
import { RETRY_NOTE } from './actor';
import { WRAP_UP_LINE, createLeadPolicy } from './policy';
import { DEFAULT_STYLE } from '@/contracts';
import { TEST_PROBLEM } from '../testkit/problem';
import { NEUTRAL_LINE, cleanReply } from './reply';

function act(patch: Partial<InterviewerAct> = {}): InterviewerAct {
  return {
    reply: '', addressed: true, action: 'none', hintLevel: null, followUpId: null, covered: [], approachId: null,
    approachQuality: 'unclear', time: null, space: null, ...patch,
  };
}

/** A lead-mode session whose interviewerAct answers come from `acts`, in order. */
function lead(options: HarnessOptions = {}) {
  let policy: Policy | null = null;
  const h = setup({ interviewMode: 'hybrid', interviewer: 'lead', createPolicy: (init) => (policy = createLeadPolicy(init)), ...options });
  const acts: InterviewerAct[] = [];
  const inputs: TaskIO['interviewerAct']['in'][] = [];
  h.ai.on('interviewerAct', (input) => {
    inputs.push(input);
    const next = acts.shift();
    if (!next) throw new Error('no scripted answer');
    return next;
  });
  const view = () => {
    if (!policy) throw new Error('no policy');
    return policy.view();
  };
  return { h, acts, inputs, view };
}

describe('lead mode: the model interviewer', () => {
  it('runs a whole interview: turns, I\'m done, the result call, a follow-up, the wrap-up and the end', async () => {
    const { h, acts, inputs, view } = lead();
    await h.start();
    expect(h.speaker.texts()[0]).toMatch(/^Hi, thanks for joining/);

    acts.push(act({
      reply: 'Sounds good. Go ahead and code it.', covered: ['approach', 'complexity'], approachId: 'window',
      approachQuality: 'optimal', time: 'O(n)', space: 'O(k)',
    }));
    h.actions.say('I would use a sliding window with a map, O(n) time and O(k) space.');
    await goTo(h, 10);
    expect(h.speaker.texts().at(-1)).toBe('Sounds good. Go ahead and code it.');
    expect(inputs[0]?.turn).toBe('I would use a sliding window with a map, O(n) time and O(k) space.');
    expect(inputs[0]?.notes.followUps[0]?.id).toBe('f1');
    expect(inputs[0]?.facts.join(' ')).toMatch(/Hidden tests: not run yet/);
    // covered fills the checklist the report shows.
    expect(h.view().debug.checklist.approach?.detail).toBe('sliding window · optimal');
    expect(h.view().debug.checklist.complexity?.detail).toBe('O(n) time, O(k) space');
    // No layer-1 rule classifier on the lead turn path.
    expect(h.ai.callsOf('classifyUtterance')).toHaveLength(0);

    // I'm done: the hidden tests run, then the model says the result and asks a follow-up.
    acts.push(act({ reply: 'All tests pass, nice. How would this change for a stream of characters?', addressed: false, action: 'ask_follow_up', followUpId: 'f1' }));
    h.actions.done();
    await goTo(h, 20);
    expect(h.runner.judged).toHaveLength(1);
    expect(inputs[1]?.turn).toBeNull();
    expect(inputs[1]?.note).toMatch(/hidden tests just finished/);
    expect(inputs[1]?.facts.join(' ')).toMatch(/passed 12 of 12/);
    expect(h.speaker.texts().at(-1)).toMatch(/stream of characters/);
    expect(view().followUpsAsked).toEqual([0]);
    expect(h.view().debug.checklist.hiddenTests).toBeDefined();

    acts.push(act({ reply: 'Good. How do you think it went?', action: 'wrap_up' }));
    h.actions.say('I would keep the window state between chunks.');
    await goTo(h, 30);
    expect(view().phase).toBe('wrapUp');
    expect(h.view().wrapUp).toBe(true);

    acts.push(act({ reply: 'Thanks. Do you have any questions for me?' }));
    h.actions.say('I think it went fine.');
    await goTo(h, 40);
    expect(h.view().lines.find((l) => l.text === 'I think it went fine.')?.tag).toBe('self-assessment');

    acts.push(act({ reply: 'Thanks for your time, goodbye!', action: 'end' }));
    h.actions.say('No questions, thank you.');
    await goTo(h, 50);
    expect(h.speaker.texts().at(-1)).toBe('Thanks for your time, goodbye!');
    expect(h.view().status).not.toBe('live');
  });

  it('asks again once when an addressed turn gets no words, then says a short neutral line', async () => {
    const { h, acts, inputs } = lead();
    await h.start();
    acts.push(act({ reply: '' }), act({ reply: '```python\nreturn 1\n```' }));
    h.actions.say('Can you tell me if this is right?');
    await goTo(h, 10);
    expect(inputs).toHaveLength(2);
    expect(inputs[1]?.note).toBe(RETRY_NOTE);
    expect(h.speaker.texts().at(-1)).toBe(NEUTRAL_LINE);
  });

  it('a failed call is retried once, then the neutral line; never silence', async () => {
    const { h, inputs } = lead();
    await h.start();
    h.actions.say('Hello?');
    await goTo(h, 20);
    expect(inputs).toHaveLength(2);
    expect(h.speaker.texts().at(-1)).toBe(NEUTRAL_LINE);
  });

  it('give_hint records the level for the report and the "Hint n of 5" label', async () => {
    const { h, acts, view } = lead();
    await h.start();
    acts.push(act({ reply: 'What do you need to remember about each character?', action: 'give_hint', hintLevel: 2 }));
    h.actions.say("I'm stuck, can you help?");
    await goTo(h, 10);
    const hint = h.view().lines.findLast((l) => l.who === 'interviewer');
    expect(hint?.hintLevel).toBe(2);
    expect(view().hintLevel).toBe(2);
    expect(h.view().hints.used).toBe(1);
  });

  it('stays silent when the model says the candidate is mid-thought', async () => {
    const { h, acts } = lead();
    await h.start();
    const before = h.speaker.texts().length;
    acts.push(act({ reply: '', addressed: false }));
    h.actions.say('so first I loop over the string and');
    await goTo(h, 10);
    expect(h.speaker.texts()).toHaveLength(before);
  });

  it('refineTurn replaces the heard line when it answers, and the line keeps its text when it fails', async () => {
    const { h, acts } = lead();
    await h.start();
    h.ai.on('refineTurn', () => ({ text: 'I will use a hash map for the window' }));
    acts.push(act({ reply: 'Okay.', addressed: false }));
    await speak(h, { startedAt: 3, endedAt: 6, draft: 'I will use a hash mat for the window' });
    await goTo(h, 12);
    const fixed = h.view().lines.find((l) => l.who === 'you');
    expect(fixed?.text).toBe('I will use a hash map for the window');
    expect(fixed?.heardLocal).toBe('I will use a hash mat for the window');

    h.ai.on('refineTurn', () => { throw new Error('no on-device model'); });
    acts.push(act({ reply: 'Go on.', addressed: false }));
    await speak(h, { startedAt: 14, endedAt: 17, draft: 'then I move the left edge' });
    await goTo(h, 24);
    expect(h.view().lines.filter((l) => l.who === 'you').at(-1)?.text).toBe('then I move the left edge');
  });
});

describe('lead mode: mechanical reply checks', () => {
  const reference = 'def f(s):\n    seen = {}\n    return max_len_so_far\n';
  it('strips code and markdown, drops a solution line, caps the length at a sentence end', () => {
    expect(cleanReply('  **Good.** What about `abba`?  ', reference)).toBe('Good. What about abba?');
    expect(cleanReply('Try this:\n```\nx = 1\n```\nDoes it help?', reference)).toBe('Does it help?');
    expect(cleanReply('You could write return max_len_so_far at the end.', reference)).toBe('');
    const long = `${'This is a fairly long sentence with ten words in it. '.repeat(6)}`;
    expect(cleanReply(long, reference).split(' ').length).toBeLessThanOrEqual(45);
    expect(cleanReply(long, reference).endsWith('.')).toBe(true);
  });
});

describe('lead mode: the policy keeps facts and fixed lines only', () => {
  const init = () => createLeadPolicy({
    problem: TEST_PROBLEM, style: DEFAULT_STYLE, config: { totalSec: 2700, stuckAfterSec: 90, warnAtSecLeft: [900, 600], maxHintLevel: 5 },
  });
  it('asks the model after a long silence, drops a stale answer, warns about time and wraps up on End', () => {
    const p = init();
    p.dispatch({ kind: 'start', at: 0 });
    const quiet = p.dispatch({ kind: 'tick', at: 95 });
    expect(quiet.effects).toEqual(['act']);
    expect(quiet.act?.reason).toBe('silence');
    expect(p.dispatch({ kind: 'tick', at: 96 }).effects).toEqual([]);
    const later = p.dispatch({ kind: 'acted', at: 97, askedAt: 95, reason: 'silence', act: act({ reply: 'How is it going?', addressed: false }), latencyMs: 300 });
    expect(later.say).toBe('How is it going?');
    expect(later.unprompted).toBe(true);
    expect(p.dispatch({ kind: 'tick', at: 2100 }).say).toMatch(/We have about 10 minutes left/);
    const end = p.dispatch({ kind: 'endPressed', at: 2101 });
    expect(end.say).toBe(WRAP_UP_LINE);
    expect(p.view().pending).toBe('selfAssess');
  });
});
