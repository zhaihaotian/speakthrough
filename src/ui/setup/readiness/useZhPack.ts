import { useCallback, useEffect, useRef, useState } from 'react';
import type { OnDeviceState, Readiness as AiReadiness, ZhHelp, ZhReadiness } from '@/contracts';
import { withDeadline } from '@/ui/components/deadline';
import { useMountedRef } from '@/ui/components/hooks';

export type ZhStatus =
  | 'checking'     // asking whether Gemini Nano takes audio here
  | 'audio'        // Nano takes audio: Chinese is understood on this device, nothing to download
  | 'ready'        // the Translator path is ready
  | 'downloading'  // the Translator path is downloading
  | 'idle'         // the Translator path starts with the first click on Setup
  | 'unavailable';

export interface ZhPack {
  status: ZhStatus;
  /** 0–1 while downloading. */
  fraction: number | null;
  /** Plain-English reason when unavailable. */
  reason: string | null;
  /**
   * Call from any click on Setup: starts the Translator path's downloads inside the user gesture,
   * once, and only on machines where Nano does not take audio. A click on an element marked with
   * ZH_SKIP_ATTR (the model's Download button) is not used: Nano may take audio once it arrives.
   */
  onGesture(target?: EventTarget | null): void;
}

/** The browser answers this in milliseconds when it answers at all. */
export const ZH_CHECK_TIMEOUT_MS = 10000;

type ZhServices = Pick<ZhHelp, 'warmUp' | 'readiness' | 'onReadiness'>;

/** Marks a control whose click must not start the Translator path (the on-device model's Download). */
export const ZH_SKIP_ATTR = 'data-zh-skip';

/** What useZhPack needs to know about the on-device model. */
export interface ZhModelInput {
  state: OnDeviceState;
  downloading: boolean;
}

/** Audio answers that may become 'available' once the on-device model is there. */
const AUDIO_MAY_ARRIVE: ReadonlySet<OnDeviceState> = new Set(['downloadable', 'downloading']);

function skipsWarmUp(target: EventTarget | null | undefined): boolean {
  const el = target as { closest?: (selector: string) => unknown } | null | undefined;
  return typeof el?.closest === 'function' && el.closest(`[${ZH_SKIP_ATTR}]`) !== null;
}

function useZhReadiness(zh: ZhServices): ZhReadiness {
  // State + subscription rather than useSyncExternalStore: readiness() is not promised to return the
  // same object between calls.
  const [value, setValue] = useState<ZhReadiness>(() => zh.readiness());
  useEffect(() => {
    setValue(zh.readiness());
    return zh.onReadiness((next) => setValue(next));
  }, [zh]);
  return value;
}

export function useZhPack(
  zh: ZhServices,
  readiness: Pick<AiReadiness, 'onDeviceAudio'>,
  model: ZhModelInput,
): ZhPack {
  const mounted = useMountedRef();
  const [audio, setAudio] = useState<OnDeviceState | null>(null);
  const translator = useZhReadiness(zh);
  const warmed = useRef(false);

  // Asked when Setup opens and again whenever the on-device model becomes available: Nano may then
  // take audio, and Chinese help needs no download.
  const modelAvailable = model.state === 'available';
  useEffect(() => {
    let live = true;
    withDeadline(readiness.onDeviceAudio(), ZH_CHECK_TIMEOUT_MS, 'The on-device audio check')
      .catch((): OnDeviceState => 'not_responding')
      .then((state) => { if (live && mounted.current) setAudio(state); });
    return () => { live = false; };
  }, [readiness, mounted, modelAvailable]);

  const modelDownloading = model.downloading || model.state === 'downloading';
  const onGesture = useCallback((target?: EventTarget | null) => {
    // Not while the audio check is out: on a machine where Nano hears Chinese nothing needs downloading.
    if (warmed.current || audio === null || audio === 'available') return;
    // Not for the model's Download click, nor while that download runs, when Nano may then take audio.
    if (skipsWarmUp(target)) return;
    if (modelDownloading && AUDIO_MAY_ARRIVE.has(audio)) return;
    warmed.current = true;
    try {
      zh.warmUp();
    } catch {
      // warmUp promises never to throw; a broken one must not break the click it rides on.
    }
  }, [audio, modelDownloading, zh]);

  if (audio === null) return { status: 'checking', fraction: null, reason: null, onGesture };
  if (audio === 'available') return { status: 'audio', fraction: null, reason: null, onGesture };
  switch (translator.state) {
    case 'ready': return { status: 'ready', fraction: null, reason: null, onGesture };
    case 'downloading': return { status: 'downloading', fraction: translator.fraction, reason: null, onGesture };
    case 'unavailable': return { status: 'unavailable', fraction: null, reason: translator.reason, onGesture };
    default: return { status: 'idle', fraction: null, reason: null, onGesture };
  }
}
