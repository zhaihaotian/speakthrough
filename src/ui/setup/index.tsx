import { useCallback, useMemo, useRef, useState } from 'react';
import { useOnline, useServices, useSettings } from '@/app/context';
import type { SetupScreenProps, SpeechEngine } from '@/contracts';
import { errorText } from '@/ui/components/errorText';
import { useMountedRef } from '@/ui/components/hooks';
import { EngineCard } from './engine/EngineCard';
import { ENGINE_NAME } from './engine/engineText';
import { useWhisper } from './engine/useWhisper';
import { buildCatalog } from './problems/catalog';
import { ProblemSection } from './problems/ProblemSection';
import { useOwnProblems } from './problems/useOwnProblems';
import { useReadiness } from './readiness';
import { useDeviceAccess } from './readiness/access';
import { ReadyChecklist } from './readiness/ReadyChecklist';
import { SetupHeader } from './SetupHeader';
import { StartBar } from './StartBar';
import { startBlocker } from './startBlocker';
import './setup.css';

/** The first screen: get the machine ready, choose the speech engine, pick a problem, start. */
export function SetupScreen({ onStart, onHistory }: SetupScreenProps) {
  const services = useServices();
  const settings = useSettings();
  const online = useOnline();
  const mounted = useMountedRef();
  const access = useDeviceAccess();
  const readiness = useReadiness(services, online, access);
  const engine = settings.speechEngine;
  const whisper = useWhisper(services.readiness, access.permissions, engine === 'whisper');
  const own = useOwnProblems(services.archive);

  const catalog = useMemo(() => buildCatalog(services.problems, own.problems), [services.problems, own.problems]);
  // The picker renders from these public rows; full problems (with hidden notes) stay in byId.
  const rows = useMemo(() => ({ own: catalog.own, bank: catalog.bank }), [catalog]);
  const selectedId = settings.lastProblemId;
  const selected = selectedId ? catalog.byId.get(selectedId) ?? null : null;

  const selectProblem = useCallback((id: string | null) => services.updateSettings({ lastProblemId: id }), [services]);
  const pickEngine = useCallback((next: SpeechEngine) => services.updateSettings({ speechEngine: next }), [services]);
  const createMicCheck = useCallback(() => services.createMicCheck(), [services]);
  // A running engine test is ended before the session opens the microphone for the interview.
  const cancelMicCheck = useRef<(() => void) | null>(null);
  const registerMicCheck = useCallback((cancel: (() => void) | null) => { cancelMicCheck.current = cancel; }, []);

  const modelReady = readiness.model.state === 'available' && !readiness.model.checking;
  const engineReady = engine === 'whisper'
    ? whisper.status === 'ready'
    : engine === 'nano' && modelReady && readiness.audio.state === 'available';
  const blocker = startBlocker({
    nano: modelReady,
    mic: readiness.mic.status === 'ready',
    python: readiness.python.status === 'ready' || readiness.python.status === 'running',
    connection: readiness.cloud.status === 'ok',
    engine,
    engineReady,
    problem: selected !== null ? 'picked' : selectedId !== null && own.status === 'loading' ? 'loading' : 'none',
  });

  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  // A ref, so a double click cannot start two sessions before the first re-render.
  const startLock = useRef(false);

  const start = () => {
    if (!selected || !engine || blocker !== null || startLock.current) return;
    startLock.current = true;
    setStarting(true);
    setStartError(null);
    cancelMicCheck.current?.();
    let started: Promise<void>;
    try {
      started = onStart(selected, engine);
    } catch (err) {
      started = Promise.reject(err);
    }
    started.then(
      () => {
        startLock.current = false;
        if (mounted.current) setStarting(false);
      },
      (err: unknown) => {
        startLock.current = false;
        if (!mounted.current) return;
        setStarting(false);
        setStartError(`The interview could not start (${errorText(err)}). Try again.`);
      },
    );
  };

  return (
    <div className="setup-screen">
      <SetupHeader backend={services.backend} onHistory={onHistory} />
      <main className="setup-main">
        <section className="card setup-card setup-ready-card" aria-labelledby="setup-ready-title">
          <h2 id="setup-ready-title"><span className="setup-step" aria-hidden="true">1</span>Requirements</h2>
          <ReadyChecklist readiness={readiness} />
        </section>
        <section className="card setup-card setup-engine-card" aria-labelledby="setup-engine-title">
          <h2 id="setup-engine-title"><span className="setup-step" aria-hidden="true">2</span>Speech engine</h2>
          <EngineCard
            engine={engine}
            onPick={pickEngine}
            whisper={whisper}
            model={readiness.model}
            audio={readiness.audio}
            ready={engineReady}
            createMicCheck={createMicCheck}
            onMicCheck={registerMicCheck}
          />
        </section>
        <section className="card setup-card setup-problem-card" aria-labelledby="setup-problem-title">
          <h2 id="setup-problem-title"><span className="setup-step" aria-hidden="true">3</span>Pick a problem</h2>
          <ProblemSection
            catalog={rows}
            own={own}
            selectedId={selected ? selected.id : null}
            onSelect={selectProblem}
            online={online}
          />
        </section>
      </main>
      <StartBar
        blocker={blocker}
        problemTitle={selected ? selected.title : null}
        engineName={engine ? ENGINE_NAME[engine] : null}
        starting={starting}
        error={startError}
        onStart={start}
      />
    </div>
  );
}
