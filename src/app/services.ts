// Composition root: the only place that constructs services and wires them together.

import { createAiClient, createReadiness } from '@/ai';
import { createFakeAiClient } from '@/ai/fake';
import { PROBLEMS } from '@/content';
import { DEFAULT_SETTINGS } from '@/contracts';
import type {
  AiClient, InterviewerStyle, OnDeviceState, Problem, Report, Services, SessionStore,
  SessionSummary, Settings,
} from '@/contracts';
import { createBackend } from '@/firebase';
import { createRunner } from '@/runner';
import { createSession } from '@/session';
import { buildVocabulary } from '@/session/codeFacts';
import { createMicCheck, createSpeaker, createSpeechInput, createZhHelp } from '@/speech';
import { createLocalArchive } from '@/storage';
import { createMeter } from '@/telemetry/meter';
import { createPersist } from './persist';

const SETTINGS_KEY = 'speakthrough.settings.v1';
/**
 * `?fake=1` keeps what it changes apart: a mode chosen (or defaulted) in the demo must never become
 * a choice, or a cloud-mode consent, of the real app on the same browser.
 */
const DEMO_SETTINGS_KEY = 'speakthrough.settings.v1.demo';

function readSaved(key: string): Partial<Settings> {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) as Partial<Settings> : {};
  } catch {
    return {};
  }
}

function loadSettings(demo: boolean): Settings {
  const saved: Partial<Settings> & { interviewMode?: unknown } = {
    ...readSaved(SETTINGS_KEY), ...(demo ? readSaved(DEMO_SETTINGS_KEY) : {}),
  };
  // Wave 11: Private mode is gone and the mode is no longer a setting. A value stored by an earlier
  // version ('hybrid' or 'private') is dropped here, so it is not written back with the next save.
  delete saved.interviewMode;
  const settings: Settings = { ...DEFAULT_SETTINGS, ...saved, style: { ...DEFAULT_SETTINGS.style, ...saved.style } };
  // The rule-only demo sends none of the interview anywhere (no model call, no synced summary) and
  // has no model: the brain misses at once and layer 1 answers. It never asks for the cloud-mode
  // agreement, because there is nothing to agree to.
  if (demo) return { ...settings, cloudModeAccepted: true };
  return settings;
}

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

/**
 * The model interviewer is the default in the browser (the owner, 2026-11-26). The rule interviewer
 * is kept only for the rule-only fake AI of the end-to-end tests (`?fake=1`, no cloud model) and
 * behind `?interviewer=rules`.
 */
function leadFromUrl(): 'lead' | null {
  try {
    const search = globalThis.location?.search;
    if (typeof search !== 'string') return null;
    const params = new URLSearchParams(search);
    if (params.get('interviewer') === 'rules' || params.has('fake')) return null;
    return 'lead';
  } catch {
    return null;
  }
}

export interface CreateServicesOptions {
  /** Rule-only AI client: no model calls at all. For demos without a network and for E2E tests. */
  fakeAi?: boolean;
  /**
   * Behave as a machine without an on-device model (the judges' likely setup): the model state is
   * reported as 'unsupported' and every task goes to the cloud once the user accepts cloud mode.
   */
  simulateNoOnDevice?: boolean;
  /**
   * The `?evals` page: the brain's cloud column is measured whatever mode Setup has (the evals send
   * only the labelled cases, never the user's words).
   */
  evals?: boolean;
  /**
   * 'lead' = the model interviewer (src/session/lead). Default: the page's `?interviewer=lead`;
   * without it the rule policy runs, as before.
   */
  interviewer?: 'lead' | null;
}

export function createServices(options: CreateServicesOptions = {}): Services {
  const interviewer = options.interviewer !== undefined ? options.interviewer : leadFromUrl();
  // ---- settings ---------------------------------------------------------------------------
  const demo = options.fakeAi === true;
  let settings = loadSettings(demo);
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
  try {
    backend.init();
    backendReady = true;
  } catch (err) {
    // The app still works on-device; cloud features report themselves unavailable.
    console.error('[services] Firebase failed to initialise', err);
  }
  const meter = createMeter();
  const archive = createLocalArchive();

  // ---- AI ---------------------------------------------------------------------------------
  const noOnDevice = options.simulateNoOnDevice === true;
  let onDeviceState: OnDeviceState = !noOnDevice && 'LanguageModel' in self ? 'not_responding' : 'unsupported';
  const onDeviceListeners = new Set<(state: OnDeviceState) => void>();
  const setOnDevice = (state: OnDeviceState) => {
    if (state === onDeviceState) return;
    onDeviceState = state;
    for (const cb of [...onDeviceListeners]) cb(state);
  };
  // v0.3: can Nano take audio (hearTurn, Chinese hold)? Probed after the model probe.
  let onDeviceAudioState: OnDeviceState = 'unavailable';
  // Wave 12b: the local speech server (Whisper on this computer's GPU) hears turns too, also where
  // Nano cannot take audio. Probed at start (only on a page served from this computer).
  let speechServerUp = false;
  let sessionClock: () => number = () => 0;
  const getAi = () => {
    if (!backendReady) throw new Error('Firebase is not initialised');
    return backend.ai();
  };
  // Private data may reach the cloud only when this machine has no on-device model AND the user
  // agreed to cloud mode on Setup. With a working on-device model it never does.
  const cloudAllowedForPrivate = () => onDeviceState !== 'available' && settings.cloudModeAccepted;
  const realAi: AiClient = options.fakeAi
    ? createFakeAiClient({ meter, sessionClock: () => sessionClock() })
    : createAiClient({
      getAi,
      routing: () => backend.routing(),
      meter,
      online,
      cloudAllowedForPrivate,
      // The evals page measures the device leg whatever the routing says.
      deviceBrainAllowed: () => options.evals === true,
      sessionClock: () => sessionClock(),
    });
  // Simulation only: skip the on-device model on every call. The privacy clamp still applies,
  // so nothing private reaches the cloud until cloud mode is accepted.
  const ai: AiClient = noOnDevice && !options.fakeAi
    ? {
      run: (task, input, opts) => realAi.run(task, input, { ...opts, forceCloud: true }),
      speakStream: (text, opts) => realAi.speakStream(text, opts),
      warmUp: () => Promise.resolve(),
    }
    : realAi;
  // The Setup screen's cloud check must not spend model quota (the free tier allows very few
  // requests a day on some models), so it asks Firebase for an App Check token instead.
  const readiness = {
    ...createReadiness({ getAi, routing: () => backend.routing(), online }),
    cloud: () => (backendReady && online() ? backend.cloudReachable() : Promise.resolve(false)),
  };

  // ---- devices ----------------------------------------------------------------------------
  const speech = createSpeechInput();
  const speaker = createSpeaker({ ai, online, meter, sessionClock: () => sessionClock() });
  const zh = createZhHelp();
  const runner = createRunner();
  speaker.setMuted(settings.voiceMuted);
  speaker.setVoice(settings.voice);

  const refreshOnDevice = async (): Promise<OnDeviceState> => {
    if (noOnDevice) return onDeviceState;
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
    if (state === 'available') {
      // The rule-only client has no audio model to hear with: the draft stands, Chinese uses the Translator.
      if (!options.fakeAi) void readiness.onDeviceAudio().then((audio) => { onDeviceAudioState = audio; }, () => {});
    }
  });
  if (!options.fakeAi && readiness.speechServer) {
    void readiness.speechServer().then((health) => { speechServerUp = health !== null; }, () => {});
  }
  if (backendReady) {
    void backend.signInAnonymously();
    void backend.refreshRouting();
  }

  const persist = createPersist({
    saveLocal: (record) => archive.saveSession(record),
    saveSummary: (summary) => backend.saveSummary(summary),
    summarize: toSummary,
    backendReady: () => backendReady,
    demo,
  });

  return {
    backend, archive, meter, ai, readiness, speech, speaker, zh, runner,
    problems: PROBLEMS,

    online,
    onOnline(cb) {
      onlineListeners.add(cb);
      return () => { onlineListeners.delete(cb); };
    },

    settings: () => settings,
    updateSettings(patch) {
      settings = { ...settings, ...patch, style: { ...settings.style, ...patch.style } };
      try {
        localStorage.setItem(demo ? DEMO_SETTINGS_KEY : SETTINGS_KEY, JSON.stringify(settings));
      } catch {
        // Storage can be full or blocked; the setting still applies for this visit.
      }
      speaker.setMuted(settings.voiceMuted);
      speaker.setVoice(settings.voice);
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
      const problem = PROBLEMS.find((p) => p.id === settings.lastProblemId);
      return createMicCheck({ ai, vocabulary: problem ? buildVocabulary(problem, '') : [] });
    },

    createSession(problem: Problem, style: InterviewerStyle, opts?: { debug?: boolean }): SessionStore {
      meter.reset();
      const session = createSession({
        problem, style, ai, speech, speaker, zh, runner, meter,
        routing: () => backend.routing(),
        online,
        onDevice: onDeviceState,
        persist,
        debug: opts?.debug ?? settings.debug,
        headphones: settings.headphones,
        // The rule-only client sends nothing anywhere, so it is never cloud mode.
        cloudMode: !options.fakeAi && cloudAllowedForPrivate(),
        voiceMuted: settings.voiceMuted,
        // v0.3 always (the room never starts on the iteration-1 path), and one mode (wave 11). The
        // rule-only client has no brain engine: the v0.3 path then runs on layer 1.
        interviewMode: 'hybrid',
        interviewer,
        // Hearing works when either on-device engine can hear: the local server or Gemini Nano.
        onDeviceAudio: speechServerUp ? 'available' : onDeviceAudioState,
      });
      sessionClock = () => session.getState().elapsedSec;
      return session;
    },
  };
}
