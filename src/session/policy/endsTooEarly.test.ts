// Lead, device check of wave 12: the model said goodbye during a follow-up. Only the wrap-up closes.
import { describe, expect, it } from 'vitest';
import type { BrainVerdict } from '@/contracts';
import { HARD_GUARDS, endsTooEarly, tidyClosing } from './brainGuards';
import type { State } from './state';

const verdict = (intent: BrainVerdict['intent']): BrainVerdict => ({
  heard: 'x', kind: 'answer', also: [], answersPending: false, approach: null, time: null, space: null,
  edgeIds: [], answerValue: null, lineRefs: [], act: 'reply', say: 'x', intent, guardNote: null,
});
const at = (phase: State['phase']): State => ({ phase } as State);

describe('a goodbye or the questions-for-me ask before the wrap-up', () => {
  it('is a hard guard', () => {
    expect(HARD_GUARDS).toContain('ends the interview too early');
  });

  it('refuses intent close and goodbye words in every phase before the wrap-up', () => {
    for (const phase of ['discussing', 'coding', 'afterDone', 'followUp'] as const) {
      expect(endsTooEarly(at(phase), verdict('close'), 'Thanks.')).toBe(true);
      expect(endsTooEarly(at(phase), verdict('ack'), 'That makes sense. We are all done with the problem, great job today!')).toBe(true);
      expect(endsTooEarly(at(phase), verdict('probe'), 'Do you have any questions for me about the team?')).toBe(true);
      expect(endsTooEarly(at(phase), verdict('ack'), 'Thank you for your time today.')).toBe(true);
    }
  });

  it('lets ordinary lines through before the wrap-up', () => {
    expect(endsTooEarly(at('followUp'), verdict('confirm'), 'That handles the distance. What happens when both heights are equal?')).toBe(false);
    expect(endsTooEarly(at('coding'), verdict('goAhead'), 'Sounds good, go ahead and write it.')).toBe(false);
    expect(endsTooEarly(at('afterDone'), verdict('ack'), 'Every hidden test passes. Walk me through it with an example?')).toBe(false);
  });

  it('allows the goodbye in the wrap-up', () => {
    expect(endsTooEarly(at('wrapUp'), verdict('close'), 'Thank you for your time today. Good luck!')).toBe(false);
    expect(endsTooEarly(at('wrapUp'), verdict('probe'), 'Do you have any questions for me?')).toBe(false);
  });
});

describe('tidyClosing: the goodbye is cut, the verdict is kept', () => {
  const said = (intent: BrainVerdict['intent'], say: string): BrainVerdict => ({ ...verdict(intent), say });

  it('drops the questions-for-me sentence in a follow-up and keeps the verdict', () => {
    const out = tidyClosing(at('followUp'), said('close', "That's completely right. Do you have any questions for me?"));
    expect(out.say).toBe("That's completely right.");
    expect(out.intent).toBe('ack');
  });

  it('keeps a real question that is left, as a probe', () => {
    const out = tidyClosing(at('followUp'), said('close', 'Good. What happens when both heights are equal? Great job today!'));
    expect(out.say).toBe('Good. What happens when both heights are equal?');
    expect(out.intent).toBe('probe');
  });

  it('turns words that are only a goodbye into their praise, or a plain okay', () => {
    expect(tidyClosing(at('followUp'), said('close', 'Great job today, we are all done. Thank you for your time!'))).toMatchObject({ say: 'Great job.', intent: 'ack' });
    expect(tidyClosing(at('coding'), said('close', 'Thank you for your time today.'))).toMatchObject({ say: 'Okay.', intent: 'ack' });
    expect(tidyClosing(at('followUp'), said('ack', 'Great job on the solution today, thank you.'))).toMatchObject({ say: 'Great job.', intent: 'ack' });
  });

  it('in the wrap-up a close that asks something is the questions step, not the end', () => {
    expect(tidyClosing(at('wrapUp'), said('close', 'Thanks. Do you have any questions for me before we wrap up?')).intent).toBe('probe');
    expect(tidyClosing(at('wrapUp'), said('close', 'Thanks for your time. Good luck!')).intent).toBe('close');
  });
});
