import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZhHelp } from '@/contracts';
import { FakeClock } from './testing/fakeClock';
import { FakeRecognition } from './testing/fakeRecognition';
import { FakeDetectorApi, FakeTranslatorApi } from './testing/fakeTranslation';
import { ZH_MESSAGES, createZhHelpWith } from './zhHelp';

let clock: FakeClock;
let translator: FakeTranslatorApi;
let detector: FakeDetectorApi;
let zh: ZhHelp;

function make(overrides: Parameters<typeof createZhHelpWith>[0] = {}): ZhHelp {
  return createZhHelpWith({
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    translator: () => translator as unknown as TranslatorStatic,
    detector: () => detector as unknown as LanguageDetectorStatic,
    ...overrides,
  });
}

beforeEach(() => {
  clock = new FakeClock();
  translator = new FakeTranslatorApi();
  detector = new FakeDetectorApi();
  FakeRecognition.reset();
  vi.stubGlobal('SpeechRecognition', FakeRecognition);
  zh = make();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('zhHelp: availability and install', () => {
  it('reports the zh-CN speech pack and the zh→en translator', async () => {
    FakeRecognition.availability = 'downloadable';
    translator.state = 'downloading';
    expect(await zh.availability()).toEqual({ speech: 'downloadable', translator: 'downloading' });
    expect(FakeRecognition.availableCalls).toEqual([{ langs: ['zh-CN'], processLocally: true }]);
    expect(translator.availabilityCalls).toEqual([{ sourceLanguage: 'zh', targetLanguage: 'en' }]);
  });

  it('reports unavailable when the APIs are missing or fail', async () => {
    vi.unstubAllGlobals();
    expect(await make({ translator: () => null }).availability()).toEqual({ speech: 'unavailable', translator: 'unavailable' });

    vi.stubGlobal('SpeechRecognition', FakeRecognition);
    FakeRecognition.availability = new Error('boom');
    translator.state = new Error('boom');
    expect(await zh.availability()).toEqual({ speech: 'unavailable', translator: 'unavailable' });
  });

  it('starts both downloads inside the user gesture and reports rising progress up to 1', async () => {
    translator.state = 'downloadable';
    translator.progress = [0, 0.25, 0.5, 0.25, 1];
    const seen: number[] = [];
    const done = zh.install((f) => { seen.push(f); });
    // Synchronously, before any await: the gesture is still active.
    expect(FakeRecognition.installCalls).toEqual([{ langs: ['zh-CN'], processLocally: true }]);
    expect(translator.createCalls).toEqual([{ sourceLanguage: 'zh', targetLanguage: 'en' }]);

    await done;
    expect(seen.at(-1)).toBe(1);
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it('keeps the one translator instance it installed', async () => {
    await zh.install();
    expect(await zh.translate('你好')).toBe('EN[你好]');
    expect(await zh.translate('再见')).toBe('EN[再见]');
    expect(translator.createCalls).toHaveLength(1);
  });

  it('rejects in plain English when the browser lacks an API, and still installs the other part', async () => {
    await expect(make({ translator: () => null }).install()).rejects.toThrow(ZH_MESSAGES.noTranslator);
    expect(FakeRecognition.installCalls).toHaveLength(1);

    await expect(make({ recognition: () => null }).install()).rejects.toThrow(ZH_MESSAGES.noSpeech);
    expect(translator.createCalls).toHaveLength(1);
  });

  it('rejects when Chrome cannot install the speech pack or the translator', async () => {
    FakeRecognition.installResult = false;
    await expect(zh.install()).rejects.toThrow(ZH_MESSAGES.packFailed);

    FakeRecognition.installResult = new Error('NotAllowedError');
    await expect(make().install()).rejects.toThrow(ZH_MESSAGES.packFailed);

    FakeRecognition.installResult = true;
    translator.createError = new Error('NotAllowedError');
    const seen: number[] = [];
    await expect(make().install((f) => { seen.push(f); })).rejects.toThrow(ZH_MESSAGES.translatorFailed);
    // The speech pack did install; progress never claims the whole job is done.
    expect(seen.at(-1)).toBeLessThan(1);
  });

  it('tries the translator again after a failed install', async () => {
    translator.createError = new Error('offline');
    await expect(zh.install()).rejects.toThrow(ZH_MESSAGES.translatorFailed);
    translator.createError = null;
    await zh.install();
    expect(translator.createCalls).toHaveLength(2);
  });
});

describe('zhHelp: translate', () => {
  it('translates typed Chinese and trims the result', async () => {
    expect(await zh.translate('  时间复杂度  ')).toBe('EN[时间复杂度]');
  });

  it('returns an empty string for empty input without touching the translator', async () => {
    expect(await zh.translate('   ')).toBe('');
    expect(translator.availabilityCalls).toHaveLength(0);
  });

  it('rejects in plain English when the translator is missing, unavailable or not installed', async () => {
    await expect(make({ translator: () => null }).translate('你好')).rejects.toThrow(ZH_MESSAGES.noTranslator);
    translator.state = 'unavailable';
    await expect(zh.translate('你好')).rejects.toThrow(ZH_MESSAGES.translatorUnavailable);
    translator.state = 'downloadable';
    await expect(zh.translate('你好')).rejects.toThrow(ZH_MESSAGES.translatorMissing);
    translator.state = 'available';
    translator.createError = new Error('boom');
    await expect(zh.translate('你好')).rejects.toThrow(ZH_MESSAGES.translatorMissing);
  });

  it('rejects in plain English when the translation fails or never answers', async () => {
    translator.translateError = new Error('internal');
    await expect(zh.translate('你好')).rejects.toThrow(ZH_MESSAGES.translateFailed);

    translator.translateError = null;
    translator.hang = true;
    const pending = zh.translate('你好');
    const outcome = pending.then(() => 'resolved', (err: Error) => err.message);
    await clock.advanceAsync(10_000);
    expect(await outcome).toBe(ZH_MESSAGES.translateFailed);
  });
});

describe('zhHelp: isChinese', () => {
  it('trusts the language detector when it says Chinese', async () => {
    detector.answer = { detectedLanguage: 'zh-Hant', confidence: 0.8 };
    expect(await zh.isChinese('how do you say 栈 in English, I really do not know this word')).toBe(true);
    expect(detector.detected).toHaveLength(1);
  });

  it('answers false without the detector when there is no Chinese character at all', async () => {
    expect(await zh.isChinese('how do you say stack in English')).toBe(false);
    expect(await zh.isChinese('')).toBe(false);
    expect(detector.createCalls).toBe(0);
  });

  it('says no to Japanese', async () => {
    detector.answer = { detectedLanguage: 'ja', confidence: 0.9 };
    expect(await zh.isChinese('東京都')).toBe(false);
  });

  it('counts characters when the detector only sees the English words in a mixed sentence', async () => {
    detector.answer = { detectedLanguage: 'en', confidence: 0.95 };
    // Mostly Chinese, with English terms in it: Chinese.
    expect(await zh.isChinese('我想用 hash map 来存 index')).toBe(true);
    // An English question about a Chinese phrase: not mostly Chinese.
    expect(await zh.isChinese('how do you say 左边界 in English')).toBe(false);
    expect(await zh.isChinese('a long English sentence with just one 字 somewhere in the middle of it')).toBe(false);
  });

  it('counts characters when the detector is unsure, fails, is missing or is not installed', async () => {
    detector.answer = { detectedLanguage: 'ja', confidence: 0.2 };
    expect(await zh.isChinese('左边界只能往右移')).toBe(true);

    detector.answer = new Error('boom');
    expect(await zh.isChinese('左边界只能往右移')).toBe(true);

    expect(await make({ detector: () => null }).isChinese('左边界只能往右移')).toBe(true);

    const notInstalled = new FakeDetectorApi();
    notInstalled.state = 'downloadable';
    const helper = make({ detector: () => notInstalled as unknown as LanguageDetectorStatic });
    expect(await helper.isChinese('左边界只能往右移')).toBe(true);
    // Detection never starts a download.
    expect(notInstalled.createCalls).toBe(0);
  });

  it('creates the detector once', async () => {
    await zh.isChinese('你好');
    await zh.isChinese('再见');
    expect(detector.createCalls).toBe(1);
  });
});
