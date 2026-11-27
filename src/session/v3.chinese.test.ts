// Chinese help on the one speech path: the hold key's Mandarin is captioned live and heard by the
// interview's speech engine (purpose 'zhHold'), and howToSay gets the Chinese for the card. Mandarin
// inside a turn, and Chinese typed, get the same card.

import { describe, expect, it } from 'vitest';
import type { PolicyEvent } from '@/contracts';
import { EVIDENCE_ZH_HOLD } from './fixtures/evidenceCoinChange';
import { defer } from './testkit/fakes';
import { goTo, setupV3, talk } from './testkit/v3';
import { ENGLISH_PENDING, NOT_CAUGHT, NO_ENGLISH, ZH_MAX_HOLD_MS } from './zhFlow';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
const turnsOf = (events: PolicyEvent[]): TurnEvent[] => events.filter((e): e is TurnEvent => e.kind === 'turn');
const SAMPLE = EVIDENCE_ZH_HOLD.sample;

describe('A3 (session part): the Chinese hold', () => {
  it.each(['whisper', 'nano'] as const)('%s: the held Mandarin is captioned live, heard as zhHold, and howToSay gets the Chinese', async (speechEngine) => {
    const h = setupV3({ speechEngine });
    h.ai.on('howToSay', () => ({ say: SAMPLE.en, alts: ['First I build an array.'] }));
    await h.start();
    await goTo(h, EVIDENCE_ZH_HOLD.startedAt);
    h.actions.zhBegin();
    expect(h.view().mic).toBe('zh');
    h.speech.voiceOn();
    for (const ch of [...SAMPLE.zh]) {
      h.engine.said.push({ at: h.clock.now() + 150, word: ch });
      await h.clock.advance(300);
    }
    expect(h.view().liveCaption).not.toBe('');
    h.speech.voiceOff();
    await goTo(h, EVIDENCE_ZH_HOLD.endedAt);
    h.actions.zhEnd();
    await goTo(h, EVIDENCE_ZH_HOLD.endedAt + 1);
    const holdCalls = h.ai.callsOf('hearTurn');
    expect(holdCalls.length).toBeGreaterThan(0);
    expect(holdCalls.every((c) => c.input.purpose === 'zhHold' && c.input.engine === speechEngine)).toBe(true);
    const zh = [...SAMPLE.zh].join(' ');
    expect(h.ai.callsOf('howToSay')[0]?.input).toMatchObject({ zh, problemTitle: h.deps.problem.title });
    expect(h.view().tips).toEqual([expect.objectContaining({ kind: 'howto', zh, better: SAMPLE.en, alts: ['First I build an array.'] })]);
    expect(h.view().mic).toBe('listening');
    expect(h.view().liveCaption).toBe('');
    // The held speech never reaches the interviewer.
    expect(h.policy.count('turn')).toBe(0);
  });

  it('the card shows the Chinese at once and the English when howToSay answers; `meant` replaces the heard Chinese', async () => {
    const h = setupV3();
    const answer = defer<{ say: string; alts: string[]; meant: string }>();
    h.ai.on('howToSay', () => answer.promise);
    await h.start();
    await goTo(h, 10);
    h.actions.zhBegin();
    await talk(h, h.engine, '指针 往右');
    h.actions.zhEnd();
    await goTo(h, 14);
    expect(h.view().tips).toEqual([expect.objectContaining({ zh: '指针 往右', better: ENGLISH_PENDING })]);
    answer.resolve({ say: 'The pointer moves right.', alts: [], meant: '指针往右移' });
    await goTo(h, 15);
    expect(h.view().tips).toEqual([expect.objectContaining({ zh: '指针往右移', better: 'The pointer moves right.' })]);
  });

  it('a hold with no words says so; nothing goes to howToSay', async () => {
    const h = setupV3();
    await h.start();
    await goTo(h, 10);
    h.actions.zhBegin();
    await goTo(h, 12);
    h.actions.zhEnd();
    await goTo(h, 14);
    expect(h.systemLines()).toEqual([NOT_CAUGHT]);
    expect(h.ai.callsOf('howToSay')).toHaveLength(0);
    expect(h.view().tips).toEqual([]);
  });

  it('howToSay failing removes the card and says so plainly', async () => {
    const h = setupV3();
    await h.start();
    await goTo(h, 10);
    h.actions.zhBegin();
    await talk(h, h.engine, '数组');
    h.actions.zhEnd();
    await goTo(h, 14);
    expect(h.view().tips).toEqual([]);
    expect(h.systemLines()).toEqual([NO_ENGLISH]);
  });

  it(`a release that never comes ends the hold after ${ZH_MAX_HOLD_MS / 1000} s`, async () => {
    const h = setupV3();
    h.ai.on('howToSay', () => ({ say: 'an array', alts: [] }));
    await h.start();
    await goTo(h, 10);
    h.actions.zhBegin();
    await talk(h, h.engine, '数组');
    await goTo(h, 10 + ZH_MAX_HOLD_MS / 1000 + 1);
    expect(h.view().mic).toBe('listening');
    expect(h.view().tips).toEqual([expect.objectContaining({ zh: '数组', better: 'an array' })]);
  });
});

describe('A13 (session part): Mandarin inside a turn, and Chinese typed', () => {
  it('Mandarin the engine wrote down: the line shows it with its lang, the interviewer reads it, and a card asks howToSay', async () => {
    const h = setupV3();
    h.ai.on('howToSay', () => ({ say: 'Is there a problem with this line?', alts: [] }));
    await h.start();
    await goTo(h, 35);
    await talk(h, h.engine, '这一行 有 问题 吗');
    await goTo(h, 42);
    const [turn] = turnsOf(h.policy.events);
    expect(turn?.turn).toMatchObject({ text: '这一行 有 问题 吗', lang: 'zh' });
    expect(h.view().lines.find((l) => l.who === 'you')).toMatchObject({ text: '这一行 有 问题 吗', lang: 'zh', stage: 'heard' });
    expect(h.ai.callsOf('howToSay')[0]?.input.zh).toBe('这一行 有 问题 吗');
    expect(h.view().tips).toEqual([expect.objectContaining({ kind: 'howto', better: 'Is there a problem with this line?' })]);
  });

  it('an English turn gets no card', async () => {
    const h = setupV3();
    await h.start();
    await goTo(h, 10);
    await talk(h, h.engine, 'so I would use a hash map');
    await goTo(h, 16);
    expect(h.ai.callsOf('howToSay')).toHaveLength(0);
  });

  it('typed Chinese (the message box, or the help field) goes to howToSay with the Chinese, title and vocabulary', async () => {
    const h = setupV3();
    h.ai.on('howToSay', () => ({ say: 'the left boundary', alts: [] }));
    await h.start();
    await goTo(h, 5);
    h.actions.zhText('左边界');
    h.actions.say('右边界');
    await goTo(h, 6);
    const inputs = h.ai.callsOf('howToSay').map((c) => c.input);
    expect(inputs.map((i) => i.zh)).toEqual(['左边界', '右边界']);
    expect(inputs[0]?.problemTitle).toBe(h.deps.problem.title);
    expect(inputs[0]?.vocabulary.length).toBeGreaterThan(0);
    expect(h.policy.count('turn')).toBe(0);
  });
});
