// Manual review page: every stage of the report flow and the history, driven by fixtures and
// fakes that behave like the session controller. Not part of the app's own flow; mount it from a
// dev route to click through the screens without running an interview.

import { useEffect, useMemo, useState } from 'react';
import { DEFAULT_SETTINGS } from '@/contracts';
import type {
  BackendUser, Services, SessionActions, SessionRecord, SessionStore, SessionSummary, SessionView, Settings,
  Speaker, SpeakerState, SpokenInfo,
} from '@/contracts';
import { ServicesProvider } from '@/app/context';
import { HistoryScreen } from '@/ui/history/HistoryScreen';
import {
  CLOUD_REPORT_A, CLOUD_REPORT_B, LINES_A, LINES_B, LOCAL_REPORT_A, PAYLOAD_A, RECORD_A, RECORD_A_LOCAL,
  RECORD_B, SUMMARY_ELSEWHERE, summaryFor, viewFor,
} from './fixtures';
import { ReportScreen } from './ReportScreen';

const SCENES = ['confirm', 'generating', 'error', 'offline', 'report A', 'report B', 'short report', 'history', 'empty history'] as const;
type Scene = (typeof SCENES)[number];

function firstView(scene: Scene): SessionView {
  switch (scene) {
    case 'generating': return viewFor({ state: 'generating', payload: PAYLOAD_A });
    case 'error': return viewFor({ state: 'error', error: 'The cloud model did not answer within 60 seconds.', payload: PAYLOAD_A });
    case 'offline': return viewFor({ state: 'deferred', report: LOCAL_REPORT_A, payload: PAYLOAD_A, offline: true });
    case 'report A': return viewFor({ state: 'ready', report: CLOUD_REPORT_A, lines: LINES_A });
    case 'report B': return viewFor({ state: 'ready', report: CLOUD_REPORT_B, lines: LINES_B });
    case 'short report': return viewFor({ state: 'ready', report: LOCAL_REPORT_A, lines: LINES_A });
    default: return viewFor({ state: 'confirm', payload: PAYLOAD_A });
  }
}

/** A store that moves through the report states the way the real controller does. */
function demoSession(scene: Scene): { store: SessionStore; dispose(): void } {
  let view = firstView(scene);
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const set = (next: SessionView) => {
    view = next;
    for (const cb of [...listeners]) cb();
  };
  const generate = () => {
    set(viewFor({ state: 'generating', payload: PAYLOAD_A }));
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => set(viewFor({ state: 'ready', report: CLOUD_REPORT_A, lines: LINES_A })), 2500);
  };
  const nothing = () => {};
  const actions: SessionActions = {
    start: async () => {}, setCode: nothing, run: async () => {}, addCustomInput: nothing, removeCustomInput: nothing,
    done: nothing, ask: nothing, say: nothing, replay: nothing, zhBegin: nothing, zhEnd: nothing, zhText: nothing,
    toggleMic: nothing, setVoiceMuted: nothing, end: nothing, setDebug: nothing, dispose: nothing,
    confirmReport: generate,
    declineReport: () => set(viewFor({ state: 'ready', report: LOCAL_REPORT_A, lines: LINES_A })),
    retryReport: () => {
      if (view.report.state === 'deferred') set(viewFor({ state: 'confirm', payload: PAYLOAD_A }));
      else generate();
    },
  };
  return {
    store: {
      getState: () => view,
      subscribe(cb) {
        listeners.add(cb);
        return () => { listeners.delete(cb); };
      },
      actions,
    },
    dispose() {
      if (timer !== null) clearTimeout(timer);
      listeners.clear();
    },
  };
}

/** The browser's own voice, enough to hear the Listen button work. */
function demoSpeaker(): Speaker {
  let state: SpeakerState = 'idle';
  let muted = false;
  let settle: ((info: SpokenInfo) => void) | null = null;
  const listeners = new Set<(s: SpeakerState) => void>();
  const setState = (next: SpeakerState) => {
    state = next;
    for (const cb of [...listeners]) cb(next);
  };
  const end = (info: SpokenInfo) => {
    const done = settle;
    settle = null;
    if (!done) return;
    setState('idle');
    done(info);
  };
  const stop = () => {
    if (!settle) return;
    window.speechSynthesis.cancel();
    end({ voice: 'browser', interrupted: true });
  };
  return {
    get state() { return state; },
    speak(text, opts) {
      stop();
      if (muted || !('speechSynthesis' in window)) return Promise.resolve({ voice: 'none', interrupted: false });
      return new Promise<SpokenInfo>((resolve) => {
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = 'en-US';
        utterance.rate = opts?.rate ?? 1;
        utterance.onend = () => end({ voice: 'browser', interrupted: false });
        // No installed voice, or the engine failed: nothing was spoken.
        utterance.onerror = () => end({ voice: 'none', interrupted: false });
        settle = resolve;
        setState('speaking');
        window.speechSynthesis.speak(utterance);
      });
    },
    stop,
    setMuted(value) { muted = value; },
    setVoice() {},
    on(_event, cb) {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
  };
}

interface DemoServices {
  services: Services;
  setOnline(online: boolean): void;
  /** Fills or empties the pretend device storage and synced history. */
  seed(full: boolean): void;
}

function demoServices(): DemoServices {
  let online = true;
  const onlineListeners = new Set<(o: boolean) => void>();
  let settings: Settings = DEFAULT_SETTINGS;
  const settingsListeners = new Set<(s: Settings) => void>();
  const records = new Map<string, SessionRecord>();
  let synced: SessionSummary[] = [];
  const user: BackendUser = { uid: 'demo', anonymous: true, name: null };
  const speaker = demoSpeaker();
  const unused = <T,>() => ({}) as T;

  const services: Services = {
    backend: {
      ...unused<Services['backend']>(),
      user: () => user,
      onUser: () => () => {},
      listSummaries: async () => synced,
      saveSummary: async () => {},
    },
    archive: {
      ...unused<Services['archive']>(),
      listSessions: async () => [...records.values()].sort((a, b) => b.startedAt - a.startedAt),
      getSession: async (id) => records.get(id),
      deleteSession: async (id) => { records.delete(id); },
      saveSession: async (record) => { records.set(record.id, record); },
    },
    meter: unused(), ai: unused(), readiness: unused(), speech: unused(), zh: unused(), runner: unused(),
    speaker,
    problems: [],
    online: () => online,
    onOnline(cb) {
      onlineListeners.add(cb);
      return () => { onlineListeners.delete(cb); };
    },
    settings: () => settings,
    updateSettings(patch) {
      settings = { ...settings, ...patch };
      speaker.setMuted(settings.voiceMuted);
      for (const cb of [...settingsListeners]) cb(settings);
    },
    onSettings(cb) {
      settingsListeners.add(cb);
      return () => { settingsListeners.delete(cb); };
    },
    onDevice: () => 'available',
    refreshOnDevice: async () => 'available',
    createSession: () => { throw new Error('The demo has no interview room.'); },
  };

  const seed = (full: boolean) => {
    records.clear();
    if (full) for (const r of [RECORD_A, RECORD_B, RECORD_A_LOCAL]) records.set(r.id, r);
    synced = full ? [summaryFor(CLOUD_REPORT_A), summaryFor(CLOUD_REPORT_B), SUMMARY_ELSEWHERE] : [];
  };
  seed(true);

  return {
    services,
    setOnline(value) {
      online = value;
      for (const cb of [...onlineListeners]) cb(value);
    },
    seed,
  };
}

function ReportScene({ scene, onScene }: { scene: Scene; onScene: (scene: Scene) => void }) {
  const session = useMemo(() => demoSession(scene), [scene]);
  useEffect(() => () => session.dispose(), [session]);
  return <ReportScreen session={session.store} onAgain={() => onScene('confirm')} onHistory={() => onScene('history')} />;
}

export function ReportDemo() {
  const demo = useMemo(demoServices, []);
  const [scene, setScene] = useState<Scene>('confirm');
  const [online, setOnline] = useState(true);
  // A fresh mount per pick, so choosing the scene that is already showing starts it over.
  const [round, setRound] = useState(0);
  const [menu, setMenu] = useState(false);

  const pick = (next: Scene) => {
    const nowOnline = next !== 'offline';
    demo.setOnline(nowOnline);
    setOnline(nowOnline);
    demo.seed(next !== 'empty history');
    setScene(next);
    setRound((n) => n + 1);
    setMenu(false);
  };

  return (
    <ServicesProvider services={demo.services}>
      {scene === 'history' || scene === 'empty history'
        ? <HistoryScreen key={round} onBack={() => pick('confirm')} />
        : <ReportScene key={round} scene={scene} onScene={pick} />}
      {/* Tucked into a corner and closed by default, so it never covers what is being reviewed. */}
      <nav className="rp-demobar" aria-label="Demo scenes">
        {menu && (
          <div className="rp-demomenu">
            {SCENES.map((name) => (
              <button key={name} type="button" className={name === scene ? 'on' : undefined} onClick={() => pick(name)}>{name}</button>
            ))}
            <label>
              <input
                type="checkbox"
                checked={online}
                onChange={(e) => {
                  demo.setOnline(e.target.checked);
                  setOnline(e.target.checked);
                }}
              />
              online
            </label>
          </div>
        )}
        <button type="button" className="rp-demotoggle" aria-expanded={menu} onClick={() => setMenu(!menu)}>Demo: {scene}</button>
      </nav>
    </ServicesProvider>
  );
}
