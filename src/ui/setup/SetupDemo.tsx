import { useMemo, useState } from 'react';
import { ServicesProvider } from '@/app/context';
import { PROBLEMS } from '@/content';
import type { OnDeviceState, RunnerStatus, SpeechEngine } from '@/contracts';
import type { PermissionAnswer } from '@/ui/components/permissions';
import { fakeServices, makeProblem } from './fakeServices';
import type { FakeOptions } from './fakeServices';
import { SetupScreen } from './index';
import { DeviceAccessProvider } from './readiness/access';

const MODEL_STATES: readonly OnDeviceState[] = ['available', 'downloadable', 'downloading', 'not_responding', 'unavailable', 'unsupported'];
const RUNNER_STATES: readonly RunnerStatus[] = ['ready', 'loading', 'error'];
const PERMISSIONS: readonly PermissionAnswer[] = ['granted', 'prompt', 'denied'];
const WHISPER = ['ready', 'cpu', 'down', 'blocked'] as const;

function oneOf<T extends string, F extends T | null>(value: string | null, allowed: readonly T[], fallback: F): T | F {
  return allowed.find((item) => item === value) ?? fallback;
}

/**
 * Scene from the address bar, so each state of the screen can be opened (and screenshot) directly:
 * `model` and `audio` (an OnDeviceState), `python` (ready | loading | error), `mic` (granted |
 * prompt | denied), `engine` (whisper | nano | none), `whisper` (ready | cpu | down | blocked), and
 * the flags `offline`, `clouddown`, `own`, `picked`.
 */
function sceneFromUrl(): FakeOptions {
  const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
  const python = oneOf(params.get('python'), RUNNER_STATES, 'ready');
  const whisper = oneOf(params.get('whisper'), WHISPER, 'ready');
  const engine = params.get('engine');
  const bank = PROBLEMS.length > 0 ? [...PROBLEMS] : [makeProblem()];
  return {
    onDevice: oneOf(params.get('model'), MODEL_STATES, 'available'),
    onDeviceAudio: oneOf(params.get('audio'), MODEL_STATES, 'available'),
    speechServer: whisper === 'ready' || whisper === 'cpu' ? { model: 'large-v3-turbo', device: whisper === 'cpu' ? 'cpu' : 'cuda' } : null,
    permissions: {
      microphone: oneOf(params.get('mic'), PERMISSIONS, 'granted'),
      'loopback-network': whisper === 'blocked' ? 'denied' : 'granted',
    },
    online: !params.has('offline'),
    cloud: !params.has('clouddown'),
    runnerStatus: python,
    runnerError: python === 'error' ? 'The Python files could not be downloaded' : null,
    problems: bank,
    ownProblems: params.has('own')
      ? [makeProblem({ id: 'own-count-islands', title: 'Count Islands', difficulty: 'medium', topics: ['graphs', 'grid'], source: 'pasted' })]
      : [],
    settings: {
      speechEngine: engine === 'whisper' || engine === 'nano' ? engine : null,
      lastProblemId: params.has('picked') ? bank[0]?.id ?? null : null,
    },
  };
}

/**
 * Manual review of the Setup screen without Firebase, a model or a network (dev only): fake
 * services in the state the address bar asks for. Nothing here is used by the app itself.
 */
export function SetupDemo() {
  const { services, controls } = useMemo(() => fakeServices(sceneFromUrl()), []);
  const [started, setStarted] = useState<string | null>(null);
  const start = (title: string, engine: SpeechEngine) => {
    setStarted(`Start: ${title} · ${engine}`);
    return Promise.resolve();
  };
  return (
    <ServicesProvider services={services}>
      <DeviceAccessProvider access={controls.access}>
        <SetupScreen onStart={(problem, engine) => start(problem.title, engine)} onHistory={() => setStarted('History')} />
      </DeviceAccessProvider>
      {started && <p className="sr-only" role="status" data-testid="setup-demo-last">{started}</p>}
    </ServicesProvider>
  );
}
