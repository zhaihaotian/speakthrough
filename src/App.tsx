import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import type { Problem, SessionStore, SpeechEngine } from '@/contracts';
import { ServicesProvider, useSession } from '@/app/context';
import { ErrorBoundary } from '@/app/ErrorBoundary';
import { createServices } from '@/app/services';
import { SetupScreen } from '@/ui/setup';
import { e2eOverrides } from '../e2e/app/hook';

// The room pulls in the code editor; load it (and the later screens) only when needed.
const RoomScreen = lazy(() => import('@/ui/room').then((m) => ({ default: m.RoomScreen })));
const ReportScreen = lazy(() => import('@/ui/report').then((m) => ({ default: m.ReportScreen })));
const HistoryScreen = lazy(() => import('@/ui/history').then((m) => ({ default: m.HistoryScreen })));
// Dev only (?demo=room|report|setup): review pages driven by fixtures. Never in a production build.
const DEMOS = import.meta.env.DEV
  ? {
    room: lazy(() => import('@/ui/room/RoomDemo').then((m) => ({ default: m.RoomDemo }))),
    report: lazy(() => import('@/ui/report/ReportDemo').then((m) => ({ default: m.ReportDemo }))),
    setup: lazy(() => import('@/ui/setup/SetupDemo').then((m) => ({ default: m.SetupDemo }))),
  }
  : null;
// Dev only (?lab=voice): the owner compares the two speech engines (Whisper, Gemini Nano) on their own voice. Never in a production build.
const VoiceLab = import.meta.env.DEV ? lazy(() => import('@/lab/VoiceLab').then((m) => ({ default: m.VoiceLab }))) : null;

type Screen = 'setup' | 'interview' | 'history';

function Loading() {
  return <p className="muted" style={{ padding: 16 }}>Loading…</p>;
}

/** Room while the interview is live; the report flow once the session has started building a report. */
function Interview({ session, onLeave, onHistory }: { session: SessionStore; onLeave(): void; onHistory(): void }) {
  const view = useSession(session);
  if (view.report.state !== 'none') {
    return <ReportScreen session={session} onAgain={onLeave} onHistory={onHistory} />;
  }
  return <RoomScreen session={session} onLeave={onLeave} />;
}

export function App() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const voiceLabPage = import.meta.env.DEV && params.get('lab') === 'voice';
  // Dev only (?debug): the room's demo panels (hidden notes, the interviewer's checklist, hidden tests).
  const debug = import.meta.env.DEV && params.has('debug');
  const demoName = params.get('demo');
  const Demo = DEMOS && (demoName === 'room' || demoName === 'report' || demoName === 'setup') ? DEMOS[demoName] : null;
  // Dev only (?e2e): the Playwright test's scripted models and ready probes (e2e/app/hook.ts).
  const services = useMemo(() => createServices(import.meta.env.DEV && params.has('e2e') ? e2eOverrides() : undefined), [params]);
  // Dev only: the speech lab (src/lab) reaches the running services through this handle.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as unknown as { __speakthrough?: unknown; __speakthroughTrace?: unknown };
    w.__speakthrough = services;
    // Dev only: what each model call was asked and said (src/app/devTrace.ts). Stays in this tab.
    // Loaded on demand so that production bundles do not carry it.
    void import('@/app/devTrace').then(({ installDevTrace }) => {
      w.__speakthroughTrace = installDevTrace(services.ai);
    });
  }, [services]);
  // The room's code is fetched while Setup is open, so the room shows as soon as the interview is live.
  useEffect(() => { void import('@/ui/room'); }, []);
  const [screen, setScreen] = useState<Screen>(window.location.hash === '#/history' ? 'history' : 'setup');
  const [session, setSession] = useState<SessionStore | null>(null);

  useEffect(() => {
    const hash = screen === 'history' ? '#/history' : screen === 'interview' ? '#/interview' : '#/';
    if (window.location.hash !== hash) window.history.replaceState(null, '', hash);
  }, [screen]);

  const leave = useCallback((next: Screen) => {
    session?.actions.dispose();
    setSession(null);
    setScreen(next);
  }, [session]);

  // Runs inside Setup's Start click: the voice and the microphone are opened there, before any await.
  const start = useCallback((problem: Problem, engine: SpeechEngine): Promise<void> => {
    services.updateSettings({ lastProblemId: problem.id, speechEngine: engine });
    const next = services.createSession(problem, engine, { debug });
    return next.actions.start().then(
      () => {
        setSession(next);
        setScreen('interview');
      },
      (err: unknown) => {
        next.actions.dispose();
        throw err;
      },
    );
  }, [services, debug]);

  let body;
  if (Demo) body = <Demo />;
  else if (voiceLabPage && VoiceLab) body = <VoiceLab />;
  else if (screen === 'interview' && session) {
    body = <Interview session={session} onLeave={() => leave('setup')} onHistory={() => leave('history')} />;
  } else if (screen === 'history') body = <HistoryScreen onBack={() => setScreen('setup')} />;
  else body = <SetupScreen onStart={start} onHistory={() => setScreen('history')} />;

  return (
    <ErrorBoundary>
      <ServicesProvider services={services}>
        <Suspense fallback={<Loading />}>{body}</Suspense>
      </ServicesProvider>
    </ErrorBoundary>
  );
}
