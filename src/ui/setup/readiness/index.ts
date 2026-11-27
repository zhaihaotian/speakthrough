import type { Services } from '@/contracts';
import type { DeviceAccess } from './access';
import { useCloud } from './useCloud';
import type { CloudState } from './useCloud';
import { useMicrophone } from './useMicrophone';
import type { Microphone } from './useMicrophone';
import { useNanoAudio } from './useNanoAudio';
import type { NanoAudio } from './useNanoAudio';
import { useOnDeviceModel } from './useOnDeviceModel';
import type { OnDeviceModel } from './useOnDeviceModel';
import { usePython } from './usePython';
import type { PythonState } from './usePython';

export interface Readiness {
  model: OnDeviceModel;
  /** Gemini Nano's audio input: needed only when Nano is the speech engine. */
  audio: NanoAudio;
  mic: Microphone;
  python: PythonState;
  cloud: CloudState;
}

/** Everything the Requirements card shows, probed when Setup opens. */
export function useReadiness(services: Services, online: boolean, access: DeviceAccess): Readiness {
  const model = useOnDeviceModel(services);
  return {
    model,
    audio: useNanoAudio(services.readiness, model.checking ? 'not_responding' : model.state),
    mic: useMicrophone(access),
    python: usePython(services.runner),
    cloud: useCloud(services, online),
  };
}
