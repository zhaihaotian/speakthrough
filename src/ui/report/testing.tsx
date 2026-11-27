// Fakes for the report and history tests: a session store the test drives by hand, a speaker
// whose playback the test ends, and a Services bundle with only the parts these screens use.

import type { ReactNode } from 'react';
import { vi } from 'vitest';
import type { Mocked } from 'vitest';
import { DEFAULT_SETTINGS } from '@/contracts';
import type {
  Backend, BackendUser, LocalArchive, Services, SessionActions, SessionRecord, SessionStore, SessionSummary,
  SessionView, Settings, Speaker, SpeakerState, SpokenInfo,
} from '@/contracts';
import { ServicesProvider } from '@/app/context';

export interface FakeSession {
  store: SessionStore;
  actions: Mocked<SessionActions>;
  /** Replaces the view and notifies subscribers, as the controller does. */
  set(view: SessionView): void;
}

export function fakeSession(initial: SessionView): FakeSession {
  let state = initial;
  const listeners = new Set<() => void>();
  // One spy per action, made on first use.
  const spies: Record<string, ReturnType<typeof vi.fn>> = {};
  const actions = new Proxy(spies, {
    get: (target, key: string) => (target[key] ??= vi.fn()),
  }) as unknown as Mocked<SessionActions>;
  return {
    actions,
    store: {
      getState: () => state,
      subscribe(cb) {
        listeners.add(cb);
        return () => { listeners.delete(cb); };
      },
      actions,
    },
    set(view) {
      state = view;
      for (const cb of [...listeners]) cb();
    },
  };
}

export interface FakeSpeaker {
  speaker: Mocked<Speaker>;
  /** Ends the current playback normally. */
  finish(): void;
  setState(state: SpeakerState): void;
}

/** `failed`: speak() resolves with the voice's own failure; `reject`: it throws (it never should). */
export function fakeSpeaker(options: { failed?: boolean; reject?: boolean } = {}): FakeSpeaker {
  let state: SpeakerState = 'idle';
  let settle: ((info: SpokenInfo) => void) | null = null;
  const listeners = new Set<(s: SpeakerState) => void>();
  const setState = (next: SpeakerState) => {
    state = next;
    for (const cb of [...listeners]) cb(next);
  };
  const end = (interrupted: boolean) => {
    const done = settle;
    settle = null;
    if (!done) return;
    setState('idle');
    done({ voice: 'cloud', interrupted });
  };
  const speaker = {
    get state() { return state; },
    speak: vi.fn((_text: string, _opts?: { rate?: number }) => {
      if (options.reject) return Promise.reject(new Error('audio device lost'));
      if (options.failed) return Promise.resolve<SpokenInfo>({ voice: 'none', interrupted: false, failed: true });
      end(true); // a new call stops the previous one
      setState('speaking');
      return new Promise<SpokenInfo>((resolve) => { settle = resolve; });
    }),
    stop: vi.fn(() => end(true)),
    unlock: vi.fn(),
    prefetch: vi.fn(),
    on: vi.fn((_event: 'state', cb: (s: SpeakerState) => void) => {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    }),
  } as unknown as Mocked<Speaker>;
  return { speaker, finish: () => end(false), setState };
}

/** Stands in for a service these screens must never touch: any use fails the test loudly. */
function untouched<T extends object>(name: string): T {
  return new Proxy({}, {
    get(_target, key) {
      throw new Error(`services.${name}.${String(key)} is not part of this fake`);
    },
  }) as T;
}

export interface FakeServicesOptions {
  online?: boolean;
  speaker?: Speaker;
  records?: SessionRecord[];
  summaries?: SessionSummary[];
  user?: BackendUser | null;
}

export interface FakeServices {
  services: Services;
  archive: Mocked<LocalArchive>;
  backend: Mocked<Pick<Backend, 'user' | 'onUser' | 'listSummaries' | 'saveSummary' | 'deleteSummary'>>;
  setOnline(online: boolean): void;
  /** Sign-in finishing later: the user and their synced scores appear. */
  signIn(user: BackendUser, summaries: SessionSummary[]): void;
}

export function fakeServices(options: FakeServicesOptions = {}): FakeServices {
  let online = options.online ?? true;
  const onlineListeners = new Set<(o: boolean) => void>();
  let settings: Settings = DEFAULT_SETTINGS;
  const settingsListeners = new Set<(s: Settings) => void>();

  const records = new Map((options.records ?? []).map((r) => [r.id, r]));
  const archive = {
    saveSession: vi.fn(async (record: SessionRecord) => { records.set(record.id, record); }),
    getSession: vi.fn(async (id: string) => records.get(id)),
    listSessions: vi.fn(async () => [...records.values()].sort((a, b) => b.startedAt - a.startedAt)),
    deleteSession: vi.fn(async (id: string) => { records.delete(id); }),
    saveProblem: vi.fn(async () => {}),
    listProblems: vi.fn(async () => []),
    deleteProblem: vi.fn(async () => {}),
  } as unknown as Mocked<LocalArchive>;

  let user = options.user === undefined ? { uid: 'guest-1', anonymous: true, name: null } : options.user;
  let summaries = options.summaries ?? [];
  const userListeners = new Set<(u: BackendUser | null) => void>();
  const backend = {
    user: vi.fn(() => user),
    onUser: vi.fn((cb: (u: BackendUser | null) => void) => {
      userListeners.add(cb);
      return () => { userListeners.delete(cb); };
    }),
    listSummaries: vi.fn(async () => summaries),
    saveSummary: vi.fn(async () => {}),
    // As the contract says: never rejects, and does nothing without a user.
    deleteSummary: vi.fn(async (id: string) => {
      if (user) summaries = summaries.filter((s) => s.id !== id);
    }),
  };

  const services: Services = {
    backend: backend as unknown as Backend,
    archive,
    meter: untouched('meter'),
    ai: untouched('ai'),
    readiness: untouched('readiness'),
    speaker: options.speaker ?? fakeSpeaker().speaker,
    runner: untouched('runner'),
    problems: [],
    online: () => online,
    onOnline(cb) {
      onlineListeners.add(cb);
      return () => { onlineListeners.delete(cb); };
    },
    settings: () => settings,
    updateSettings(patch) {
      settings = { ...settings, ...patch };
      for (const cb of [...settingsListeners]) cb(settings);
    },
    onSettings(cb) {
      settingsListeners.add(cb);
      return () => { settingsListeners.delete(cb); };
    },
    onDevice: () => 'available',
    refreshOnDevice: async () => 'available',
    onOnDevice: () => () => {},
    createSession: () => { throw new Error('services.createSession is not part of this fake'); },
    createMicCheck: () => { throw new Error('services.createMicCheck is not part of this fake'); },
  };

  return {
    services,
    archive,
    backend: backend as unknown as FakeServices['backend'],
    setOnline(value) {
      online = value;
      for (const cb of [...onlineListeners]) cb(value);
    },
    signIn(next, synced) {
      user = next;
      summaries = synced;
      for (const cb of [...userListeners]) cb(next);
    },
  };
}

export function Provide({ services, children }: { services: Services; children: ReactNode }) {
  return <ServicesProvider services={services}>{children}</ServicesProvider>;
}
