import type { Services } from '@/contracts';
import { useCloud } from './useCloud';
import type { CloudState } from './useCloud';
import { useOnDeviceModel } from './useOnDeviceModel';
import type { OnDeviceModel } from './useOnDeviceModel';
import { usePython } from './usePython';
import type { PythonState } from './usePython';
import { useSpeechPack } from './useSpeechPack';
import type { SpeechPack } from './useSpeechPack';
import { useZhPack } from './useZhPack';
import type { ZhPack } from './useZhPack';

export interface Readiness {
  model: OnDeviceModel;
  speech: SpeechPack;
  zh: ZhPack;
  python: PythonState;
  cloud: CloudState;
}

/** Everything the "Get ready" checklist shows, probed when Setup opens. */
export function useReadiness(services: Services, online: boolean): Readiness {
  const model = useOnDeviceModel(services);
  return {
    model,
    speech: useSpeechPack(services.speech),
    zh: useZhPack(services.zh, services.readiness, model),
    python: usePython(services.runner),
    cloud: useCloud(services, online),
  };
}

export type { CloudState, CloudStatus } from './useCloud';
export type { OnDeviceModel } from './useOnDeviceModel';
export type { PythonState } from './usePython';
export type { SpeechPack, SpeechStatus } from './useSpeechPack';
export type { ZhPack, ZhStatus } from './useZhPack';
