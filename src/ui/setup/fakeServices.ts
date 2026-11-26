// Test double for the whole service bundle, with every state Setup reacts to under the test's
// control. No test-framework imports, so any suite (or a demo page) can use it.

import { AiUnavailableError, DEFAULT_ROUTING, DEFAULT_SETTINGS, EMPTY_METER } from '@/contracts';
import { fakeMicCheck } from './fakeMicCheck';

export { fakeMicCheck } from './fakeMicCheck';
export type { FakeMicCheck } from './fakeMicCheck';
import type {
  AiClient, AiResult, BackendUser, MicCheck, OnDeviceState, Problem, ProblemValidation, RunnerStatus,
  RunOpts, Services, SessionStore, Settings, SpeechAvailability, TaskIO, TaskName, ZhHelpAvailability, ZhReadiness,
} from '@/contracts';

export interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(reason: unknown): void;
}

export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/** Embedded in every hidden string of makeProblem(), so a test can prove none of it was rendered. */
export const HIDDEN_MARK = 'zq-hidden-zq';

export function makeProblem(overrides: Partial<Problem> = {}): Problem {
  const id = overrides.id ?? 'two-sum';
  const tests = Array.from({ length: 8 }, (_, index) => ({
    kind: index === 7 ? 'large' as const : index < 2 ? 'example' as const : 'edge' as const,
    args: [[index, index + 1], index],
    expected: [0, 1],
    label: `${HIDDEN_MARK} test ${index}`,
  }));
  return {
    id,
    title: 'Two Sum',
    difficulty: 'easy',
    topics: ['arrays', 'hash map'],
    source: 'bank',
    statement: 'Given a list of numbers and a target, return the indices of the two numbers that add up to the target.',
    spoken: 'given a list of numbers and a target, find the two numbers that add up to it.',
    examples: [
      { args: [[0, 1], 0], expected: [0, 1], input: 'nums = [0, 1], target = 0', output: '[0, 1]' },
      { args: [[1, 2], 1], expected: [0, 1], input: 'nums = [1, 2], target = 1', output: '[0, 1]' },
    ],
    entry: 'def two_sum(nums: list[int], target: int) -> list[int]',
    functionName: 'two_sum',
    starterCode: 'def two_sum(nums: list[int], target: int) -> list[int]:\n    pass\n',
    compare: 'exact',
    speechPhrases: ['hash map'],
    hidden: {
      constraints: [{ id: 'one-answer', fact: `${HIDDEN_MARK} exactly one answer exists`, keywords: ['answer'] }],
      edgeCases: [{ id: 'dup', label: `${HIDDEN_MARK} duplicates`, keywords: ['duplicate'] }],
      approaches: [
        { id: 'brute', name: `${HIDDEN_MARK} two loops`, summary: `${HIDDEN_MARK} try every pair`, time: 'O(n^2)', space: 'O(1)', tier: 'brute', keywords: ['pair'] },
        { id: 'map', name: `${HIDDEN_MARK} hash lookup`, summary: `${HIDDEN_MARK} remember what was seen`, time: 'O(n)', space: 'O(n)', tier: 'optimal', keywords: ['map'] },
      ],
      referenceSolution: `# ${HIDDEN_MARK}\ndef two_sum(nums, target):\n    return [0, 1]\n`,
      slowSolution: `# ${HIDDEN_MARK}\ndef two_sum(nums, target):\n    return [0, 1]\n`,
      hints: {
        leading: `${HIDDEN_MARK} leading`, narrower: `${HIDDEN_MARK} narrower`,
        technique: `${HIDDEN_MARK} technique`, keyStep: `${HIDDEN_MARK} key step`,
      },
      tests,
      followUps: [{ kind: 'variant', ask: `${HIDDEN_MARK} what if sorted`, goodAnswer: `${HIDDEN_MARK} two pointers` }],
      largeInputSpoken: `${HIDDEN_MARK} 100,000 numbers`,
    },
    ...overrides,
  };
}

export interface FakeOptions {
  /** What the probe (refreshOnDevice) reports. Default 'available'. */
  onDevice?: OnDeviceState;
  /** What services.onDevice() says before the first probe returns. Defaults to `onDevice`. */
  lastKnownOnDevice?: OnDeviceState;
  online?: boolean;
  settings?: Partial<Settings>;
  problems?: Problem[];
  /** Problems already in the local archive. */
  ownProblems?: Problem[];
  speech?: SpeechAvailability;
  zh?: ZhHelpAvailability;
  /** v0.3: can Gemini Nano take audio here. Default 'available'. */
  onDeviceAudio?: OnDeviceState;
  /**
   * Wave 12b: what readiness.speechServer() answers (the local speech server's /health). Absent =
   * the readiness has no such probe, as the fake client.
   */
  speechServer?: { model: string; device: string | null } | null;
  /** v0.3: the Translator path's readiness. Default idle. */
  zhReadiness?: ZhReadiness;
  runnerStatus?: RunnerStatus;
  /** What runner.lastError says (the contract promises it only while the status is 'error'). */
  runnerError?: string | null;
  cloud?: boolean;
  user?: BackendUser | null;
  /**
   * v0.3 wave 4: what speaker.deviceVoice() answers (does this browser have an English voice that
   * runs on the device). Default true; null = it never answers (still checking).
   */
  deviceVoice?: boolean | null;
}

/** Async behaviours a test can replace (assign a new function) to hold, fail or observe a step. */
export interface FakeHandlers {
  refreshOnDevice(): Promise<OnDeviceState>;
  download(onProgress: (fraction: number) => void): Promise<void>;
  cloud(): Promise<boolean>;
  speechAvailability(): Promise<SpeechAvailability>;
  speechInstall(): Promise<boolean>;
  zhAvailability(): Promise<ZhHelpAvailability>;
  zhInstall(onProgress?: (fraction: number) => void): Promise<void>;
  onDeviceAudio(): Promise<OnDeviceState>;
  /** Builds the MicCheck behind services.createMicCheck(). */
  createMicCheck(): MicCheck;
  preload(): Promise<void>;
  generate(input: TaskIO['generateProblem']['in'], opts?: RunOpts): Promise<Problem>;
  validate(problem: Problem): Promise<ProblemValidation>;
  saveProblem(problem: Problem): Promise<void>;
  listProblems(): Promise<Problem[]>;
  deleteProblem(id: string): Promise<void>;
  signInWithGoogle(): Promise<void>;
  signOut(): Promise<void>;
}

export interface FakeCalls {
  updateSettings: Partial<Settings>[];
  refreshOnDevice: number;
  download: number;
  cloud: number;
  speechInstall: number;
  zhInstall: number;
  zhWarmUp: number;
  /** Every MicCheck services.createMicCheck() handed out, in order. */
  micChecks: MicCheck[];
  preload: number;
  warmUp: number;
  generate: TaskIO['generateProblem']['in'][];
  validate: Problem[];
  saved: Problem[];
  deleted: string[];
  signIn: number;
  signOut: number;
}

export interface FakeControls {
  calls: FakeCalls;
  handlers: FakeHandlers;
  /** The local archive's content. */
  archive: Map<string, Problem>;
  setOnline(online: boolean): void;
  /** Changes what the next probe reports (not what the screen already shows). */
  setOnDevice(state: OnDeviceState): void;
  /** The app learned a new state by itself (its start-up probe returned): listeners are told at once. */
  pushOnDevice(state: OnDeviceState): void;
  /** `lastError` is what the runner reports as the reason; it is dropped when the status is not 'error'. */
  setRunnerStatus(status: RunnerStatus, lastError?: string | null): void;
  setSpeech(availability: SpeechAvailability): void;
  setZh(availability: ZhHelpAvailability): void;
  /** The Translator path's readiness changed: listeners are told at once. */
  setZhReadiness(readiness: ZhReadiness): void;
  setCloud(ok: boolean): void;
  setUser(user: BackendUser | null): void;
}

export function fakeServices(options: FakeOptions = {}): { services: Services; controls: FakeControls } {
  let probed: OnDeviceState = options.onDevice ?? 'available';
  let lastKnown: OnDeviceState = options.lastKnownOnDevice ?? probed;
  let online = options.online ?? true;
  let settings: Settings = {
    ...DEFAULT_SETTINGS, ...options.settings, style: { ...DEFAULT_SETTINGS.style, ...options.settings?.style },
  };
  let speech: SpeechAvailability = options.speech ?? { supported: true, onDevice: 'available' };
  let zh: ZhHelpAvailability = options.zh ?? { speech: 'available', translator: 'available' };
  const onDeviceAudio: OnDeviceState = options.onDeviceAudio ?? 'available';
  let zhReadiness: ZhReadiness = options.zhReadiness ?? { state: 'idle' };
  const zhReadinessListeners = new Set<(r: ZhReadiness) => void>();
  let runnerStatus: RunnerStatus = options.runnerStatus ?? 'ready';
  let runnerError: string | null = runnerStatus === 'error' ? options.runnerError ?? null : null;
  let cloudOk = options.cloud ?? true;
  const deviceVoice = options.deviceVoice === undefined ? true : options.deviceVoice;
  let user: BackendUser | null = options.user === undefined ? { uid: 'guest-1', anonymous: true, name: null } : options.user;

  const archive = new Map<string, Problem>((options.ownProblems ?? []).map((p) => [p.id, p]));
  const settingsListeners = new Set<(s: Settings) => void>();
  const onlineListeners = new Set<(online: boolean) => void>();
  const statusListeners = new Set<(status: RunnerStatus) => void>();
  const userListeners = new Set<(user: BackendUser | null) => void>();
  const onDeviceListeners = new Set<(state: OnDeviceState) => void>();

  const setRunnerStatus = (status: RunnerStatus, lastError: string | null = null) => {
    runnerStatus = status;
    runnerError = status === 'error' ? lastError : null;
    for (const cb of [...statusListeners]) cb(status);
  };
  // Like the app: listeners hear about a change, not about every probe.
  const setLastKnown = (state: OnDeviceState) => {
    if (state === lastKnown) return;
    lastKnown = state;
    for (const cb of [...onDeviceListeners]) cb(state);
  };
  const setUser = (next: BackendUser | null) => {
    user = next;
    for (const cb of [...userListeners]) cb(next);
  };

  const calls: FakeCalls = {
    updateSettings: [], refreshOnDevice: 0, download: 0, cloud: 0, speechInstall: 0, zhInstall: 0, zhWarmUp: 0, micChecks: [], preload: 0,
    warmUp: 0, generate: [], validate: [], saved: [], deleted: [], signIn: 0, signOut: 0,
  };

  const handlers: FakeHandlers = {
    refreshOnDevice: async () => probed,
    download: async (onProgress) => { onProgress(1); probed = 'available'; },
    cloud: async () => cloudOk,
    speechAvailability: async () => speech,
    speechInstall: async () => { speech = { supported: true, onDevice: 'available' }; return true; },
    zhAvailability: async () => zh,
    zhInstall: async (onProgress) => { onProgress?.(1); zh = { speech: 'available', translator: 'available' }; },
    onDeviceAudio: async () => onDeviceAudio,
    createMicCheck: () => fakeMicCheck(),
    preload: async () => { if (runnerStatus === 'idle' || runnerStatus === 'loading') setRunnerStatus('ready'); },
    generate: async () => { throw new AiUnavailableError('generateProblem', 'the fake has no problem to return'); },
    validate: async () => ({ ok: true, badTests: [], error: null }),
    saveProblem: async (problem) => { archive.set(problem.id, problem); },
    listProblems: async () => [...archive.values()],
    deleteProblem: async (id) => { archive.delete(id); },
    signInWithGoogle: async () => { setUser({ uid: 'google-1', anonymous: false, name: 'Ada' }); },
    signOut: async () => { setUser({ uid: 'guest-2', anonymous: true, name: null }); },
  };

  const ai: AiClient = {
    async run<K extends TaskName>(task: K, input: TaskIO[K]['in'], opts?: RunOpts): Promise<AiResult<TaskIO[K]['out']>> {
      if (task !== 'generateProblem') throw new AiUnavailableError(task, `fakeServices does not run ${task}`);
      const request = input as TaskIO['generateProblem']['in'];
      calls.generate.push(request);
      const value = await handlers.generate(request, opts);
      // The narrowing above makes this the generateProblem output; TypeScript cannot follow it through K.
      return { value: value as TaskIO[K]['out'], source: 'cloud', latencyMs: 1, task, model: 'fake' };
    },
    async *speakStream() {
      throw new AiUnavailableError('speak', 'fakeServices has no voice');
    },
    async warmUp() { calls.warmUp += 1; },
  };

  const unsupported = (name: string) => (): never => {
    throw new Error(`fakeServices: ${name} is not available in Setup tests`);
  };

  const services: Services = {
    backend: {
      init() {},
      ai: () => null,
      routing: () => DEFAULT_ROUTING,
      refreshRouting: async () => {},
      onRouting: () => () => {},
      user: () => user,
      onUser(cb) {
        userListeners.add(cb);
        return () => { userListeners.delete(cb); };
      },
      signInAnonymously: async () => {},
      signInWithGoogle: () => { calls.signIn += 1; return handlers.signInWithGoogle(); },
      signOut: () => { calls.signOut += 1; return handlers.signOut(); },
      saveSummary: async () => {},
      listSummaries: async () => [],
      deleteSummary: async () => {},
      cloudReachable: () => handlers.cloud(),
    },
    archive: {
      saveSession: async () => {},
      getSession: async () => undefined,
      listSessions: async () => [],
      deleteSession: async () => {},
      saveProblem: (problem) => { calls.saved.push(problem); return handlers.saveProblem(problem); },
      listProblems: () => handlers.listProblems(),
      deleteProblem: (id) => { calls.deleted.push(id); return handlers.deleteProblem(id); },
    },
    meter: {
      record() {}, privacy() {}, snapshot: () => EMPTY_METER, privacyLog: () => [], subscribe: () => () => {}, reset() {},
    },
    ai,
    readiness: {
      onDevice: () => handlers.refreshOnDevice(),
      downloadOnDevice: (onProgress) => { calls.download += 1; return handlers.download(onProgress); },
      cloud: () => { calls.cloud += 1; return handlers.cloud(); },
      onDeviceAudio: () => handlers.onDeviceAudio(),
      ...(options.speechServer !== undefined ? { speechServer: async () => options.speechServer ?? null } : {}),
    },
    speech: {
      state: 'off',
      local: true,
      availability: () => handlers.speechAvailability(),
      install: () => { calls.speechInstall += 1; return handlers.speechInstall(); },
      start: async () => {},
      stop() {}, pause() {}, resume() {}, setPhrases() {},
      on: () => () => {},
      // v0.3 members Setup never uses: inert.
      lastVoiceAt: () => 0,
      clip: async () => null,
      audio: { capture: 'off', trackFed: false, punctuation: false, reason: null },
    },
    speaker: {
      state: 'idle',
      speak: async () => ({ voice: 'none', interrupted: false }),
      stop() {}, setMuted() {}, setVoice() {}, prefetch() {},
      deviceVoice: () => (deviceVoice === null ? new Promise<boolean>(() => {}) : Promise.resolve(deviceVoice)),
      on: () => () => {},
    },
    zh: {
      availability: () => handlers.zhAvailability(),
      install: (onProgress) => { calls.zhInstall += 1; return handlers.zhInstall(onProgress); },
      begin: async () => {},
      end: async () => null,
      translate: async (text) => text,
      isChinese: async () => false,
      active: false,
      endHold: async () => null,
      warmUp: () => { calls.zhWarmUp += 1; },
      readiness: () => zhReadiness,
      onReadiness(cb) {
        zhReadinessListeners.add(cb);
        return () => { zhReadinessListeners.delete(cb); };
      },
    },
    runner: {
      get status() { return runnerStatus; },
      get lastError() { return runnerError; },
      onStatus(cb) {
        statusListeners.add(cb);
        return () => { statusListeners.delete(cb); };
      },
      preload: () => { calls.preload += 1; return handlers.preload(); },
      run: unsupported('runner.run'),
      judge: unsupported('runner.judge'),
      validate: (problem) => { calls.validate.push(problem); return handlers.validate(problem); },
      dispose() {},
      // Setup never checks syntax: an inert answer.
      check: async () => ({ ok: true, line: null, message: null }),
    },
    problems: options.problems ?? [makeProblem()],

    online: () => online,
    onOnline(cb) {
      onlineListeners.add(cb);
      return () => { onlineListeners.delete(cb); };
    },

    settings: () => settings,
    updateSettings(patch) {
      calls.updateSettings.push(patch);
      settings = { ...settings, ...patch, style: { ...settings.style, ...patch.style } };
      for (const cb of [...settingsListeners]) cb(settings);
    },
    onSettings(cb) {
      settingsListeners.add(cb);
      return () => { settingsListeners.delete(cb); };
    },

    onDevice: () => lastKnown,
    async refreshOnDevice() {
      calls.refreshOnDevice += 1;
      setLastKnown(await handlers.refreshOnDevice());
      return lastKnown;
    },
    onOnDevice(cb) {
      onDeviceListeners.add(cb);
      return () => { onDeviceListeners.delete(cb); };
    },

    createSession: unsupported('createSession') as () => SessionStore,
    createMicCheck() {
      const check = handlers.createMicCheck();
      calls.micChecks.push(check);
      return check;
    },
  };

  const controls: FakeControls = {
    calls,
    handlers,
    archive,
    setOnline(next) {
      online = next;
      for (const cb of [...onlineListeners]) cb(next);
    },
    setOnDevice(state) { probed = state; },
    pushOnDevice(state) {
      probed = state;
      setLastKnown(state);
    },
    setRunnerStatus,
    setSpeech(availability) { speech = availability; },
    setZh(availability) { zh = availability; },
    setZhReadiness(next) {
      zhReadiness = next;
      for (const cb of [...zhReadinessListeners]) cb(next);
    },
    setCloud(ok) { cloudOk = ok; },
    setUser,
  };

  return { services, controls };
}
