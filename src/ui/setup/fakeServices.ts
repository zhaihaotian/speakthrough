// Test double for the whole service bundle and the browser's own answers (permissions, the
// microphone), with every state Setup reacts to under the test's control. No test-framework
// imports, so any suite (or the demo page) can use it. By default the machine is ready.

import { AiUnavailableError, DEFAULT_ROUTING, DEFAULT_SETTINGS } from '@/contracts';
import { fakeMicCheck } from './fakeMicCheck';

export { fakeMicCheck } from './fakeMicCheck';
export type { FakeMicCheck } from './fakeMicCheck';
import type {
  AiClient, AiResult, BackendUser, MicCheck, OnDeviceState, Problem, ProblemValidation, RunnerStatus,
  RunOpts, RunTaskName, Services, SessionStore, Settings, TaskIO,
} from '@/contracts';
import type { PermissionAnswer, PermissionName, PermissionsLike } from '@/ui/components/permissions';
import type { DeviceAccess, MicRequest } from './readiness/access';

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
  /** Can Gemini Nano take audio here. Default 'available'. */
  onDeviceAudio?: OnDeviceState;
  /** What readiness.speechServer() answers (the speech server's /health). Default: Whisper on CUDA. */
  speechServer?: { model: string; device: string | null } | null;
  /** The browser's permission answers. Default: the microphone granted, loopback 'prompt'. */
  permissions?: Partial<Record<PermissionName, PermissionAnswer>>;
  online?: boolean;
  /** Merged over a ready default: speechEngine 'nano'. */
  settings?: Partial<Settings>;
  problems?: Problem[];
  /** Problems already in the local archive. */
  ownProblems?: Problem[];
  runnerStatus?: RunnerStatus;
  /** What runner.lastError says (the contract promises it only while the status is 'error'). */
  runnerError?: string | null;
  cloud?: boolean;
  user?: BackendUser | null;
}

/** Async behaviours a test can replace (assign a new function) to hold, fail or observe a step. */
export interface FakeHandlers {
  refreshOnDevice(): Promise<OnDeviceState>;
  download(onProgress: (fraction: number) => void): Promise<void>;
  onDeviceAudio(): Promise<OnDeviceState>;
  downloadAudio(onProgress: (fraction: number) => void): Promise<void>;
  speechServer(): Promise<{ model: string; device: string | null } | null>;
  requestMicrophone(): Promise<MicRequest>;
  cloud(): Promise<boolean>;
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
  onDeviceAudio: number;
  downloadAudio: number;
  speechServer: number;
  requestMicrophone: number;
  cloud: number;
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
  /** What Setup reads from the browser itself; renderSetup and SetupDemo provide it. */
  access: DeviceAccess;
  /** The local archive's content. */
  archive: Map<string, Problem>;
  setOnline(online: boolean): void;
  /** Changes what the next probe reports (not what the screen already shows). */
  setOnDevice(state: OnDeviceState): void;
  /** The app learned a new state by itself (its start-up probe returned): listeners are told at once. */
  pushOnDevice(state: OnDeviceState): void;
  setOnDeviceAudio(state: OnDeviceState): void;
  setSpeechServer(health: { model: string; device: string | null } | null): void;
  /** The user changed a permission (in Chrome's question or the address bar): listeners are told at once. */
  setPermission(name: PermissionName, answer: PermissionAnswer): void;
  /** `lastError` is what the runner reports as the reason; it is dropped when the status is not 'error'. */
  setRunnerStatus(status: RunnerStatus, lastError?: string | null): void;
  setCloud(ok: boolean): void;
  setUser(user: BackendUser | null): void;
}

/** Answers for a permission name; `set` changes one and tells its listeners. */
function fakePermissions(initial: Partial<Record<PermissionName, PermissionAnswer>>) {
  const answers = new Map<PermissionName, PermissionAnswer>(Object.entries(initial) as [PermissionName, PermissionAnswer][]);
  const listeners = new Map<PermissionName, Set<() => void>>();
  const permissions: PermissionsLike = {
    query: ({ name }) => {
      const set = listeners.get(name) ?? new Set<() => void>();
      listeners.set(name, set);
      return Promise.resolve({
        get state() { return answers.get(name) ?? 'unknown'; },
        addEventListener: (_type: 'change', cb: () => void) => { set.add(cb); },
        removeEventListener: (_type: 'change', cb: () => void) => { set.delete(cb); },
      });
    },
  };
  const set = (name: PermissionName, answer: PermissionAnswer) => {
    answers.set(name, answer);
    for (const cb of [...listeners.get(name) ?? []]) cb();
  };
  return { permissions, set };
}

/** Stands in for a service Setup must never touch: any use fails the test loudly. */
function untouched<T extends object>(name: string): T {
  return new Proxy({}, {
    get(_target, key) {
      throw new Error(`fakeServices: services.${name}.${String(key)} is not used by Setup`);
    },
  }) as T;
}

export function fakeServices(options: FakeOptions = {}): { services: Services; controls: FakeControls } {
  let probed: OnDeviceState = options.onDevice ?? 'available';
  let lastKnown: OnDeviceState = options.lastKnownOnDevice ?? probed;
  let audio: OnDeviceState = options.onDeviceAudio ?? 'available';
  let server = options.speechServer === undefined ? { model: 'large-v3-turbo', device: 'cuda' } : options.speechServer;
  let online = options.online ?? true;
  let settings: Settings = { ...DEFAULT_SETTINGS, speechEngine: 'nano', ...options.settings };
  let runnerStatus: RunnerStatus = options.runnerStatus ?? 'ready';
  let runnerError: string | null = runnerStatus === 'error' ? options.runnerError ?? null : null;
  let cloudOk = options.cloud ?? true;
  let user: BackendUser | null = options.user === undefined ? { uid: 'guest-1', anonymous: true, name: null } : options.user;
  const browser = fakePermissions({ microphone: 'granted', 'loopback-network': 'prompt', ...options.permissions });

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
    updateSettings: [], refreshOnDevice: 0, download: 0, onDeviceAudio: 0, downloadAudio: 0, speechServer: 0,
    requestMicrophone: 0, cloud: 0, micChecks: [], preload: 0, warmUp: 0, generate: [], validate: [], saved: [],
    deleted: [], signIn: 0, signOut: 0,
  };

  const handlers: FakeHandlers = {
    refreshOnDevice: async () => probed,
    download: async (onProgress) => { onProgress(1); probed = 'available'; },
    onDeviceAudio: async () => audio,
    downloadAudio: async (onProgress) => { onProgress(1); audio = 'available'; },
    speechServer: async () => server,
    requestMicrophone: async () => { browser.set('microphone', 'granted'); return 'granted'; },
    cloud: async () => cloudOk,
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
    async run<K extends RunTaskName>(task: K, input: TaskIO[K]['in'], opts?: RunOpts): Promise<AiResult<TaskIO[K]['out']>> {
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
    meter: untouched('meter'),
    ai,
    readiness: {
      onDevice: () => handlers.refreshOnDevice(),
      downloadOnDevice: (onProgress) => { calls.download += 1; return handlers.download(onProgress); },
      onDeviceAudio: () => { calls.onDeviceAudio += 1; return handlers.onDeviceAudio(); },
      downloadOnDeviceAudio: (onProgress) => { calls.downloadAudio += 1; return handlers.downloadAudio(onProgress); },
      cloud: () => { calls.cloud += 1; return handlers.cloud(); },
      speechServer: () => { calls.speechServer += 1; return handlers.speechServer(); },
    },
    speaker: untouched('speaker'),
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
      settings = { ...settings, ...patch };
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
    access: {
      permissions: browser.permissions,
      requestMicrophone: () => { calls.requestMicrophone += 1; return handlers.requestMicrophone(); },
    },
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
    setOnDeviceAudio(state) { audio = state; },
    setSpeechServer(health) { server = health; },
    setPermission: browser.set,
    setRunnerStatus,
    setCloud(ok) { cloudOk = ok; },
    setUser,
  };

  return { services, controls };
}
