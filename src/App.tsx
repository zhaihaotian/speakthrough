import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import type { InterviewerStyle, Problem, SessionStore } from '@/contracts';
import { ServicesProvider, useSession } from '@/app/context';
import { ErrorBoundary } from '@/app/ErrorBoundary';
import { createServices } from '@/app/services';
import { SetupScreen } from '@/ui/setup';

// The room pulls in the code editor; load it (and the later screens) only when needed.
const RoomScreen = lazy(() => import('@/ui/room').then((m) => ({ default: m.RoomScreen })));
const ReportScreen = lazy(() => import('@/ui/report').then((m) => ({ default: m.ReportScreen })));
const HistoryScreen = lazy(() => import('@/ui/history').then((m) => ({ default: m.HistoryScreen })));
const RoomDemo = lazy(() => import('@/ui/room/RoomDemo').then((m) => ({ default: m.RoomDemo })));
const ReportDemo = lazy(() => import('@/ui/report/ReportDemo').then((m) => ({ default: m.ReportDemo })));
const SetupDemo = lazy(() => import('@/ui/setup/SetupDemo').then((m) => ({ default: m.SetupDemo })));
// Dev-only pages: behind import.meta.env.DEV so a production build drops them (and their chunks).
const Evals = import.meta.env.DEV ? lazy(() => import('@/app/Evals').then((m) => ({ default: m.Evals }))) : null;
// Dev only (?lab=voice): the owner compares speech recognisers on their own voice. Never in a production build.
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
  // The evals page runs the labelled prompt set on the real cloud models. It is a development
  // tool: on the hosted page one click would spend the cloud quota that every visitor shares.
  const evalsPage = import.meta.env.DEV && params.has('evals');
  const voiceLabPage = import.meta.env.DEV && params.get('lab') === 'voice';
  const services = useMemo(
    () => createServices({ fakeAi: params.has('fake'), simulateNoOnDevice: params.has('cloud'), evals: evalsPage }),
    [params, evalsPage],
  );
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

  const start = useCallback((problem: Problem, style: InterviewerStyle, opts: { debug: boolean }) => {
    services.updateSettings({ lastProblemId: problem.id, style, debug: opts.debug });
    setSession(services.createSession(problem, style, opts));
    setScreen('interview');
  }, [services]);

  let body;
  if (params.get('demo') === 'room') body = <RoomDemo />;
  else if (params.get('demo') === 'report') body = <ReportDemo />;
  else if (params.get('demo') === 'setup') body = <SetupDemo />;
  else if (evalsPage && Evals) body = <Evals />;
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
