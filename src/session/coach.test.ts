import { describe, expect, it } from 'vitest';
import type { TaskIO } from '@/contracts';
import { phraseAskedFor, wordCount } from './coach';
import { defer } from './testkit/fakes';
import { setup } from './testkit/harness';

type Polished = TaskIO['polishEnglish']['out'];

/** The phrase `alwaysTip` picks out of an utterance: everything after its first word. */
function phraseOf(utterance: string): string {
  return utterance.split(' ').slice(1).join(' ');
}

/** A polish handler that suggests "better <phrase>" for a phrase of every utterance. */
function alwaysTip(input: { utterance: string }): Polished {
  const said = phraseOf(input.utterance);
  return { said, better: `better ${said}`, why: 'more natural' };
}

describe('English coach: phrasing tips', () => {
  it('suggests a better phrase for lines of four words or more, without blocking the interviewer', async () => {
    const h = setup();
    await h.start();
    const slow = defer<Polished>();
    h.ai.on('polishEnglish', () => slow.promise);
    h.policy.on('utterance', { move: 'ack', say: 'Okay.' });

    await h.hear('I will remember the place of every char.');
    // The interviewer has already replied while the tip is still being worked out.
    expect(h.interviewerLines()).toEqual(['Okay.']);
    expect(h.view().tips).toEqual([]);

    slow.resolve({ said: 'remember the place of every char', better: 'store the last index of each character', why: null });
    await h.settle();
    expect(h.view().tips).toMatchObject([{
      kind: 'tip', said: 'remember the place of every char', better: 'store the last index of each character',
      zh: null, alts: [], why: null, source: 'on_device', t: 0,
    }]);

    await h.hear('Okay thanks.');
    expect(h.ai.callsOf('polishEnglish')).toHaveLength(1);
  });

  it('shows at most one tip per 15 seconds, keeps the rest, and sends them all with the report', async () => {
    const h = setup();
    await h.start();
    h.ai.on('polishEnglish', alwaysTip);
    h.policy.on('endPressed', { effects: ['finish'] });

    await h.hear('this is the first sentence');
    await h.clock.advance(5000);
    await h.hear('this is the second sentence');
    await h.clock.advance(9000);
    await h.hear('this is the third sentence');
    expect(h.view().tips.map((t) => t.said)).toEqual(['is the first sentence']);

    await h.clock.advance(1000);
    await h.hear('this is the fourth sentence');
    expect(h.view().tips.map((t) => t.said)).toEqual(['is the first sentence', 'is the fourth sentence']);

    h.actions.end();
    await h.settle();
    const said = ['first', 'second', 'third', 'fourth'].map((n) => `is the ${n} sentence`);
    expect(h.view().report.payload?.tips).toEqual(said.map((s) => ({ said: s, better: `better ${s}` })));
    expect(h.persisted.at(-1)?.tips.map((t) => t.said)).toEqual(said);
    // Tips never reach the policy.
    expect(h.policy.kinds().filter((k) => k !== 'utterance')).toEqual(['start', 'endPressed']);
  });

  it('follows the routing config: interval, and off means no calls at all', async () => {
    const quick = setup({ routing: { english: { enabled: true, minShowIntervalSec: 2 } } });
    await quick.start();
    quick.ai.on('polishEnglish', alwaysTip);
    await quick.hear('one two three four');
    await quick.clock.advance(2000);
    await quick.hear('five six seven eight');
    expect(quick.view().tips).toHaveLength(2);

    const off = setup({ routing: { english: { enabled: false, minShowIntervalSec: 15 } } });
    await off.start();
    await off.hear('one two three four five');
    expect(off.ai.tasks()).not.toContain('polishEnglish');
  });

  it('drops answers that are not a tip', async () => {
    const h = setup();
    await h.start();
    const replies: Polished[] = [
      { said: null, better: null, why: null },
      { said: 'the same words', better: 'The same words.', why: null },
      { said: 'only said', better: '  ', why: null },
    ];
    let n = 0;
    h.ai.on('polishEnglish', () => replies[n++] ?? { said: null, better: null, why: null });
    h.policy.on('endPressed', { effects: ['finish'] });
    await h.hear('one two three four');
    await h.hear('these are the same words again');
    await h.hear('there is only said here');
    expect(h.ai.callsOf('polishEnglish')).toHaveLength(3);
    expect(h.view().tips).toEqual([]);
    // Dropped for good: not kept for the report either.
    h.actions.end();
    await h.settle();
    expect(h.view().report.payload?.tips).toEqual([]);
  });

  it('checks one line at a time and survives a failing model', async () => {
    const h = setup();
    await h.start();
    const gates = [defer<Polished>(), defer<Polished>()];
    let n = 0;
    h.ai.on('polishEnglish', () => gates[n++]?.promise ?? { said: null, better: null, why: null });

    await h.hear('one two three four');
    await h.hear('five six seven eight');
    expect(h.ai.callsOf('polishEnglish')).toHaveLength(1);

    gates[0]?.reject(new Error('model crashed'));
    await h.settle();
    expect(h.ai.callsOf('polishEnglish')).toHaveLength(2);
    gates[1]?.resolve({ said: 'five six', better: 'five and six', why: null });
    await h.settle();
    expect(h.view().tips.map((t) => t.better)).toEqual(['five and six']);
  });

  it('counts words and finds the phrase in a how-do-you-say question', () => {
    expect(wordCount('  one   two three ')).toBe(3);
    expect(phraseAskedFor('How do you say left edge in English?')).toBe('left edge');
    expect(phraseAskedFor('how would I say "move it back"')).toBe('move it back');
    expect(phraseAskedFor('左边界')).toBe('左边界');
  });
});

describe('English coach: how to say it', () => {
  it('hold-key Chinese: pauses English recognition, shows the Chinese live, then a how-to card at once', async () => {
    const h = setup();
    await h.start();
    h.ai.on('polishEnglish', alwaysTip);
    await h.hear('a first line that gets a tip');
    h.ai.on('howToSay', () => ({
      say: 'The left edge only moves forward. It never jumps back.',
      alts: ['Left never moves backwards.', '', 'The left edge only moves forward. It never jumps back.'],
    }));

    h.actions.zhBegin();
    await h.settle();
    expect(h.view().mic).toBe('zh');
    expect(h.speech.held).toEqual(['zh']);
    expect(h.zh.log).toEqual(['begin']);
    h.zh.interim('左边界只能');
    expect(h.view().liveCaption).toBe('左边界只能');

    h.actions.zhEnd();
    await h.settle();

    expect(h.view().mic).toBe('listening');
    expect(h.view().liveCaption).toBe('');
    expect(h.speech.held).toEqual([]);
    // Shown at once, although a tip was shown a moment ago: the throttle is for unasked tips.
    expect(h.view().tips.at(-1)).toMatchObject({
      kind: 'howto', zh: '左边界只能往右移', said: null,
      better: 'The left edge only moves forward. It never jumps back.',
      alts: ['Left never moves backwards.'], source: 'on_device',
    });
    // The model only ever sees the English translation.
    expect(h.ai.callsOf('howToSay')[0]?.input.english).toBe('The left boundary can only move right');
  });

  it('never reaches the policy, the transcript or the cloud', async () => {
    const h = setup({ onDevice: 'unavailable', cloudMode: true });
    h.ai.source = 'cloud';
    await h.start();
    h.policy.on('endPressed', { effects: ['finish'] });

    h.actions.zhBegin();
    h.actions.zhEnd();
    await h.settle();
    h.actions.zhText('滑动窗口');
    await h.settle();

    expect(h.view().tips).toHaveLength(2);
    expect(h.policy.kinds()).toEqual(['start']);
    expect(h.view().lines).toEqual([]);
    const calls = h.ai.callsOf('howToSay');
    expect(calls).toHaveLength(2);
    // Wave 12, S4 (lead): howToSay is cloud-first (SPOKEN_TEXT_TASKS); the AI client picks the engine.
    expect(calls.every((c) => c.opts?.deviceOnly === undefined)).toBe(true);
    expect(calls.every((c) => c.input.problemTitle === h.deps.problem.title)).toBe(true);
    expect(h.ai.tasks().filter((t) => t !== 'howToSay')).toEqual([]);

    h.actions.end();
    await h.settle();
    h.actions.confirmReport();
    await h.settle();
    const uploaded = JSON.stringify(h.ai.callsOf('finalReport')[0]?.input);
    expect(uploaded).not.toMatch(/左边界|滑动窗口|left boundary|translated/);
    // It is kept on this device, for the report's phrase list.
    expect(h.view().report.report?.howToSay.map((e) => e.zh)).toEqual(['左边界只能往右移', '滑动窗口']);
  });

  it('typed Chinese is translated first; typed English goes straight to the model', async () => {
    const h = setup();
    await h.start();
    h.zh.translations['左边界不能往回跳'] = 'the left boundary cannot jump back';

    h.actions.zhText('左边界不能往回跳');
    await h.settle();
    h.actions.zhText('How do you say go back to the start in English?');
    await h.settle();

    expect(h.zh.log).toEqual(['translate:左边界不能往回跳']);
    expect(h.ai.callsOf('howToSay').map((c) => c.input.english)).toEqual([
      'the left boundary cannot jump back', 'go back to the start',
    ]);
    expect(h.view().tips).toMatchObject([
      { kind: 'howto', zh: '左边界不能往回跳', said: null },
      { kind: 'howto', zh: null, said: 'go back to the start' },
    ]);
  });

  it('a spoken "how do you say …" gets a card, not an interviewer reply, and stays out of AI context and uploads', async () => {
    const h = setup();
    await h.start();
    h.ai.on('classifyUtterance', (input) => ({
      category: input.utterance.startsWith('How do you say') ? 'howToSay' : 'thinking',
      also: [], time: null, space: null, edgeIds: [],
    }));
    h.policy.on('endPressed', { effects: ['finish'] });

    await h.hear('How do you say shrink the window in English?');
    await h.hear('next thought here');

    expect(h.view().lines[0]).toMatchObject({ tag: 'English help', askChip: false });
    expect(h.policy.utterances().map((u) => u.text)).toEqual(['next thought here']);
    expect(h.view().tips).toMatchObject([{ kind: 'howto', said: 'shrink the window', zh: null }]);
    // Wave 12, S4 (lead): cloud-first like every howToSay call; an English phrase carries no `zh`.
    expect(h.ai.callsOf('howToSay')[0]?.opts?.deviceOnly).toBeUndefined();
    expect(h.ai.callsOf('howToSay')[0]?.input.zh).toBeUndefined();
    expect(h.ai.callsOf('classifyUtterance')[1]?.input.recent).toEqual([]);
    expect(h.ai.tasks()).not.toContain('polishEnglish');

    h.actions.end();
    await h.settle();
    expect(h.view().report.payload?.transcript.map((l) => l.text)).toEqual(['next thought here']);
  });

  it('copes with a how-to answer of the wrong shape', async () => {
    const h = setup();
    await h.start();
    h.ai.on('howToSay', () => ({ say: 'Shrink the window from the left.', alts: null } as unknown as TaskIO['howToSay']['out']));
    h.actions.zhText('how do you say make the window smaller');
    await h.settle();
    expect(h.view().tips).toMatchObject([{ kind: 'howto', better: 'Shrink the window from the left.', alts: [] }]);
  });

  it('falls back to the plain translation when the model has nothing better', async () => {
    const h = setup();
    await h.start();
    h.ai.on('howToSay', () => { throw new Error('no model'); });
    h.actions.zhBegin();
    h.actions.zhEnd();
    await h.settle();
    expect(h.view().tips).toMatchObject([{ kind: 'howto', better: 'The left boundary can only move right', alts: [], source: 'rule' }]);
  });

  it('says so in plain words when Chinese help is not available, and gives the microphone back', async () => {
    const h = setup();
    await h.start();
    h.zh.beginError = new Error("Chinese help needs Chrome's on-device translator, which this browser does not have.");
    h.actions.zhBegin();
    h.actions.zhEnd();
    await h.settle();

    expect(h.systemLines()).toEqual([
      "English help is not available: Chinese help needs Chrome's on-device translator, which this browser does not have.",
    ]);
    expect(h.zh.log).toEqual(['begin']);
    expect(h.speech.held).toEqual([]);
    expect(h.view().mic).toBe('listening');

    h.zh.translateError = new Error('The translator is still downloading.');
    h.actions.zhText('你好');
    await h.settle();
    expect(h.systemLines().at(-1)).toBe('English help is not available: The translator is still downloading.');
    expect(h.view().tips).toEqual([]);
  });

  it('never sends Chinese to the language model, even if the translator returns it', async () => {
    const h = setup();
    await h.start();
    h.zh.heard = { zh: '滑动窗口', en: '滑动窗口' };
    h.actions.zhBegin();
    h.actions.zhEnd();
    await h.settle();
    expect(h.ai.tasks()).not.toContain('howToSay');
    expect(h.view().tips).toEqual([]);
  });

  it('nothing heard means no card; a second key press while one is held is ignored', async () => {
    const h = setup();
    await h.start();
    h.zh.heard = null;
    h.actions.zhBegin();
    h.actions.zhBegin();
    h.actions.zhEnd();
    h.actions.zhEnd();
    await h.settle();
    expect(h.zh.log).toEqual(['begin', 'end']);
    expect(h.view().tips).toEqual([]);
    expect(h.speech.log.filter((l) => l.endsWith(':zh'))).toEqual(['pause:zh', 'resume:zh']);
  });

  it('holding the key cuts the interviewer off', async () => {
    const h = setup({ headphones: true });
    h.speaker.auto = false;
    h.policy.on('start', { move: 'opening', say: 'A long opening line.' });
    await h.start();
    h.actions.zhBegin();
    expect(h.speaker.stops).toBe(1);
    await h.settle();
    expect(h.view().mic).toBe('zh');
    h.actions.zhEnd();
    await h.settle();
  });
});
