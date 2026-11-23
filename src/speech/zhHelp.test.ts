import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZhHelp } from '@/contracts';
import { FakeClock, flushMicrotasks } from './testing/fakeClock';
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

/** begin() plus the recogniser's `start` event. */
async function hold(onInterim: (text: string) => void = () => {}): Promise<FakeRecognition> {
  const begun = zh.begin(onInterim);
  const rec = FakeRecognition.last;
  rec.fireStart();
  await begun;
  return rec;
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

describe('zhHelp: hold to speak', () => {
  it('listens with a zh-CN recogniser on this device and reports interim Chinese', async () => {
    const interims: string[] = [];
    expect(zh.active).toBe(false);
    const rec = await hold((t) => { interims.push(t); });
    expect(zh.active).toBe(true);
    expect(rec).toMatchObject({ lang: 'zh-CN', processLocally: true, interimResults: true, startCalls: 1 });

    rec.fireResult({ text: '左边界' });
    rec.fireResult({ text: '左边界只能往右移，', final: true, confidence: 0.9 });
    rec.fireResult({ text: '不能' });
    expect(interims).toEqual(['左边界', '左边界只能往右移，', '左边界只能往右移，不能']);
  });

  it('on release stops, waits for the last final and translates it on this device', async () => {
    const rec = await hold();
    rec.fireResult({ text: '左边界只能往右移，', final: true, confidence: 0.9 });
    rec.fireResult({ text: '不能往回' });

    let result: { zh: string; en: string } | null | undefined;
    void zh.end().then((r) => { result = r; });
    expect(zh.active).toBe(false);
    expect(rec.stopCalls).toBe(1);
    await clock.advanceAsync(300);
    expect(result).toBeUndefined();

    rec.fireResult({ text: '不能往回跳。', final: true, confidence: 0.9 });
    rec.fireEnd();
    await flushMicrotasks();
    expect(result).toEqual({ zh: '左边界只能往右移，不能往回跳。', en: 'EN[左边界只能往右移，不能往回跳。]' });
    expect(translator.translated).toEqual(['左边界只能往右移，不能往回跳。']);
    expect(translator.createCalls).toEqual([{ sourceLanguage: 'zh', targetLanguage: 'en' }]);
    expect(rec.abortCalls).toBe(0);
    expect(clock.timerCount).toBe(0);
  });

  it('gives the recogniser about 800 ms for the last final, then uses the interim words and shuts it down', async () => {
    const rec = await hold();
    rec.fireResult({ text: '滑动窗口' });
    let result: { zh: string; en: string } | null | undefined;
    void zh.end().then((r) => { result = r; });
    await clock.advanceAsync(799);
    expect(result).toBeUndefined();
    await clock.advanceAsync(1);
    expect(result).toEqual({ zh: '滑动窗口', en: 'EN[滑动窗口]' });
    // The English recogniser resumes next; Chrome runs one at a time.
    expect(rec.abortCalls).toBe(1);

    // Whatever the dead recogniser still says is ignored.
    rec.fireResult({ text: '滑动窗口。', final: true });
    rec.fireEnd();
    expect(translator.translated).toHaveLength(1);
  });

  it('returns null when nothing was heard, without calling the translator', async () => {
    const rec = await hold();
    const ended = zh.end();
    rec.fireEnd();
    expect(await ended).toBeNull();
    expect(translator.translated).toHaveLength(0);
    expect(translator.createCalls).toHaveLength(0);
  });

  it('end() without begin() is null', async () => {
    expect(await zh.end()).toBeNull();
  });

  it('stops telling the caller about interim words once the key is up', async () => {
    const interims: string[] = [];
    const rec = await hold((t) => { interims.push(t); });
    rec.fireResult({ text: '你好' });
    const ended = zh.end();
    rec.fireResult({ text: '你好吗' });
    rec.fireResult({ text: '你好吗？', final: true });
    rec.fireEnd();
    expect((await ended)?.zh).toBe('你好吗？');
    expect(interims).toEqual(['你好']);
  });

  it('keeps listening when Chrome ends the session while the key is still held', async () => {
    const interims: string[] = [];
    const first = await hold((t) => { interims.push(t); });
    first.fireResult({ text: '第一句。', final: true });
    first.fireResult({ text: '第二' });
    first.fireEnd();
    clock.advance(120);
    const second = FakeRecognition.last;
    expect(second).not.toBe(first);
    expect(second).toMatchObject({ lang: 'zh-CN', processLocally: true, startCalls: 1 });
    second.fireStart();
    second.fireResult({ text: '第三句。', final: true });
    expect(interims.at(-1)).toBe('第一句。第二第三句。');

    const ended = zh.end();
    second.fireEnd();
    expect((await ended)?.zh).toBe('第一句。第二第三句。');
  });

  it('recovers when the English recogniser, still closing, takes the first session down', async () => {
    const begun = zh.begin(() => {});
    const first = FakeRecognition.last;
    first.fireError('aborted');
    first.fireEnd();
    await clock.advanceAsync(120);
    const second = FakeRecognition.last;
    expect(second).not.toBe(first);
    second.fireStart();
    await begun;
    expect(zh.active).toBe(true);
  });

  it('gives up reopening after a few tries', async () => {
    let rec = await hold();
    for (let i = 0; i < 4; i++) {
      rec.fireEnd();
      clock.advance(120);
      expect(FakeRecognition.last).not.toBe(rec);
      rec = FakeRecognition.last;
    }
    rec.fireEnd();
    clock.advance(10_000);
    expect(FakeRecognition.instances).toHaveLength(5);
    expect(await zh.end()).toBeNull();
  });

  it('a key release before the recogniser started cancels cleanly', async () => {
    const begun = zh.begin(() => {});
    const rec = FakeRecognition.last;
    const ended = zh.end();
    await begun;
    rec.fireEnd();
    expect(await ended).toBeNull();
    expect(zh.active).toBe(false);
    expect(clock.timerCount).toBe(0);
  });

  it('a repeated begin() while held keeps the same capture', async () => {
    const rec = await hold();
    const later: string[] = [];
    await zh.begin((t) => { later.push(t); });
    expect(FakeRecognition.instances).toHaveLength(1);
    rec.fireResult({ text: '好' });
    expect(later).toEqual(['好']);
  });

  it('joins Chinese without spaces but keeps English words apart', async () => {
    const rec = await hold();
    rec.fireResult({ text: '用 hash', final: true });
    rec.fireResult({ text: 'map 存下标', final: true });
    const ended = zh.end();
    rec.fireEnd();
    expect((await ended)?.zh).toBe('用 hash map 存下标');
  });

  it('a throwing interim callback does not break the capture', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const rec = await hold(() => { throw new Error('ui bug'); });
    rec.fireResult({ text: '你好', final: true });
    const ended = zh.end();
    rec.fireEnd();
    expect((await ended)?.zh).toBe('你好');
  });
});

describe('zhHelp: failures are plain English', () => {
  it('rejects begin() when the browser has no speech recognition', async () => {
    vi.unstubAllGlobals();
    await expect(make().begin(() => {})).rejects.toThrow(ZH_MESSAGES.noSpeech);
    expect(zh.active).toBe(false);
  });

  it('refuses a recogniser that cannot stay on this device', async () => {
    class CloudOnly extends FakeRecognition {
      constructor() {
        super();
        delete (this as { processLocally?: boolean }).processLocally;
      }
    }
    const cloudOnly = make({ recognition: () => CloudOnly as unknown as SpeechRecognitionStatic });
    await expect(cloudOnly.begin(() => {})).rejects.toThrow(ZH_MESSAGES.noSpeech);
    // It was never started: no audio went anywhere.
    expect(FakeRecognition.last.startCalls).toBe(0);
    expect(cloudOnly.active).toBe(false);
  });

  it.each([
    ['not-allowed', ZH_MESSAGES.micBlocked],
    ['language-not-supported', ZH_MESSAGES.packMissing],
    ['service-not-allowed', ZH_MESSAGES.serviceBlocked],
    ['audio-capture', ZH_MESSAGES.noMic],
    ['network', ZH_MESSAGES.speechFailed],
  ] as const)('maps %s before the start to a readable error', async (code, message) => {
    const begun = zh.begin(() => {});
    const rec = FakeRecognition.last;
    rec.fireError(code);
    rec.fireEnd();
    await expect(begun).rejects.toThrow(message);
    expect(zh.active).toBe(false);
    clock.advance(10_000);
    expect(FakeRecognition.instances).toHaveLength(1);
    expect(await zh.end()).toBeNull();
  });

  it('rejects begin() when start() throws', async () => {
    FakeRecognition.startThrows = new Error('InvalidStateError');
    await expect(zh.begin(() => {})).rejects.toThrow('InvalidStateError');
    expect(zh.active).toBe(false);
  });

  it('end() rejects with the reason when the capture failed and nothing was heard', async () => {
    const rec = await hold();
    rec.fireError('audio-capture');
    rec.fireEnd();
    await expect(zh.end()).rejects.toThrow(ZH_MESSAGES.noMic);
  });

  it('end() rejects when the translator is not installed', async () => {
    translator.state = 'downloadable';
    const rec = await hold();
    rec.fireResult({ text: '你好', final: true });
    const ended = zh.end();
    rec.fireEnd();
    await expect(ended).rejects.toThrow(ZH_MESSAGES.translatorMissing);
    // No silent download from a key press.
    expect(translator.createCalls).toHaveLength(0);
  });
});
