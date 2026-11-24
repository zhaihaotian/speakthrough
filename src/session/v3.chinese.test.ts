// v0.3 session: Chinese help (the hold key and Mandarin spoken inside a turn).

import { describe, expect, it } from 'vitest';
import { AiMissError } from '@/contracts';
import { EVIDENCE_ZH_HOLD, turnText } from './fixtures/evidenceCoinChange';
import { answered, defer } from './testkit/fakes';
import { candidateLines, goTo, segment, setupV3, speak } from './testkit/v3';
import { ENGLISH_PENDING } from './zhFlow';

const { sample } = EVIDENCE_ZH_HOLD;
const NOT_AVAILABLE = /English help is not available/;

async function hold(h: ReturnType<typeof setupV3>): Promise<void> {
  await goTo(h, EVIDENCE_ZH_HOLD.startedAt);
  h.actions.zhBegin();
  await goTo(h, EVIDENCE_ZH_HOLD.endedAt);
  h.actions.zhEnd();
  await h.settle();
}

describe('A3 (session part): the Chinese hold 112-127', () => {
  it('A3: audio machine: hearTurn zhHold gives the how-to-say card (original + English)', async () => {
    const h = setupV3('S');
    const clip = new Blob(['hold'], { type: 'audio/wav' });
    h.zh.hold = { zh: sample.zh, en: null, clip, durationMs: 15_000 };
    h.ai.on('hearTurn', (input) => {
      expect(input.purpose).toBe('zhHold');
      return answered({ text: sample.en, lang: 'zh', original: sample.zh }, { source: 'on_device' });
    });
    await h.start();
    await hold(h);
    await goTo(h, 128);
    const call = h.ai.callsOf('hearTurn')[0];
    expect(call?.opts).toMatchObject({ engines: ['device'] });
    expect(call?.input.audio).toBe(clip);
    const card = h.view().tips.find((t) => t.kind === 'howto');
    expect(card).toMatchObject({ zh: sample.zh, better: sample.en });
    expect(h.systemLines().some((l) => NOT_AVAILABLE.test(l))).toBe(false);
    // Held speech never reaches the interviewer.
    expect(h.policy.count('turn')).toBe(0);
    expect(candidateLines(h)).toHaveLength(0);
  });

  it('A3: a zhHold miss shows hold.zh at once, then the Translator\'s English when it resolves', async () => {
    const h = setupV3('S');
    h.zh.hold = { zh: sample.zh, en: null, clip: new Blob(['hold']), durationMs: 15_000 };
    h.ai.on('hearTurn', () => { throw new AiMissError('hearTurn', 'device', 'timeout', 'deadline'); });
    h.zh.translateGate = defer<void>();
    h.zh.translations[sample.zh] = sample.en;
    await h.start();
    await hold(h);
    await goTo(h, 127.5);
    expect(h.view().tips.find((t) => t.kind === 'howto')).toMatchObject({ zh: sample.zh, better: ENGLISH_PENDING });
    h.zh.translateGate.resolve();
    await goTo(h, 128);
    expect(h.view().tips.find((t) => t.kind === 'howto')).toMatchObject({ zh: sample.zh, better: sample.en });
    expect(h.systemLines().some((l) => NOT_AVAILABLE.test(l))).toBe(false);
  });

  it('A3: no audio model, Translator downloading: the Chinese in the card on release, the English once the Translator is ready', async () => {
    const h = setupV3('R');
    h.zh.ready = { state: 'downloading', fraction: 0.3 };
    h.zh.hold = { zh: sample.zh, en: null, clip: null, durationMs: 15_000 };
    h.zh.translateError = new Error('Translator is downloading');
    await h.start();
    await hold(h);
    expect(h.view().tips.find((t) => t.kind === 'howto')).toMatchObject({ zh: sample.zh, better: ENGLISH_PENDING });
    expect(h.ai.callsOf('hearTurn')).toHaveLength(0);
    h.zh.translateError = null;
    h.zh.translations[sample.zh] = sample.en;
    h.zh.setReadiness({ state: 'ready' });
    await h.settle();
    expect(h.view().tips.find((t) => t.kind === 'howto')).toMatchObject({ zh: sample.zh, better: sample.en });
    expect(h.systemLines().some((l) => NOT_AVAILABLE.test(l))).toBe(false);
  });

  it('A3: the hold has the Translator\'s English already: shown at once', async () => {
    const h = setupV3('R');
    h.zh.hold = { zh: sample.zh, en: sample.en, clip: null, durationMs: 15_000 };
    await h.start();
    await hold(h);
    expect(h.view().tips.find((t) => t.kind === 'howto')).toMatchObject({ zh: sample.zh, better: sample.en });
  });
});

describe('A13 (session part): Mandarin inside a turn (35-36)', () => {
  it('A13: S: the line shows the English with lang, heardAs keeps the draft, a card, the English goes to the policy; no askChip', async () => {
    const h = setupV3('S');
    h.policy.onTurn((e) => ({ move: 'answerCode', say: e.brain?.verdict.say ?? 'Which part are you unsure about?', words: e.brain ? 'brain' : 'bank', askChip: false }));
    await h.start();
    await speak(h, segment(35));
    await speak(h, segment(36));
    await goTo(h, 482);
    const line = candidateLines(h)[0];
    expect(line).toMatchObject({ text: turnText(36, 'heard'), lang: 'mixed', heardAs: turnText(36, 'draft'), heardBy: 'on_device', askChip: false });
    const turn = h.policy.events.find((e) => e.kind === 'turn');
    expect(turn).toMatchObject({ turn: { text: turnText(36, 'heard'), lang: 'mixed', draft: turnText(36, 'draft') } });
    expect(h.view().tips.find((t) => t.kind === 'howto')).toMatchObject({ zh: turnText(36, 'draft'), better: turnText(36, 'heard') });
    expect(h.interviewerLines()).toHaveLength(1);
    // No live phrasing tip on a Chinese turn.
    expect(h.ai.callsOf('polishEnglish')).toHaveLength(0);
  });

  it('A13: R: no audio model, Han in the draft: the Translator path; the turn still reaches the interviewer', async () => {
    const h = setupV3('R');
    const draft = turnText(36, 'draft');
    h.zh.translations[draft] = 'Your line, and something is wrong';
    await h.start();
    await speak(h, segment(35));
    await speak(h, segment(36));
    await goTo(h, 482);
    expect(h.zh.log).toContain(`translate:${draft}`);
    const turn = h.policy.events.find((e) => e.kind === 'turn');
    expect(turn).toMatchObject({ turn: { text: 'Your line, and something is wrong', lang: 'mixed', draft } });
    expect(candidateLines(h)[0]).toMatchObject({ text: 'Your line, and something is wrong', lang: 'mixed', heardAs: draft });
    expect(h.view().tips.find((t) => t.kind === 'howto')).toMatchObject({ zh: draft });
  });

  it('A13: R: a Translator slower than 3 s: the draft goes to the policy, the card is filled later; the Chinese is kept', async () => {
    const h = setupV3('R');
    const draft = turnText(36, 'draft');
    h.zh.translations[draft] = 'Your line, and something is wrong';
    h.zh.translateGate = defer<void>();
    await h.start();
    await speak(h, segment(35));
    await speak(h, segment(36));
    await goTo(h, 482);
    const turn = h.policy.events.find((e) => e.kind === 'turn');
    expect(turn).toMatchObject({ turn: { text: draft, lang: 'mixed' } });
    expect(h.view().tips.find((t) => t.kind === 'howto')).toMatchObject({ zh: draft, better: ENGLISH_PENDING });
    h.zh.translateGate.resolve();
    await h.settle();
    expect(h.view().tips.find((t) => t.kind === 'howto')).toMatchObject({ zh: draft, better: 'Your line, and something is wrong' });
  });
});
