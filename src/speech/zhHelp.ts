// Hold-key Chinese help: while the key is held a zh-CN recogniser listens on this device; on
// release the Chinese is translated to English by Chrome's on-device Translator.
//
// Nothing here calls a language model. And nothing here may leave the device: the recogniser is
// refused unless it can run with processLocally.
//
// v0.3: the hold listens on the interview's own microphone track (capture/shared.ts) and endHold()
// returns the held audio too, so the session can let Gemini Nano hear it ('zhHold'); the Translator
// stays as the path for machines without Nano audio input, warmed up in the Start click, and the
// Chinese is never dropped because the Translator is missing or still downloading.

import type { PackState, ZhHelp, ZhHelpAvailability, ZhHold, ZhReadiness } from '@/contracts';
import { looksChinese } from './cjk';
import { sharedCapture } from './capture/shared';
import type { SharedCapture } from './capture/shared';
import { getRecognitionCtor, onDeviceSpeechStatus, realTimers, toPackState, withTimeout } from './env';
import { createZhCapture } from './zhCapture';
import type { ZhCaptureEnv } from './zhCapture';
import { ZH_MESSAGES } from './zhMessages';
import { ReadinessStore } from './zhReadiness';

export { ZH_MESSAGES };

export interface ZhEnv extends ZhCaptureEnv {
  translator: () => TranslatorStatic | null;
  detector: () => LanguageDetectorStatic | null;
  /** v0.3: the interview's live capture (track and clips); default: the one SpeechInput published. */
  capture: () => SharedCapture | null;
}

const ZH_LANG = 'zh-CN';
/** Measured: Chrome 158 also lists this tag on-device; used when zh-CN is not available. */
const ZH_ALT_LANG = 'cmn-Hans-CN';
/** endHold() gives the Translator this long; the card shows the Chinese first anyway. */
const HOLD_TRANSLATE_MS = 3000;
const PAIR = { sourceLanguage: 'zh', targetLanguage: 'en' } as const;
const TRANSLATE_TIMEOUT_MS = 10_000;
const DETECT_TIMEOUT_MS = 1500;
const DETECT_CONFIDENCE = 0.5;

/** Calls `fn` now (inside the user gesture) and turns a synchronous throw into a rejection. */
function attempt<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return Promise.resolve(fn());
  } catch (err) {
    return Promise.reject(err instanceof Error ? err : new Error(String(err)));
  }
}

export function createZhHelpWith(overrides: Partial<ZhEnv> = {}): ZhHelp {
  const env: ZhEnv = {
    ...realTimers,
    recognition: getRecognitionCtor,
    translator: () => (globalThis as { Translator?: TranslatorStatic }).Translator ?? null,
    detector: () => (globalThis as { LanguageDetector?: LanguageDetectorStatic }).LanguageDetector ?? null,
    capture: sharedCapture,
    ...overrides,
  };
  const readiness = new ReadinessStore();
  /** The zh tag the recogniser uses: zh-CN unless only cmn-Hans-CN was reported available. */
  let zhLang = ZH_LANG;
  let zhSpeechStatus: PackState | null = null;
  /** The created Translator, once its creation resolved: endHold() never waits for a download. */
  let translatorReady: Translator | null = null;
  let speechWarm: Promise<unknown> | null = null;

  /** One translator for the whole visit: creating it is the slow part. */
  let translator: Promise<Translator> | null = null;
  let detector: Promise<LanguageDetector | null> | null = null;

  // ---- translator ---------------------------------------------------------------------------

  async function translatorStatus(): Promise<ZhHelpAvailability['translator']> {
    const Api = env.translator();
    if (!Api || typeof Api.availability !== 'function') return 'unavailable';
    try {
      return toPackState(await withTimeout(Api.availability(PAIR), 3000, env, 'Translator.availability() did not answer'));
    } catch {
      return 'unavailable';
    }
  }

  const fractionListeners = new Set<(fraction: number) => void>();
  let createSeq = 0;

  function createTranslator(Api: TranslatorStatic, onFraction?: (fraction: number) => void): Promise<Translator> {
    if (onFraction && !translatorReady) fractionListeners.add(onFraction);
    if (translator) return translator;
    if (readiness.get().state !== 'ready') readiness.set({ state: 'downloading', fraction: 0 });
    // The monitor fires synchronously inside create(), before `created` exists.
    const seq = ++createSeq;
    const created = attempt(() => Api.create({
      ...PAIR,
      monitor: (monitor) => {
        monitor.addEventListener('downloadprogress', (event) => {
          // Chrome reports a 0–1 fraction in `loaded`; other shapes report bytes with a total.
          const fraction = event.total > 1 ? event.loaded / event.total : event.loaded;
          if (!Number.isFinite(fraction)) return;
          const clamped = Math.min(1, Math.max(0, fraction));
          if (seq === createSeq) readiness.set({ state: 'downloading', fraction: clamped });
          for (const cb of [...fractionListeners]) cb(clamped);
        });
      },
    }));
    translator = created;
    created.then(
      (instance) => {
        fractionListeners.clear();
        if (translator !== created) return;
        translatorReady = instance;
        readiness.set({ state: 'ready' });
      },
      () => {
        fractionListeners.clear();
        // A failed creation must not be remembered: the next call tries again.
        if (translator !== created) return;
        translator = null;
        readiness.set({ state: 'unavailable', reason: ZH_MESSAGES.translatorFailed });
      },
    );
    return created;
  }

  /** The translator for translate(): only when it is already installed, never a silent download. */
  async function readyTranslator(): Promise<Translator> {
    if (translator) return translator;
    const Api = env.translator();
    if (!Api) throw new Error(ZH_MESSAGES.noTranslator);
    const status = await translatorStatus();
    if (status === 'unavailable') throw new Error(ZH_MESSAGES.translatorUnavailable);
    // 'downloading': a download started in a gesture (warmUp) is under way; create() awaits it.
    if (status === 'downloadable') throw new Error(ZH_MESSAGES.translatorMissing);
    try {
      return await createTranslator(Api);
    } catch (err) {
      throw new Error(ZH_MESSAGES.translatorMissing, { cause: err });
    }
  }

  async function translate(zh: string): Promise<string> {
    const text = zh.trim();
    if (!text) return '';
    const instance = await readyTranslator();
    let english: string;
    try {
      english = await withTimeout(instance.translate(text), TRANSLATE_TIMEOUT_MS, env, 'the translator did not answer');
    } catch (err) {
      throw new Error(ZH_MESSAGES.translateFailed, { cause: err });
    }
    return english.trim();
  }

  // ---- availability and install -------------------------------------------------------------

  async function availability(): Promise<ZhHelpAvailability> {
    const [first, translatorState] = await Promise.all([
      onDeviceSpeechStatus(env.recognition(), ZH_LANG, env),
      translatorStatus(),
    ]);
    let speech = first;
    zhLang = ZH_LANG;
    if (first === 'unavailable') {
      // Chrome 158 lists Mandarin under this tag too (device-measurements.md).
      const alt = await onDeviceSpeechStatus(env.recognition(), ZH_ALT_LANG, env);
      if (alt !== 'unavailable') {
        speech = alt;
        zhLang = ZH_ALT_LANG;
      }
    }
    zhSpeechStatus = speech;
    if (readiness.get().state === 'idle') {
      if (translatorState === 'available') readiness.set({ state: 'ready' });
      else if (translatorState === 'unavailable') {
        readiness.set({ state: 'unavailable', reason: env.translator() ? ZH_MESSAGES.translatorUnavailable : ZH_MESSAGES.noTranslator });
      }
    }
    return { speech, translator: translatorState };
  }

  function install(onProgress?: (fraction: number) => void): Promise<void> {
    let reported = 0;
    let speechDone = false;
    let translatorFraction = 0;
    const report = (): void => {
      // The speech pack reports no progress of its own, so it counts as one fifth when done.
      const fraction = Math.min(1, translatorFraction * 0.8 + (speechDone ? 0.2 : 0));
      if (fraction <= reported) return;
      reported = fraction;
      try { onProgress?.(fraction); } catch (err) { console.error('[speech] progress callback threw', err); }
    };

    // Both downloads are started right here, before anything is awaited: Chrome only allows them
    // inside the user gesture. The translator goes second because creating it uses the gesture up.
    const Rec = env.recognition();
    const Api = env.translator();
    const speech: Promise<void> = !Rec || typeof Rec.install !== 'function'
      ? Promise.reject(new Error(ZH_MESSAGES.noSpeech))
      : attempt(() => Rec.install({ langs: [zhLang], processLocally: true }))
        .then(
          (installed) => {
            if (installed !== true) throw new Error(ZH_MESSAGES.packFailed);
            speechDone = true;
            report();
          },
          (err: unknown) => { throw new Error(ZH_MESSAGES.packFailed, { cause: err }); },
        );
    const translation: Promise<void> = !Api
      ? Promise.reject(new Error(ZH_MESSAGES.noTranslator))
      : createTranslator(Api, (fraction) => { translatorFraction = Math.max(translatorFraction, fraction); report(); })
        .then(
          () => { translatorFraction = 1; report(); },
          (err: unknown) => { throw new Error(ZH_MESSAGES.translatorFailed, { cause: err }); },
        );

    return Promise.allSettled([speech, translation]).then(([speechResult, translatorResult]) => {
      // Both are attempted even when one fails: typed Chinese only needs the translator.
      if (speechResult.status === 'rejected') throw speechResult.reason;
      if (translatorResult.status === 'rejected') throw translatorResult.reason;
    });
  }

  // ---- hold-key capture ---------------------------------------------------------------------

  const capture = createZhCapture({
    ...env,
    track: () => env.capture()?.track() ?? null,
    lang: () => zhLang,
  });
  /** performance.now() of the current hold's key-down. */
  let holdStartedAt: number | null = null;

  async function begin(onInterim: (zh: string) => void): Promise<void> {
    if (!capture.active) holdStartedAt = env.now();
    try {
      await capture.begin(onInterim);
    } catch (err) {
      holdStartedAt = null;
      throw err;
    }
  }

  /** The Translator's English when it is ready now; null while missing or still downloading. */
  async function englishIfReady(zh: string): Promise<string | null> {
    try {
      let instance = translatorReady;
      if (!instance) {
        // A create in flight is a download in flight: do not wait for it here.
        if (translator) return null;
        const Api = env.translator();
        if (!Api || (await translatorStatus()) !== 'available') return null;
        instance = await withTimeout(createTranslator(Api), HOLD_TRANSLATE_MS, env, 'the translator did not open');
      }
      const english = await withTimeout(instance.translate(zh), HOLD_TRANSLATE_MS, env, 'the translator did not answer');
      return english.trim() || null;
    } catch {
      return null;
    }
  }

  async function endHold(): Promise<ZhHold | null> {
    const startedAt = holdStartedAt;
    holdStartedAt = null;
    const endedAt = env.now();
    const shared = env.capture();
    // Cut before the recogniser's tail wait: the ring keeps moving.
    const clipping = startedAt !== null && shared
      ? shared.clip(startedAt, endedAt).catch(() => null)
      : Promise.resolve(null);
    let zh = '';
    let failure: unknown = null;
    try {
      zh = await capture.end();
    } catch (err) {
      failure = err;
    }
    const clip = await clipping;
    if (!zh && !clip) {
      if (failure) throw failure instanceof Error ? failure : new Error(ZH_MESSAGES.speechFailed);
      return null;
    }
    const en = zh ? await englishIfReady(zh) : null;
    return { zh, en, clip, durationMs: startedAt === null ? 0 : Math.max(0, endedAt - startedAt) };
  }

  function warmUp(): void {
    try {
      // Both downloads start here, inside the gesture, before anything is awaited.
      const Rec = env.recognition();
      if (!speechWarm && zhSpeechStatus !== 'available' && Rec && typeof Rec.install === 'function') {
        const installing = attempt(() => Rec.install({ langs: [zhLang], processLocally: true }));
        speechWarm = installing;
        installing.then(
          (ok) => {
            if (ok === true) zhSpeechStatus = 'available';
            else speechWarm = null;
          },
          (err: unknown) => {
            speechWarm = null;
            console.warn('[speech] the Chinese speech pack did not install', err);
          },
        );
      }
      const Api = env.translator();
      if (!Api) {
        readiness.set({ state: 'unavailable', reason: ZH_MESSAGES.noTranslator });
        return;
      }
      if (!translator && !translatorReady) void createTranslator(Api).catch(() => {});
    } catch (err) {
      console.warn('[speech] Chinese help warm-up failed', err);
    }
  }

  async function end(): Promise<{ zh: string; en: string } | null> {
    const zh = await capture.end();
    if (!zh) return null;
    return { zh, en: await translate(zh) };
  }

  // ---- language detection -------------------------------------------------------------------

  function getDetector(): Promise<LanguageDetector | null> {
    if (detector) return detector;
    const Api = env.detector();
    if (!Api) return Promise.resolve(null);
    const created = (async (): Promise<LanguageDetector | null> => {
      try {
        // Only when it is already there: detection must not start a download behind the user's back.
        if (typeof Api.availability === 'function' && (await Api.availability()) !== 'available') return null;
        return await Api.create();
      } catch {
        return null;
      }
    })();
    detector = created;
    void created.then((instance) => { if (!instance && detector === created) detector = null; });
    return created;
  }

  async function isChinese(text: string): Promise<boolean> {
    const sample = text.trim();
    // Without a single Han character there is nothing the zh→en translator could work with.
    if (!sample || !/\p{Script=Han}/u.test(sample)) return false;
    try {
      const instance = await getDetector();
      if (instance) {
        const results = await withTimeout(instance.detect(sample), DETECT_TIMEOUT_MS, env, 'the language detector did not answer');
        const top = results[0];
        if (top && top.confidence >= DETECT_CONFIDENCE) {
          const lang = top.detectedLanguage.toLowerCase();
          if (lang === 'zh' || lang.startsWith('zh-')) return true;
          if (lang === 'ja' || lang === 'ko') return false;
          // Any other answer is the detector looking at the English around a Chinese phrase:
          // the character count decides.
        }
      }
    } catch {
      // Fall through to the character count.
    }
    return looksChinese(sample);
  }

  return {
    get active() { return capture.active; },
    availability,
    install,
    begin,
    end,
    translate,
    isChinese,
    endHold,
    warmUp,
    readiness: (): ZhReadiness => readiness.get(),
    onReadiness: (cb) => readiness.on(cb),
  };
}
