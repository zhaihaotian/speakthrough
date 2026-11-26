// Wave 12b, H4 (docs/briefs/iter2/wave12b.md): the line records which on-device engine heard it
// (`heardWith`), Mandarin the local speech server wrote down without an English meaning goes through
// the Translator, and the Chinese hold gives howToSay the server's Chinese. Generic phrases only.

import { describe, expect, it } from 'vitest';
import { AiMissError } from '@/contracts';
import { answered } from './testkit/fakes';
import type { Harness } from './testkit/harness';
import { candidateLines, fakeBrain, goTo, setupV3, speak } from './testkit/v3';
import { ENGLISH_PENDING } from './zhFlow';

function heardBy(engine: 'whisper' | 'nano' | undefined, text = 'can the list be empty'): Harness {
  const h = setupV3('S', { onDevice: 'unavailable' });
  h.ai.on('hearTurn', () => answered({ text, lang: 'en', original: null, ...(engine ? { engine } : {}) }, { source: 'on_device' }));
  fakeBrain(h, () => ({ say: 'Yes, it can be empty.' }));
  h.policy.onTurn((e) => ({ move: 'answer', say: e.brain?.verdict.say ?? null }));
  return h;
}

describe('H4: heardWith on candidate lines', () => {
  it.each([['whisper', 'whisper'], ['nano', 'nano'], [undefined, 'nano']] as const)('hearTurn engine %s → heardWith %s, heardBy on_device', async (engine, expected) => {
    const h = heardBy(engine);
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 12, draft: 'can the lest be MT' });
    await goTo(h, 20);
    expect(candidateLines(h)[0]).toMatchObject({ text: 'can the list be empty', stage: 'heard', heardBy: 'on_device', heardWith: expected });
  });

  it('a miss: the draft stands and no engine is named', async () => {
    const h = setupV3('S', { onDevice: 'unavailable' });
    h.ai.on('hearTurn', () => { throw new AiMissError('hearTurn', 'device', 'timeout', 'no answer'); });
    fakeBrain(h, () => ({ say: 'Go on.' }));
    h.policy.onTurn((e) => ({ move: 'answer', say: e.brain?.verdict.say ?? null }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 12, draft: 'can the lest be MT' });
    await goTo(h, 20);
    expect(candidateLines(h)[0]?.text).toBe('can the lest be MT');
    expect(candidateLines(h)[0]?.heardWith ?? null).toBeNull();
  });
});

describe('H4: Mandarin the server wrote down with no English meaning', () => {
  const ZH = '这一行的语法是不是有问题';

  function mandarin(): Harness {
    const h = setupV3('S', { onDevice: 'unavailable' });
    h.ai.on('hearTurn', () => answered({ text: ZH, lang: 'zh', original: ZH, engine: 'whisper' }, { source: 'on_device' }));
    fakeBrain(h, () => ({ say: 'Which line do you mean?' }));
    h.policy.onTurn((e) => ({ move: 'answer', say: e.brain?.verdict.say ?? null }));
    return h;
  }

  it('the Translator gives the English: the line and the turn read it; the card shows the server\'s Chinese', async () => {
    const h = mandarin();
    h.zh.translations[ZH] = 'Is there a syntax problem in this line?';
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 13, draft: 'joe' });
    await goTo(h, 25);
    expect(candidateLines(h)[0]).toMatchObject({
      text: 'Is there a syntax problem in this line?', lang: 'zh', heardWith: 'whisper', heardBy: 'on_device', heardAs: 'joe', stage: 'heard',
    });
    expect(h.view().tips.find((t) => t.kind === 'howto')?.zh).toBe(ZH);
  });

  it('no Translator: the line keeps the server\'s Chinese (not the draft); the card waits for the English', async () => {
    const h = mandarin();
    h.zh.translateError = new Error('no translator');
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 13, draft: 'joe' });
    await goTo(h, 25);
    expect(candidateLines(h)[0]).toMatchObject({ text: ZH, lang: 'zh', heardWith: 'whisper', heardAs: 'joe' });
    expect(h.view().tips.find((t) => t.kind === 'howto')).toMatchObject({ zh: ZH, better: ENGLISH_PENDING });
  });
});

describe('H4: the Chinese hold with the local server', () => {
  const RECOGNISER = '我想先每举';
  const SERVER = '我想先枚举';

  function hold(text: string): Harness {
    const h = setupV3('S');
    h.zh.hold = { zh: RECOGNISER, en: null, clip: new Blob(['hold'], { type: 'audio/wav' }), durationMs: 4000 };
    h.ai.on('hearTurn', () => answered({ text, lang: 'zh', original: SERVER, engine: 'whisper' }, { source: 'on_device' }));
    h.ai.on('howToSay', () => answered({ say: 'I want to try every option first.', alts: [], meant: SERVER }, { source: 'cloud' }));
    return h;
  }

  async function holdKey(h: Harness): Promise<void> {
    await h.start();
    await goTo(h, 20);
    h.actions.zhBegin();
    await goTo(h, 24);
    h.actions.zhEnd();
    await h.settle();
    await goTo(h, 26);
  }

  it('howToSay gets the server\'s Chinese as zh, not the recogniser\'s', async () => {
    const h = hold('I want to enumerate first.');
    await holdKey(h);
    expect(h.ai.callsOf('howToSay')[0]?.input).toMatchObject({ zh: SERVER, english: 'I want to enumerate first.' });
    expect(h.view().tips.find((t) => t.kind === 'howto')).toMatchObject({ zh: SERVER, better: 'I want to try every option first.' });
  });

  it('only the Chinese (no English meaning): the Translator\'s English goes to howToSay with the server\'s Chinese', async () => {
    const h = hold(SERVER);
    h.zh.translations[SERVER] = 'I want to enumerate first';
    await holdKey(h);
    expect(h.ai.callsOf('howToSay')[0]?.input).toMatchObject({ zh: SERVER, english: 'I want to enumerate first' });
    expect(h.view().tips.find((t) => t.kind === 'howto')?.better).toBe('I want to try every option first.');
  });

  it('only the Chinese and no Translator: howToSay works from the Chinese alone; the card never shows Chinese as its English', async () => {
    const h = hold(SERVER);
    h.zh.translateError = new Error('no translator');
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    h.ai.on('howToSay', async () => {
      await gate;
      return answered({ say: 'I want to try every option first.', alts: [], meant: SERVER }, { source: 'cloud' });
    });
    await holdKey(h);
    expect(h.ai.callsOf('howToSay')[0]?.input).toMatchObject({ zh: SERVER, english: '' });
    expect(h.view().tips.find((t) => t.kind === 'howto')?.better).toBe(ENGLISH_PENDING);
    release();
    await h.settle();
    expect(h.view().tips.find((t) => t.kind === 'howto')?.better).toBe('I want to try every option first.');
  });
});
