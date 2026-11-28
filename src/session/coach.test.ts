import { describe, expect, it } from 'vitest';
import { AiUnavailableError } from '@/contracts';
import type { TaskIO } from '@/contracts';
import { wordCount } from './coach';
import { answered, defer } from './testkit/fakes';
import { setup } from './testkit/harness';
import { NO_ENGLISH } from './zhFlow';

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
  it('suggests a better phrase for a longer line, without blocking the interviewer', async () => {
    const h = setup();
    await h.start();
    const slow = defer<Polished>();
    h.ai.on('polishEnglish', () => slow.promise);
    h.policy.on('turn', { move: 'ack', say: 'Okay.' });

    await h.say('I will remember the place of every char.', 1000);
    // The interviewer has already replied while the tip is still being worked out.
    expect(h.interviewerLines()).toEqual(['Okay.']);
    expect(h.view().tips).toEqual([]);

    slow.resolve({ said: 'remember the place of every char', better: 'store the last index of each character', why: null });
    await h.settle();
    expect(h.view().tips).toMatchObject([{
      kind: 'tip', said: 'remember the place of every char', better: 'store the last index of each character',
      zh: null, alts: [], why: null, source: 'on_device', t: 0,
    }]);

    await h.say('Okay thanks.', 1000);
    expect(h.ai.callsOf('polishEnglish')).toHaveLength(1);
  });

  it('shows at most one tip per 15 seconds, keeps the rest, and sends them all with the report', async () => {
    const h = setup();
    await h.start();
    h.ai.on('polishEnglish', alwaysTip);
    h.policy.on('endPressed', { effects: ['finish'] });

    await h.say('this is the first sentence now', 1000);
    await h.clock.advance(4000);
    await h.say('this is the second sentence now', 1000);
    await h.clock.advance(8000);
    await h.say('this is the third sentence now', 1000);
    expect(h.view().tips.map((t) => t.said)).toEqual(['is the first sentence now']);

    await h.clock.advance(2000);
    await h.say('this is the fourth sentence now', 1000);
    expect(h.view().tips.map((t) => t.said)).toEqual(['is the first sentence now', 'is the fourth sentence now']);

    h.actions.end();
    await h.settle();
    const said = ['first', 'second', 'third', 'fourth'].map((n) => `is the ${n} sentence now`);
    expect(h.view().report.payload?.tips).toEqual(said.map((s) => ({ said: s, better: `better ${s}` })));
    expect(h.persisted.at(-1)?.tips.map((t) => t.said)).toEqual(said);
    // Tips never reach the policy.
    expect(h.policy.kinds().filter((k) => k !== 'turn' && k !== 'floor' && k !== 'spoken')).toEqual(['start', 'endPressed']);
  });

  it('follows the routing config: interval, and off means no calls at all', async () => {
    const quick = setup({ routing: { english: { enabled: true, minShowIntervalSec: 2 } } });
    await quick.start();
    quick.ai.on('polishEnglish', alwaysTip);
    await quick.say('one two three four five six', 1000);
    await quick.clock.advance(1500);
    await quick.say('five six seven eight nine ten', 1000);
    expect(quick.view().tips).toHaveLength(2);

    const off = setup({ routing: { english: { enabled: false, minShowIntervalSec: 15 } } });
    await off.start();
    await off.say('one two three four five six', 1000);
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
    await h.say('one two three four five six', 1000);
    await h.say('these are the same words again', 1000);
    await h.say('there is only said here now', 1000);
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

    await h.say('one two three four five six', 1000);
    await h.say('five six seven eight nine ten', 1000);
    expect(h.ai.callsOf('polishEnglish')).toHaveLength(1);

    gates[0]?.reject(new Error('model crashed'));
    await h.settle();
    expect(h.ai.callsOf('polishEnglish')).toHaveLength(2);
    gates[1]?.resolve({ said: 'five six', better: 'five and six', why: null });
    await h.settle();
    expect(h.view().tips.map((t) => t.better)).toEqual(['five and six']);
  });

  it('counts words', () => {
    expect(wordCount('  one   two three ')).toBe(3);
  });
});

describe('Chinese help: how to say it (Chinese typed through the test API)', () => {
  it('howToSay gets the Chinese, the problem title and its vocabulary; the card shows at once', async () => {
    const h = setup();
    await h.start();
    h.ai.on('polishEnglish', alwaysTip);
    await h.say('a first line that gets a tip', 1000);
    h.ai.on('howToSay', () => answered({
      say: 'The left edge only moves forward.', alts: ['Left never moves back.', '', 'The left edge only moves forward.'],
      meant: '左边界只往右移',
    }, { source: 'cloud' }));
    h.actions.say('左边界只能往右');
    await h.settle();
    const [call] = h.ai.callsOf('howToSay');
    expect(call?.input).toMatchObject({ zh: '左边界只能往右', problemTitle: h.deps.problem.title });
    expect(call?.input.vocabulary).toEqual(expect.arrayContaining(['sliding window']));
    // Shown at once, although a tip was shown a moment ago: the throttle is for unasked tips.
    expect(h.view().tips.at(-1)).toMatchObject({
      kind: 'howto', zh: '左边界只往右移', said: null, better: 'The left edge only moves forward.', alts: ['Left never moves back.'], source: 'cloud',
    });
    expect(h.view().privacyLog.at(-1)).toMatchObject({ where: 'cloud', what: 'Chinese help' });
  });

  it('never reaches the policy, the transcript or the report request', async () => {
    const h = setup();
    h.ai.on('howToSay', () => ({ say: 'Sliding window.', alts: [] }));
    h.policy.on('endPressed', { effects: ['finish'] });
    await h.start();
    h.actions.say('滑动窗口');
    await h.settle();
    expect(h.view().tips).toHaveLength(1);
    expect(h.policy.kinds()).toEqual(['start']);
    expect(h.view().lines.filter((l) => l.who === 'you')).toEqual([]);
    h.actions.end();
    await h.settle();
    expect(h.ai.callsOf('finalReport')).toHaveLength(1);
    expect(JSON.stringify(h.ai.callsOf('finalReport')[0]?.input)).not.toMatch(/滑动窗口/);
    // It is kept on this device, for the report's phrase list.
    expect(h.view().report.report?.howToSay.map((e) => e.zh)).toEqual(['滑动窗口']);
  });

  it('a failed call says so in plain words; a wrong-shaped answer keeps what it can', async () => {
    const h = setup();
    await h.start();
    h.ai.on('howToSay', () => { throw new AiUnavailableError('howToSay', 'the cloud did not answer'); });
    h.actions.say('你好');
    await h.settle();
    expect(h.systemLines().at(-1)).toBe(NO_ENGLISH);
    expect(h.view().tips).toEqual([]);

    h.ai.on('howToSay', () => ({ say: 'Shrink the window from the left.', alts: null } as unknown as TaskIO['howToSay']['out']));
    h.actions.say('窗口变小');
    await h.settle();
    expect(h.view().tips).toMatchObject([{ kind: 'howto', zh: '窗口变小', better: 'Shrink the window from the left.', alts: [] }]);
  });

  it('holding the key cuts the interviewer off', async () => {
    const h = setup();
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
