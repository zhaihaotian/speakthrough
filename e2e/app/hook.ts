// The end-to-end test hook (`?e2e=1`, development builds only; App.tsx never reaches it in a
// production build). It replaces the parts of the services that need a model, a GPU or a person:
// - the AI client: every task is answered by the Playwright test through `window.__e2eModel`
//   (page.exposeFunction), so the scripted interviewer model lives in the spec;
// - the readiness probes: Gemini Nano, its audio input, Gemini and the speech server are ready;
// - Setup's microphone test: it hears one fixed sentence;
// - the voice: Playwright's Chromium has no speech voices (every utterance fails with
//   'synthesis-failed'), so each line "speaks" for a moment and ends;
// - the session: kept on `window.__speakthroughSession`, so the test speaks through the test API
//   (actions.say).
// Everything else is the real app: the session, the lead policy, the Python runner, the microphone
// (Chrome's fake device, fed silence), the report.

import { AiAbortedError, AiUnavailableError, CLOUD_TASKS } from '@/contracts';
import type {
  AiClient, AiResult, MicCheck, MicCheckResult, Readiness, RunOpts, RunTaskName, SessionStore, Speaker, SpeakerState,
  SpokenInfo, TaskIO, TaskName,
} from '@/contracts';

/** What the test answers for one task: the model's output, or why it failed. */
export type E2EAnswer = { ok: true; value: unknown } | { ok: false; error: string };

/** The handles the test reaches on the page. */
export interface E2EWindow {
  /** Exposed by the test: the scripted model. */
  __e2eModel?: (task: TaskName, input: unknown) => Promise<E2EAnswer>;
  /** The session the room shows, for actions.say. */
  __speakthroughSession?: SessionStore;
}

/** What `createServices` takes from this hook in place of its own parts. */
export interface E2EOverrides {
  ai: AiClient;
  readiness: Readiness;
  createMicCheck(): MicCheck;
  speaker: Speaker;
  onSession(session: SessionStore): void;
}

/** What the mic test hears. */
export const MIC_CHECK_HEARD = 'Testing, one, two, three.';
function page(): E2EWindow {
  return window as unknown as E2EWindow;
}

/** The input as the test can read it: audio is not sent over the bridge. */
function plain(task: TaskName, input: unknown): unknown {
  if (task !== 'hearTurn' || typeof input !== 'object' || input === null) return input;
  const { audio: _audio, ...rest } = input as TaskIO['hearTurn']['in'];
  return rest;
}

function isCloud(task: TaskName): boolean {
  return (CLOUD_TASKS as readonly TaskName[]).includes(task);
}

async function ask(task: TaskName, input: unknown, signal?: AbortSignal): Promise<unknown> {
  const model = page().__e2eModel;
  if (!model) throw new AiUnavailableError(task, 'the e2e model is not exposed on this page');
  if (signal?.aborted) throw new AiAbortedError(task);
  const answer = await model(task, plain(task, input));
  if (signal?.aborted) throw new AiAbortedError(task);
  if (!answer.ok) throw new AiUnavailableError(task, answer.error);
  return answer.value;
}

function scriptedAi(): AiClient {
  return {
    async run<K extends RunTaskName>(task: K, input: TaskIO[K]['in'], opts?: RunOpts): Promise<AiResult<TaskIO[K]['out']>> {
      const started = performance.now();
      const value = await ask(task, input, opts?.signal) as TaskIO[K]['out'];
      const cloud = isCloud(task);
      return {
        value, task, source: cloud ? 'cloud' : 'on_device', latencyMs: Math.round(performance.now() - started),
        ...(cloud ? { model: 'e2e-scripted' } : {}),
      };
    },
    warmUp: () => Promise.resolve(),
    prepareInterview: () => Promise.resolve(),
  };
}

function readyEverywhere(): Readiness {
  return {
    onDevice: () => Promise.resolve('available'),
    onDeviceAudio: () => Promise.resolve('available'),
    downloadOnDevice: (onProgress) => { onProgress(1); return Promise.resolve(); },
    downloadOnDeviceAudio: (onProgress) => { onProgress(1); return Promise.resolve(); },
    cloud: () => Promise.resolve(true),
    speechServer: () => Promise.resolve({ model: 'e2e-scripted', device: null }),
  };
}

/** How long a line "speaks": 40 ms a word, as quick as the test can take it. */
const MS_PER_WORD = 40;

function timedSpeaker(): Speaker {
  let state: SpeakerState = 'idle';
  const listeners = new Set<(s: SpeakerState) => void>();
  let current: { timer: number; resolve: (info: SpokenInfo) => void } | null = null;
  const setState = (next: SpeakerState): void => {
    if (next === state) return;
    state = next;
    for (const cb of [...listeners]) cb(next);
  };
  const cut = (): void => {
    if (!current) return;
    const { timer, resolve } = current;
    current = null;
    window.clearTimeout(timer);
    resolve({ voice: 'browser', interrupted: true });
  };
  return {
    get state() { return state; },
    speak(text) {
      cut();
      const words = text.trim().split(/\s+/).filter(Boolean).length;
      if (words === 0) {
        setState('idle');
        return Promise.resolve({ voice: 'none', interrupted: false });
      }
      setState('speaking');
      return new Promise<SpokenInfo>((resolve) => {
        const timer = window.setTimeout(() => {
          current = null;
          setState('idle');
          resolve({ voice: 'browser', interrupted: false });
        }, words * MS_PER_WORD);
        current = { timer, resolve };
      });
    },
    stop() {
      cut();
      setState('idle');
    },
    unlock() {},
    on(_event, cb) {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
  };
}

function micCheck(): MicCheck {
  let started = false;
  return {
    start: () => { started = true; return Promise.resolve(); },
    stop: (): Promise<MicCheckResult> => Promise.resolve(started
      ? { heard: MIC_CHECK_HEARD, lang: 'en', problem: null }
      : { heard: null, lang: null, problem: 'The test was not started.' }),
    dispose: () => { started = false; },
  };
}

export function e2eOverrides(): E2EOverrides {
  return {
    ai: scriptedAi(),
    readiness: readyEverywhere(),
    createMicCheck: () => micCheck(),
    speaker: timedSpeaker(),
    onSession: (session) => { page().__speakthroughSession = session; },
  };
}
