// Hold-key Chinese help: while the key is held a zh-CN recogniser listens on this device; on
// release the Chinese is translated to English by Chrome's on-device Translator.
//
// Nothing here calls a language model: Gemini Nano does not accept Chinese input. And nothing
// here may leave the device: the recogniser is refused unless it can run with processLocally.

import type { ZhHelp, ZhHelpAvailability, ZhHold, ZhReadiness } from '@/contracts';
import { looksChinese } from './cjk';
import { getRecognitionCtor, onDeviceSpeechStatus, realTimers, toPackState, withTimeout } from './env';
import { createZhCapture } from './zhCapture';
import type { ZhCaptureEnv } from './zhCapture';
import { ZH_MESSAGES } from './zhMessages';

export { ZH_MESSAGES };

export interface ZhEnv extends ZhCaptureEnv {
  translator: () => TranslatorStatic | null;
  detector: () => LanguageDetectorStatic | null;
}

const ZH_LANG = 'zh-CN';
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
    ...overrides,
  };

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

  function createTranslator(Api: TranslatorStatic, onFraction?: (fraction: number) => void): Promise<Translator> {
    if (translator) return translator;
    const created = attempt(() => Api.create({
      ...PAIR,
      monitor: (monitor) => {
        monitor.addEventListener('downloadprogress', (event) => {
          // Chrome reports a 0–1 fraction in `loaded`; other shapes report bytes with a total.
          const fraction = event.total > 1 ? event.loaded / event.total : event.loaded;
          if (Number.isFinite(fraction)) onFraction?.(Math.min(1, Math.max(0, fraction)));
        });
      },
    }));
    translator = created;
    // A failed creation must not be remembered: the next call tries again.
    created.catch(() => { if (translator === created) translator = null; });
    return created;
  }

  /** The translator for translate(): only when it is already installed, never a silent download. */
  async function readyTranslator(): Promise<Translator> {
    if (translator) return translator;
    const Api = env.translator();
    if (!Api) throw new Error(ZH_MESSAGES.noTranslator);
    const status = await translatorStatus();
    if (status === 'unavailable') throw new Error(ZH_MESSAGES.translatorUnavailable);
    if (status !== 'available') throw new Error(ZH_MESSAGES.translatorMissing);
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
    const [speech, translatorState] = await Promise.all([
      onDeviceSpeechStatus(env.recognition(), ZH_LANG, env),
      translatorStatus(),
    ]);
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
      : attempt(() => Rec.install({ langs: [ZH_LANG], processLocally: true }))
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

  const capture = createZhCapture(env);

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
    begin: (onInterim) => capture.begin(onInterim),
    end,
    translate,
    isChinese,
    // ITER2-STUB(speech): hold audio, warm-up and readiness (docs/briefs/iter2/speech.md).
    endHold: (): Promise<ZhHold | null> => Promise.reject(new Error('zh.endHold is not built yet')),
    warmUp: () => {},
    readiness: (): ZhReadiness => ({ state: 'idle' }),
    onReadiness: () => () => {},
  };
}
