// Composition root: the only place that constructs services and wires them together.

import { createAiClient, createReadiness } from '@/ai';
import { PROBLEMS } from '@/content';
import { DEFAULT_STYLE } from '@/contracts';
import type {
  AiClient, OnDeviceState, Problem, Report, Services, SessionStore, SessionSummary, Settings, SpeechEngine,
} from '@/contracts';
import { createBackend } from '@/firebase';
import { createRunner } from '@/runner';
import { createSession } from '@/session';
import { buildVocabulary } from '@/session/codeFacts';
import { createMicCheck, createSpeaker, createSpeechInput } from '@/speech';
import { createLocalArchive } from '@/storage';
import { createMeter } from '@/telemetry/meter';
import type { E2EOverrides } from '../../e2e/app/hook';
import { createPersist } from './persist';
import { SETTINGS_KEY, loadSettings } from './settings';

export function toSummary(report: Report): SessionSummary {
  const scores = { clarify: 0, solve: 0, code: 0, verify: 0, communicate: 0 };
  for (const s of report.scores) scores[s.dimension] = s.score;
  // A pasted or generated problem's title was written by the user or for them: it stays on this
  // device. Only built-in problems sync their real title.
  const fromBank = PROBLEMS.some((p) => p.id === report.problemId);
  return {
    id: report.id,
    problemId: fromBank ? report.problemId : 'own-problem',
    problemTitle: fromBank ? report.problemTitle : 'Your own problem',
    startedAt: report.startedAt,
    durationSec: report.durationSec,
    scores,
    hintsUsed: report.hintsUsed,
    hybrid: {
      onDevice: report.hybrid.onDevice,
      cloud: report.hybrid.cloud,
      avgOnDeviceMs: report.hybrid.avgOnDeviceMs,
    },
    source: report.source,
  };
}

/** `overrides`: the end-to-end test hook (development builds only, `?e2e`); it also keeps Firebase off. */
export function createServices(overrides?: E2EOverrides): Services {
  // ---- settings ---------------------------------------------------------------------------
  let settings = loadSettings();
  const settingsListeners = new Set<(s: Settings) => void>();

  // ---- online -----------------------------------------------------------------------------
  let isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
  const onlineListeners = new Set<(online: boolean) => void>();
  const setOnline = (value: boolean) => {
    if (value === isOnline) return;
    isOnline = value;
    for (const cb of [...onlineListeners]) cb(value);
  };
  window.addEventListener('online', () => setOnline(true));
  window.addEventListener('offline', () => setOnline(false));
  const online = () => isOnline;

  // ---- backend, telemetry, storage --------------------------------------------------------
  const backend = createBackend();
  let backendReady = false;
  if (!overrides) {
    try {
      backend.init();
      backendReady = true;
    } catch (err) {
      // readiness.cloud() then answers false: Setup's "Connection to Gemini" row is red and Start waits.
      console.error('[services] Firebase failed to initialise', err);
    }
  }
  const meter = createMeter();
  const archive = createLocalArchive();

  // ---- AI ---------------------------------------------------------------------------------
  let onDeviceState: OnDeviceState = 'LanguageModel' in self ? 'not_responding' : 'unsupported';
  const onDeviceListeners = new Set<(state: OnDeviceState) => void>();
  const setOnDevice = (state: OnDeviceState) => {
    if (state === onDeviceState) return;
    onDeviceState = state;
    for (const cb of [...onDeviceListeners]) cb(state);
  };
  let sessionClock: () => number = () => 0;
  const getAi = () => {
    if (!backendReady) throw new Error('Firebase is not initialised');
    return backend.ai();
  };
  const ai: AiClient = overrides?.ai ?? createAiClient({
    getAi,
    routing: () => backend.routing(),
    meter,
    online,
    sessionClock: () => sessionClock(),
  });
  // The Setup screen's cloud check must not spend model quota (the free tier allows very few
  // requests a day on some models), so it asks Firebase for an App Check token instead.
  const readiness = overrides?.readiness ?? {
    ...createReadiness({ getAi, routing: () => backend.routing(), online }),
    cloud: () => (backendReady && online() ? backend.cloudReachable() : Promise.resolve(false)),
  };

  // ---- devices ----------------------------------------------------------------------------
  const speech = createSpeechInput();
  const speaker = createSpeaker({ ai, online, meter, sessionClock: () => sessionClock() });
  const runner = createRunner();

  const refreshOnDevice = async (): Promise<OnDeviceState> => {
    try {
      setOnDevice(await readiness.onDevice());
    } catch {
      setOnDevice('not_responding');
    }
    return onDeviceState;
  };

  // ---- startup work that must not block the first paint -----------------------------------
  void refreshOnDevice().then((state) => {
    if (state === 'available') void ai.warmUp();
  });
  if (backendReady) {
    void backend.signInAnonymously();
    void backend.refreshRouting();
  }

  const persist = createPersist({
    saveLocal: (record) => archive.saveSession(record),
    saveSummary: (summary) => backend.saveSummary(summary),
    summarize: toSummary,
    backendReady: () => backendReady,
  });

  return {
    backend, archive, meter, ai, readiness, speaker, runner,
    problems: PROBLEMS,

    online,
    onOnline(cb) {
      onlineListeners.add(cb);
      return () => { onlineListeners.delete(cb); };
    },

    settings: () => settings,
    updateSettings(patch) {
      settings = { ...settings, ...patch };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      } catch {
        // Storage can be full or blocked; the setting still applies for this visit.
      }
      for (const cb of [...settingsListeners]) cb(settings);
    },
    onSettings(cb) {
      settingsListeners.add(cb);
      return () => { settingsListeners.delete(cb); };
    },

    onDevice: () => onDeviceState,
    refreshOnDevice,
    onOnDevice(cb) {
      onDeviceListeners.add(cb);
      return () => { onDeviceListeners.delete(cb); };
    },

    // Words of the problem picked last (or none): hearing gets the same vocabulary as in the room.
    createMicCheck: () => {
      if (overrides) return overrides.createMicCheck();
      const problem = PROBLEMS.find((p) => p.id === settings.lastProblemId);
      return createMicCheck({ ai, vocabulary: problem ? buildVocabulary(problem, '') : [] });
    },

    createSession(problem: Problem, engine: SpeechEngine, opts?: { debug?: boolean }): SessionStore {
      meter.reset();
      const session = createSession({
        problem, style: DEFAULT_STYLE, ai, speech, speaker, runner, meter,
        routing: () => backend.routing(),
        online,
        speechEngine: engine,
        persist,
        debug: opts?.debug ?? false,
      });
      sessionClock = () => session.getState().elapsedSec;
      overrides?.onSession(session);
      return session;
    },
  };
}
