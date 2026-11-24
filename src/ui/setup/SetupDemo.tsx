import { useMemo, useState } from 'react';
import { ServicesProvider } from '@/app/context';
import { PROBLEMS } from '@/content';
import type { InterviewMode, OnDeviceState, RunnerStatus, SpeechAvailability } from '@/contracts';
import { fakeServices, makeProblem } from './fakeServices';
import type { FakeOptions } from './fakeServices';
import { SetupScreen } from './index';

const MODEL_STATES: readonly OnDeviceState[] = ['available', 'downloadable', 'downloading', 'not_responding', 'unavailable', 'unsupported'];
const MODES: readonly InterviewMode[] = ['hybrid', 'private'];
const RUNNER_STATES: readonly RunnerStatus[] = ['ready', 'loading', 'error'];
const SPEECH: Record<string, SpeechAvailability> = {
  ready: { supported: true, onDevice: 'available' },
  installable: { supported: true, onDevice: 'downloadable' },
  online: { supported: true, onDevice: 'unavailable' },
  none: { supported: false, onDevice: 'unavailable' },
};

function oneOf<T extends string, F extends T | null>(value: string | null, allowed: readonly T[], fallback: F): T | F {
  return allowed.find((item) => item === value) ?? fallback;
}

/**
 * Scene from the address bar, so each state of the screen can be opened (and screenshot) directly:
 * `model` (an OnDeviceState), `python` (ready | loading | error), `speech` (ready | installable |
 * online | none), `mode` (hybrid | private), `audio` (an OnDeviceState: can Nano take audio), and the
 * flags `offline`, `clouddown`, `consent`, `own`, `picked`, `demo`.
 */
function sceneFromUrl(): FakeOptions {
  const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
  const python = oneOf(params.get('python'), RUNNER_STATES, 'ready');
  const bank = PROBLEMS.length > 0 ? [...PROBLEMS] : [makeProblem()];
  return {
    onDevice: oneOf(params.get('model'), MODEL_STATES, 'available'),
    onDeviceAudio: oneOf(params.get('audio'), MODEL_STATES, 'available'),
    online: !params.has('offline'),
    cloud: !params.has('clouddown'),
    runnerStatus: python,
    runnerError: python === 'error' ? 'The Python files could not be downloaded' : null,
    speech: SPEECH[params.get('speech') ?? 'ready'] ?? SPEECH.ready,
    problems: bank,
    ownProblems: params.has('own')
      ? [makeProblem({ id: 'own-count-islands', title: 'Count Islands', difficulty: 'medium', topics: ['graphs', 'grid'], source: 'pasted' })]
      : [],
    settings: {
      cloudModeAccepted: params.has('consent'),
      interviewMode: oneOf(params.get('mode'), MODES, null),
      debug: params.has('demo'),
      lastProblemId: params.has('picked') ? bank[0]?.id ?? null : null,
    },
  };
}

/**
 * Manual review of the Setup screen without Firebase, a model or a network: fake services in the
 * state the address bar asks for. Nothing here is used by the app itself.
 */
export function SetupDemo() {
  const { services } = useMemo(() => fakeServices(sceneFromUrl()), []);
  const [started, setStarted] = useState<string | null>(null);
  return (
    <ServicesProvider services={services}>
      <SetupScreen
        onStart={(problem, style, opts) => setStarted(`Start: ${problem.title} · ${style.format} · ${style.strictness}${opts.debug ? ' · demo mode' : ''}`)}
        onHistory={() => setStarted('History')}
      />
      {started && <p className="sr-only" role="status" data-testid="setup-demo-last">{started}</p>}
    </ServicesProvider>
  );
}
