import { describe, expect, it } from 'vitest';
import type { TaskIO } from '@/contracts';
import { defer } from './testkit/fakes';
import { setup } from './testkit/harness';

type Classified = TaskIO['classifyUtterance']['out'];

function classified(partial: Partial<Classified> = {}): Classified {
  return { category: 'thinking', also: [], time: null, space: null, edgeIds: [], ...partial };
}

describe('utterances: from speech to the policy', () => {
  it('shows the candidate line at once and tags it when the decision arrives', async () => {
    const h = setup();
    await h.start();
    const gate = defer<Classified>();
    h.ai.on('classifyUtterance', () => gate.promise);
    h.policy.on('utterance', { tag: 'thinking aloud' });

    h.speech.interim('okay so I need');
    expect(h.view().liveCaption).toBe('okay so I need');
    h.speech.final('Okay, so I need the longest stretch.');

    expect(h.view().liveCaption).toBe('');
    expect(h.view().lines).toMatchObject([{ who: 'you', text: 'Okay, so I need the longest stretch.', tag: null, typed: false }]);
    expect(h.policy.count('utterance')).toBe(0);

    gate.resolve(classified());
    await h.settle();

    expect(h.view().lines[0]).toMatchObject({ tag: 'thinking aloud', askChip: false });
    expect(h.policy.utterances()).toEqual([{
      text: 'Okay, so I need the longest stretch.', category: 'thinking', also: [], approach: null,
      time: null, space: null, edgeIds: [],
    }]);
    expect(h.speaker.spoken).toHaveLength(0);
  });

  it('keeps the order of arrival when utterances overlap, however slow each classification is', async () => {
    const h = setup();
    await h.start();
    const gates = [defer<Classified>(), defer<Classified>(), defer<Classified>()];
    let n = 0;
    h.ai.on('classifyUtterance', () => gates[n++]?.promise ?? classified());

    h.speech.final('first thought');
    h.speech.final('second thought');
    h.actions.say('third, typed');
    await h.settle();

    // All three lines are visible, but only the first is being classified.
    expect(h.view().lines.map((l) => l.text)).toEqual(['first thought', 'second thought', 'third, typed']);
    expect(h.view().lines[2]?.typed).toBe(true);
    expect(h.ai.callsOf('classifyUtterance')).toHaveLength(1);

    // Resolving out of order cannot reorder what the policy sees.
    gates[2]?.resolve(classified());
    gates[1]?.resolve(classified());
    await h.settle();
    expect(h.policy.count('utterance')).toBe(0);

    gates[0]?.resolve(classified());
    await h.settle();
    expect(h.policy.utterances().map((u) => u.text)).toEqual(['first thought', 'second thought', 'third, typed']);
    const ats = h.policy.events.map((e) => e.at);
    expect(ats).toEqual([...ats].sort((a, b) => a - b));
  });

  it('gives each classification the conversation before that utterance, not after', async () => {
    const h = setup();
    h.policy.on('start', { move: 'opening', say: 'Here is the problem.' });
    await h.start();
    h.policy.state = { ...h.policy.state, pending: 'approach', phase: 'coding' };
    h.speech.final('one');
    h.speech.final('two');
    await h.settle();

    const calls = h.ai.callsOf('classifyUtterance');
    expect(calls[0]?.input).toMatchObject({
      utterance: 'one', pending: 'approach', coding: true,
      recent: [{ who: 'interviewer', text: 'Here is the problem.' }],
    });
    expect(calls[1]?.input.recent).toEqual([
      { who: 'interviewer', text: 'Here is the problem.' },
      { who: 'you', text: 'one' },
    ]);
    expect(calls[0]?.input.edgeCases.map((e) => e.id)).toEqual(['empty', 'left-backwards']);
  });

  it('matches the approach when "approach" is the category', async () => {
    const h = setup();
    await h.start();
    h.ai.on('classifyUtterance', () => classified({ category: 'approach', time: 'O(n)', space: 'O(k)' }));
    h.ai.on('classifyApproach', () => ({ id: 'window', quality: 'optimal' }));
    h.policy.on('utterance', { move: 'goAhead', say: 'Sounds good. Go ahead and code it.', tag: 'approach · optimal' });

    await h.hear('I think a sliding window works. O(n) time and O(k) space.');

    expect(h.ai.callsOf('classifyApproach')).toHaveLength(1);
    expect(h.ai.callsOf('classifyApproach')[0]?.input.approaches.map((a) => a.id)).toEqual(['brute', 'window']);
    expect(h.policy.utterances()[0]).toMatchObject({
      category: 'approach', approach: { id: 'window', quality: 'optimal' }, time: 'O(n)', space: 'O(k)',
    });
    expect(h.view().lines[0]?.tag).toBe('approach · optimal');
    expect(h.interviewerLines()).toEqual(['Sounds good. Go ahead and code it.']);
  });

  it('matches the approach when "approach" is only in `also`, and skips it otherwise', async () => {
    const h = setup();
    await h.start();
    h.ai.on('classifyUtterance', (input) => (input.utterance.includes('brute')
      ? classified({ category: 'complexity', also: ['approach', 'complexity'], time: 'O(n^2)' })
      : classified({ category: 'edgeCase', edgeIds: ['empty', 'made-up'] })));
    h.ai.on('classifyApproach', () => ({ id: 'not-in-the-notes', quality: 'brute' }));

    await h.hear("That's O(n squared) with the brute force.");
    await h.hear('What about the empty string.');

    expect(h.ai.callsOf('classifyApproach')).toHaveLength(1);
    const [first, second] = h.policy.utterances();
    // The primary category is not repeated in `also`; an unknown approach id becomes null.
    expect(first).toMatchObject({ category: 'complexity', also: ['approach'], approach: { id: null, quality: 'brute' } });
    expect(second).toMatchObject({ category: 'edgeCase', approach: null, edgeIds: ['empty'] });
  });

  it('shows the chip for an unsure line and clears it when the candidate asks', async () => {
    const h = setup();
    await h.start();
    h.ai.on('classifyUtterance', () => classified({ category: 'unsure' }));
    h.policy.on('utterance', { askChip: true, tag: 'not sure it was a question' });
    h.policy.on('ask', { move: 'answer', effects: ['answerQuestion'], tag: 'question' });
    h.ai.on('answerClarification', () => ({ answer: 'Then the answer is 1.' }));

    await h.hear('Hmm, what if every character is the same?');
    const line = h.view().lines[0];
    expect(line).toMatchObject({ askChip: true, tag: 'not sure it was a question' });
    expect(h.speaker.spoken).toHaveLength(0);

    h.actions.ask(line?.id);
    await h.settle();

    expect(h.policy.events.at(-1)).toMatchObject({ kind: 'ask', text: 'Hmm, what if every character is the same?' });
    expect(h.view().lines[0]).toMatchObject({ askChip: false, tag: 'question' });
    expect(h.interviewerLines()).toEqual(['Then the answer is 1.']);
  });

  it('Ask with no id answers the latest candidate line, and never the same line twice', async () => {
    const h = setup();
    await h.start();
    h.policy.on('ask', { move: 'answer', effects: ['answerQuestion'] });
    await h.hear('first line');
    await h.hear('is it case sensitive');

    h.actions.ask();
    await h.settle();
    expect(h.ai.callsOf('answerClarification').map((c) => c.input.question)).toEqual(['is it case sensitive']);

    h.actions.ask();
    await h.settle();
    expect(h.policy.count('ask')).toBe(1);
    expect(h.interviewerLines()).toHaveLength(1);
  });

  it('does not answer again when Ask is pressed for a question that is already being answered', async () => {
    const h = setup();
    await h.start();
    const gate = defer<Classified>();
    h.ai.on('classifyUtterance', () => gate.promise);
    h.policy.on('utterance', { move: 'answer', effects: ['answerQuestion'], tag: 'question' });
    h.policy.on('ask', { move: 'answer', effects: ['answerQuestion'] });

    h.speech.final('Can the string be empty?');
    h.actions.ask();
    gate.resolve(classified({ category: 'question' }));
    await h.settle();

    expect(h.policy.kinds()).toEqual(['start', 'utterance']);
    expect(h.ai.callsOf('answerClarification')).toHaveLength(1);
  });

  it('treats a failed or nonsense classification as unsure instead of guessing', async () => {
    const h = setup();
    await h.start();
    h.ai.on('classifyUtterance', (input) => {
      if (input.utterance === 'boom') throw new Error('model crashed');
      return { category: 'banana', also: 'nope', time: 7, space: null, edgeIds: null } as unknown as Classified;
    });

    await h.hear('boom');
    await h.hear('garbage');

    expect(h.policy.utterances().map((u) => u.category)).toEqual(['unsure', 'unsure']);
    expect(h.policy.utterances()[1]).toMatchObject({ also: [], time: null, edgeIds: [] });
  });

  it('gives up on a classification that never answers, and the next utterance still goes through', async () => {
    const h = setup();
    await h.start();
    let first = true;
    h.ai.on('classifyUtterance', () => {
      if (!first) return classified();
      first = false;
      return new Promise<Classified>(() => {});
    });

    h.speech.final('stuck forever');
    h.speech.final('next one');
    await h.clock.advance(30_000);

    expect(h.policy.utterances().map((u) => `${u.text}: ${u.category}`)).toEqual([
      'stuck forever: unsure', 'next one: thinking',
    ]);
    // The abandoned call was told to stop.
    expect(h.ai.callsOf('classifyUtterance')[0]?.opts?.signal?.aborted).toBe(true);
  });

  it('falls back to a tag from the category when the policy sends none', async () => {
    const h = setup();
    await h.start();
    h.ai.on('classifyUtterance', () => classified({ category: 'tracing' }));
    await h.hear('Let me trace abba.');
    expect(h.view().lines[0]?.tag).toBe('tracing');
  });

  it('ignores empty input and anything said before the interview is live', async () => {
    const h = setup();
    h.actions.say('too early');
    await h.start();
    h.actions.say('   ');
    h.speech.final('');
    await h.settle();
    expect(h.view().lines).toHaveLength(0);
    expect(h.policy.count('utterance')).toBe(0);
  });

  it('keeps the interview going when the policy throws on one event', async () => {
    const h = setup();
    await h.start();
    const dispatch = h.policy.dispatch.bind(h.policy);
    let thrown = false;
    h.policy.dispatch = (event) => {
      if (event.kind === 'utterance' && !thrown) {
        thrown = true;
        throw new Error('policy bug');
      }
      return dispatch(event);
    };
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => { errors.push(args); };
    try {
      await h.hear('one');
      await h.hear('two');
    } finally {
      console.error = original;
    }
    expect(errors).toHaveLength(1);
    expect(h.policy.utterances().map((u) => u.text)).toEqual(['two']);
  });
});
