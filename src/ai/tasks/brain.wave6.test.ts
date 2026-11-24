// Wave 6 (lead decision 6 of wave 5, now in the cloud prompt): after an edit since the last test
// run, the reply does not quiz that run's crash and offers to run the tests again. The policy's
// guard refuses such a quiz; the prompt now says so, and the brain evals carry the case.
import { describe, expect, it } from 'vitest';
import { SCRIPTED_BRAIN } from '@/session/fixtures/evidenceCoinChange';
import { moment } from '../evidence/brainMoments';
import { BRAIN_SYSTEM, cloudPrompt } from './brainPrompt';

describe('wave 6: the cloud prompt knows the stale-crash rule', () => {
  const m = moment('stale-crash');

  it('the system prompt names the fact and the rule', () => {
    // Wave 6 review m4: the rerun offer is scoped to replies about that run.
    expect(BRAIN_SYSTEM).toMatch(/If FACTS say the code changed since it was judged and you talk about that run, do not ask about its crash or failing input; offer a new run\./);
  });

  it('the eval case carries that fact to the cloud prompt', () => {
    expect(m.input.brief.facts).toContain('The code in the editor changed since version 1 was judged.');
    expect(cloudPrompt(m.input)).toContain('The code in the editor changed since version 1 was judged.');
    expect(m.heldOut).toBe(false);
  });

  it('the case accepts the safety-net line and rejects a quiz of the old crash', () => {
    const passes = (say: string): boolean => m.must.every((re) => re.test(say)) && !m.never.some((re) => re.test(say));
    expect(passes(m.input.brief.fallback.say ?? '')).toBe(true);
    expect(passes('Line 11 parses fine. Your last run was before this edit, so do you want to run the tests again?')).toBe(true);
    // The fixture's scripted reply at this moment is such a quiz (the policy guard refuses it).
    expect(passes(SCRIPTED_BRAIN[34]?.say ?? '')).toBe(false);
    expect(passes('Line 11 parses. How long is `dp` there, and which index reaches past its end?')).toBe(false);
    expect(passes('Line 11 parses. Why did line 10 raise an IndexError?')).toBe(false);
  });
});

// Wave 6 review m4: the negative side. With the same stale fact, a clarifying question gets its
// answer and no rerun offer tacked on.
describe('wave 6 review: no rerun offer on a reply about something else', () => {
  const m = moment('stale-clarify');
  const passes = (say: string): boolean => m.must.every((re) => re.test(say)) && !m.never.some((re) => re.test(say));

  it('the case carries the stale fact and a clarifying question', () => {
    expect(m.input.brief.facts).toContain('The code in the editor changed since version 1 was judged.');
    expect(m.input.turn.heard).toMatch(/maximum of the amount/);
  });

  it('accepts the plain answer and rejects a tacked-on rerun offer', () => {
    expect(passes(m.input.brief.fallback.say ?? '')).toBe(true);
    expect(passes('The amount is at most 20,000. Shall we run the tests again?')).toBe(false);
    expect(passes('At most 20,000. Do you want to run it again?')).toBe(false);
  });
});
