// Acceptance 3 (speech part): the Chinese hold keeps the Chinese and the audio; the Translator is
// optional. Plus warmUp() and readiness.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZhHelp, ZhReadiness } from '@/contracts';
import type { SharedCapture } from './capture/shared';
import { FakeClock, flushMicrotasks } from './testing/fakeClock';
import { FakeRecognition } from './testing/fakeRecognition';
import { FakeDetectorApi, FakeTranslatorApi } from './testing/fakeTranslation';
import { ZH_MESSAGES, createZhHelpWith } from './zhHelp';

let clock: FakeClock;
let translator: FakeTranslatorApi;
let shared: FakeShared;

class FakeShared implements SharedCapture {
  liveTrack = { readyState: 'live' } as MediaStreamTrack;
  clips: [number, number][] = [];
  blob: Blob | null = new Blob([new Uint8Array(44)], { type: 'audio/wav' });
  track = (): MediaStreamTrack | null => this.liveTrack;
  clip = (from: number, to: number): Promise<Blob | null> => {
    this.clips.push([from, to]);
    return Promise.resolve(this.blob);
  };
}

function make(withCapture = true): ZhHelp {
  return createZhHelpWith({
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    translator: () => translator as unknown as TranslatorStatic,
    detector: () => new FakeDetectorApi() as unknown as LanguageDetectorStatic,
    capture: () => (withCapture ? shared : null),
  });
}

/** Key down at `at`, the recogniser starts, it hears `text`, key up `holdMs` later. */
async function holdAndRelease(zh: ZhHelp, text: string, holdMs = 2000): Promise<ReturnType<ZhHelp['endHold']>> {
  const begun = zh.begin(() => {});
  const rec = FakeRecognition.last;
  rec.fireStart();
  await begun;
  if (text) rec.fireResult({ text, final: true, confidence: 0.9 });
  clock.advance(holdMs);
  const ended = zh.endHold();
  rec.fireEnd();
  return ended;
}

beforeEach(() => {
  clock = new FakeClock();
  translator = new FakeTranslatorApi();
  shared = new FakeShared();
  FakeRecognition.reset();
  vi.stubGlobal('SpeechRecognition', FakeRecognition);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('A3 (speech part): endHold never drops the Chinese', () => {
  it('A3 (speech part): endHold with a missing translator returns the Chinese and the clip', async () => {
    translator.state = 'downloadable';
    const zh = make();
    clock.advance(5000);
    const hold = await holdAndRelease(zh, '这一行的语法是不是有问题', 2500);
    expect(hold).toEqual({ zh: '这一行的语法是不是有问题', en: null, clip: shared.blob, durationMs: 2500 });
    // The clip is exactly the held span on the interview's clock.
    expect(shared.clips).toEqual([[5000, 7500]]);
    // No silent download from a key press.
    expect(translator.createCalls).toHaveLength(0);
  });

  it('A3 (speech part): no Translator API at all: still the Chinese and the clip', async () => {
    const zh = createZhHelpWith({
      now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
      translator: () => null, detector: () => null, capture: () => shared,
    });
    const hold = await holdAndRelease(zh, '你好');
    expect(hold).toMatchObject({ zh: '你好', en: null, clip: shared.blob });
  });

  it('A3 (speech part): a Translator still downloading gives en null at once, not a wait', async () => {
    translator.state = 'downloadable';
    const zh = make();
    translator.create = () => new Promise<Translator>(() => {}); // the download never finishes here
    zh.warmUp();
    expect(zh.readiness()).toEqual({ state: 'downloading', fraction: 0 });
    const hold = await holdAndRelease(zh, '滑动窗口');
    expect(hold).toMatchObject({ zh: '滑动窗口', en: null });
  });

  it('A3 (speech part): with the Translator ready the hold carries its English too', async () => {
    const zh = make();
    zh.warmUp();
    await flushMicrotasks();
    expect(zh.readiness()).toEqual({ state: 'ready' });
    const hold = await holdAndRelease(zh, '我想先跑一下');
    expect(hold).toMatchObject({ zh: '我想先跑一下', en: 'EN[我想先跑一下]' });
  });

  it('A3 (speech part): heard nothing but audio was captured: zh is empty, the clip is kept', async () => {
    const zh = make();
    const hold = await holdAndRelease(zh, '');
    expect(hold).toMatchObject({ zh: '', en: null, clip: shared.blob });
  });

  it('A3 (speech part): the zh recogniser listens on the interview track', async () => {
    const zh = make();
    void zh.begin(() => {});
    expect(FakeRecognition.last.startTracks).toEqual([shared.liveTrack]);
    expect(FakeRecognition.last).toMatchObject({ lang: 'zh-CN', processLocally: true });
  });

  it('without a live capture: the recogniser opens its own microphone and clip is null', async () => {
    const zh = make(false);
    const hold = await holdAndRelease(zh, '你好');
    expect(FakeRecognition.last.startTracks).toEqual([undefined]);
    expect(hold).toMatchObject({ zh: '你好', clip: null });
  });

  it('nothing heard and no audio: null; a recogniser failure with no audio still says why', async () => {
    const zh = make(false);
    expect(await holdAndRelease(zh, '')).toBeNull();

    const begun = zh.begin(() => {});
    const rec = FakeRecognition.last;
    rec.fireStart();
    await begun;
    rec.fireError('audio-capture');
    rec.fireEnd();
    await expect(zh.endHold()).rejects.toThrow(ZH_MESSAGES.noMic);
  });

  it('uses cmn-Hans-CN when Chrome reports only that tag', async () => {
    vi.spyOn(FakeRecognition, 'available').mockImplementation(async (options) =>
      (options.langs[0] === 'cmn-Hans-CN' ? 'available' : 'unavailable'));
    const zh = make();
    expect((await zh.availability()).speech).toBe('available');
    void zh.begin(() => {});
    expect(FakeRecognition.last.lang).toBe('cmn-Hans-CN');
  });
});

describe('Chinese help: warmUp and readiness', () => {
  it('zh readiness transitions: idle → downloading (progress) → ready, reported to listeners', async () => {
    translator.state = 'downloadable';
    translator.progress = [0.25, 0.5, 1];
    const zh = make();
    const seen: ZhReadiness[] = [];
    zh.onReadiness((r) => { seen.push(r); });
    expect(zh.readiness()).toEqual({ state: 'idle' });
    zh.warmUp();
    await flushMicrotasks();
    expect(seen).toEqual([
      { state: 'downloading', fraction: 0 },
      { state: 'downloading', fraction: 0.25 },
      { state: 'downloading', fraction: 0.5 },
      { state: 'downloading', fraction: 1 },
      { state: 'ready' },
    ]);
  });

  it('warmUp starts both downloads inside the gesture, once, and never throws', async () => {
    FakeRecognition.availability = 'downloadable';
    const zh = make();
    zh.warmUp();
    // Synchronously, before anything was awaited.
    expect(FakeRecognition.installCalls).toEqual([{ langs: ['zh-CN'], processLocally: true }]);
    expect(translator.createCalls).toHaveLength(1);
    zh.warmUp();
    await flushMicrotasks();
    zh.warmUp();
    expect(FakeRecognition.installCalls).toHaveLength(1);
    expect(translator.createCalls).toHaveLength(1);

    const broken = createZhHelpWith({
      now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
      recognition: () => { throw new Error('boom'); },
      translator: () => null, detector: () => null, capture: () => null,
    });
    expect(() => { broken.warmUp(); }).not.toThrow();
  });

  it('zh readiness: a failed download is unavailable with a reason, and the next warmUp tries again', async () => {
    translator.state = 'downloadable';
    translator.createError = new Error('NetworkError');
    const zh = make();
    zh.warmUp();
    await flushMicrotasks();
    expect(zh.readiness()).toEqual({ state: 'unavailable', reason: ZH_MESSAGES.translatorFailed });
    translator.createError = null;
    zh.warmUp();
    await flushMicrotasks();
    expect(zh.readiness()).toEqual({ state: 'ready' });
  });

  it('zh readiness: no Translator in this browser is unavailable at once', () => {
    const zh = createZhHelpWith({
      now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
      translator: () => null, detector: () => null, capture: () => null,
    });
    zh.warmUp();
    expect(zh.readiness()).toEqual({ state: 'unavailable', reason: ZH_MESSAGES.noTranslator });
  });

  it('translate() awaits a download started by warmUp instead of failing', async () => {
    translator.state = 'downloadable';
    let finish: (t: Translator) => void = () => {};
    const realCreate = translator.create;
    translator.create = (options) => new Promise<Translator>((resolve) => {
      finish = resolve;
      void realCreate(options).then((t) => { translator.state = 'downloading'; return t; });
    });
    const zh = make();
    zh.warmUp();
    const english = zh.translate('你好');
    await flushMicrotasks();
    finish(await realCreate({ sourceLanguage: 'zh', targetLanguage: 'en' }));
    expect(await english).toBe('EN[你好]');
  });
});
