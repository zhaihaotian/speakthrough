// Wave 2: the English coach only comments on explanations, and only with tips worth reading.

import { describe, expect, it } from 'vitest';
import type { TaskIO, UtteranceCategory } from '@/contracts';
import { MAX_SAID_WORDS, explainsSomething, isMostlyChinese, usableTip } from './coach';
import { defer } from './testkit/fakes';
import { setup } from './testkit/harness';

type Classified = TaskIO['classifyUtterance']['out'];
type Polished = TaskIO['polishEnglish']['out'];

const taken = (category: UtteranceCategory, also: UtteranceCategory[] = []): Classified => ({
  category, also, time: null, space: null, edgeIds: [],
});

describe('English coach: which lines get a phrasing check', () => {
  it('only explanations: not questions, not requests to repeat, not a few words in passing', () => {
    const line = 'I keep the last index of every character';
    for (const category of ['approach', 'complexity', 'edgeCase', 'tracing', 'thinking', 'answer'] as const) {
      expect(explainsSomething(line, taken(category)), category).toBe(true);
    }
    for (const category of ['question', 'repeat', 'slower', 'timeAsk', 'howToSay', 'smallTalk', 'startCoding', 'stuck', 'done'] as const) {
      expect(explainsSomething(line, taken(category)), category).toBe(false);
    }
    // An announcement that comes with an explanation counts; a question never does.
    expect(explainsSomething("So that's linear. I'm done.", taken('done', ['complexity']))).toBe(true);
    expect(explainsSomething('Can I use a map, since lookups are constant?', taken('question', ['approach']))).toBe(false);
  });

  it('when the classifier is unsure, leaves anything shaped like a question alone', () => {
    expect(explainsSomething('so this one runs in o of n log n time i think', taken('unsure'))).toBe(true);
    expect(explainsSomething('should i return the substring or only the length', taken('unsure'))).toBe(false);
    expect(explainsSomething('so does the string only have lowercase letters', taken('unsure'))).toBe(false);
    expect(explainsSomething('Hmm, what if every character is the same?', taken('unsure'))).toBe(false);
  });

  it('asks the model only after the line was classified, and only for explanations', async () => {
    const h = setup();
    await h.start();
    const gate = defer<Classified>();
    const kinds: Record<string, Classified> = {
      'Can the string be empty or not': taken('question'),
      'Sorry could you repeat that please': taken('repeat'),
      'How much time do we have': taken('timeAsk'),
      'Okay thanks that sounds good': taken('smallTalk'),
      'should i use a map for this': taken('unsure'),
      'I move the left side past the repeat': taken('approach'),
    };
    let first = true;
    h.ai.on('classifyUtterance', (input) => {
      const kind = kinds[input.utterance] ?? taken('thinking');
      if (!first) return kind;
      first = false;
      return gate.promise.then(() => kind);
    });

    for (const text of Object.keys(kinds)) h.speech.final(text);
    await h.settle();
    // Nothing is known about any line yet: no phrasing check has started.
    expect(h.ai.tasks()).not.toContain('polishEnglish');

    gate.resolve(taken('question'));
    await h.settle();
    expect(h.policy.count('utterance')).toBe(6);
    expect(h.ai.callsOf('polishEnglish').map((c) => c.input.utterance)).toEqual(['I move the left side past the repeat']);
  });
});

describe('English coach: which tips are worth showing', () => {
  const said = 'I will use a hash map to remember the place of every char. Then I move the left side.';

  it('accepts a short phrase the candidate really said, with a different suggestion', () => {
    expect(usableTip(said, 'remember the place of every char', 'store the last index of each character')).toBe(true);
    // Case and punctuation do not matter for finding it.
    expect(usableTip(said, 'Remember the place of every char.', 'store the last index of each character')).toBe(true);
  });

  it('rejects the whole utterance, a long stretch of it, and words that were never said', () => {
    expect(usableTip(said, said, `${said} Okay.`)).toBe(false);
    expect(usableTip('I will remember the place', 'I will remember the place', 'I will store the index')).toBe(false);
    const long = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen';
    expect(usableTip(`${long} fifteen`, long, 'something shorter')).toBe(false);
    expect(long.split(' ')).toHaveLength(MAX_SAID_WORDS + 2);
    expect(usableTip(said, 'memorise the position', 'store the last index')).toBe(false);
    expect(usableTip(said, '', 'store the last index')).toBe(false);
  });

  it('rejects a fragment that runs across the end of a sentence', () => {
    const question = 'Can the string be empty? And is it case-sensitive?';
    expect(usableTip(question, 'Can the string be empty? And is', 'Could the string be empty? And is')).toBe(false);
    expect(usableTip(said, 'every char. Then I move', 'each character. Then I shift')).toBe(false);
  });

  it('rejects a suggestion that only changes capitals or punctuation', () => {
    expect(usableTip(said, 'remember the place of every char', 'Remember the place of every char.')).toBe(false);
    expect(usableTip(said, 'remember the place of every char', '   ')).toBe(false);
  });

  it('a weak tip is neither shown nor kept for the report; a good one after it still is', async () => {
    const h = setup();
    await h.start();
    h.policy.on('endPressed', { effects: ['finish'] });
    const first = 'First I count every letter and then I walk over the string once more to find the answer.';
    const second = 'I will remember the place of every char in a map.';
    const replies: Record<string, Polished> = {
      // The whole four-clause utterance with one word changed.
      [first]: { said: first, better: first.replace('walk', 'go'), why: 'more natural' },
      [second]: { said: 'remember the place of every char', better: 'store the last index of each character', why: 'more precise' },
    };
    h.ai.on('polishEnglish', (input) => replies[input.utterance] ?? { said: null, better: null, why: null });

    await h.hear(first);
    expect(h.view().tips).toEqual([]);
    await h.hear(second);
    expect(h.view().tips.map((t) => t.said)).toEqual(['remember the place of every char']);

    h.actions.end();
    await h.settle();
    expect(h.view().report.payload?.tips).toEqual([
      { said: 'remember the place of every char', better: 'store the last index of each character' },
    ]);
    expect(h.persisted.at(-1)?.tips).toHaveLength(1);
  });

  it('tells Chinese from English by what most of the text is', () => {
    expect(isMostlyChinese('左边界不能往回跳')).toBe(true);
    expect(isMostlyChinese('滑动 window')).toBe(false);
    expect(isMostlyChinese('怎么说 abc')).toBe(true);
    expect(isMostlyChinese('what does 子串 mean here')).toBe(false);
    expect(isMostlyChinese('   ')).toBe(false);
  });
});
