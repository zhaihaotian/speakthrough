import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useOnline, useServices, useSettings } from '@/app/context';
import type { Settings, SetupScreenProps } from '@/contracts';
import { errorText } from '@/ui/components/errorText';
import { InterviewerOptions, offeredStyle } from './InterviewerOptions';
import { privacyMode, privacySummary, startBlocker } from './privacy';
import { buildCatalog } from './problems/catalog';
import { ProblemSection } from './problems/ProblemSection';
import { useOwnProblems } from './problems/useOwnProblems';
import { useReadiness } from './readiness';
import { ReadyChecklist } from './readiness/ReadyChecklist';
import { SetupHeader } from './SetupHeader';
import { StartBar } from './StartBar';
import './setup.css';

/** If the app is still showing Setup this long after Start, something upstream failed: let the user press again. */
const START_RELEASE_MS = 3000;

/** The first screen: get the machine ready, pick a problem, pick the interviewer's style, start. */
export function SetupScreen({ onStart, onHistory }: SetupScreenProps) {
  const services = useServices();
  const settings = useSettings();
  const online = useOnline();
  const readiness = useReadiness(services, online);
  const own = useOwnProblems(services.archive);

  const catalog = useMemo(() => buildCatalog(services.problems, own.problems), [services.problems, own.problems]);
  // The picker renders from these public rows; full problems (with hidden notes) stay in byId.
  const rows = useMemo(() => ({ own: catalog.own, bank: catalog.bank }), [catalog]);
  const selectedId = settings.lastProblemId;
  const selected = selectedId ? catalog.byId.get(selectedId) ?? null : null;

  const update = useCallback((patch: Partial<Settings>) => services.updateSettings(patch), [services]);
  const selectProblem = useCallback((id: string | null) => services.updateSettings({ lastProblemId: id }), [services]);
  const setCloudMode = useCallback((accepted: boolean) => services.updateSettings({ cloudModeAccepted: accepted }), [services]);

  // Consent covers the situation it was given in. Once this laptop runs the model itself, cloud
  // mode is over; if the model ever goes away again the user is asked again, not assumed to agree.
  const modelAvailable = readiness.model.state === 'available';
  useEffect(() => {
    if (modelAvailable && settings.cloudModeAccepted) services.updateSettings({ cloudModeAccepted: false });
  }, [modelAvailable, settings.cloudModeAccepted, services]);

  // Known for a fact that the interviewer cannot run here (no model in this browser or on this
  // device). While still checking, or while the model can be downloaded, this is false.
  const noModelHere = !readiness.model.checking
    && (readiness.model.state === 'unsupported' || readiness.model.state === 'unavailable');
  const mode = privacyMode(readiness.model, settings.cloudModeAccepted);
  const privacy = privacySummary({ mode, speech: readiness.speech.status, voice: settings.voice, noModelHere });
  const blocker = startBlocker({
    hasProblem: selected !== null,
    problemLoading: selectedId !== null && own.status === 'loading',
    mode,
    modelState: readiness.model.state,
    downloading: readiness.model.downloading,
  });

  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const startLock = useRef(false);
  const releaseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (releaseTimer.current !== null) clearTimeout(releaseTimer.current);
  }, []);

  const start = () => {
    // The lock is a ref so a double click cannot start two sessions before the first re-render.
    if (!selected || blocker !== null || startLock.current) return;
    startLock.current = true;
    setStarting(true);
    setStartError(null);
    const release = () => {
      releaseTimer.current = null;
      startLock.current = false;
      setStarting(false);
    };
    try {
      onStart(selected, offeredStyle(settings.style), { debug: settings.debug });
    } catch (err) {
      release();
      setStartError(`The interview could not start (${errorText(err)}). Try again.`);
      return;
    }
    releaseTimer.current = setTimeout(release, START_RELEASE_MS);
  };

  return (
    <div className="setup-screen">
      <SetupHeader backend={services.backend} onHistory={onHistory} onLaptop={!noModelHere} />
      <main className="setup-main">
        <section className="card setup-card" aria-labelledby="setup-ready-title">
          <h2 id="setup-ready-title"><span className="setup-step" aria-hidden="true">1</span>Get ready</h2>
          <ReadyChecklist
            readiness={readiness}
            cloudModeAccepted={settings.cloudModeAccepted}
            onCloudModeChange={setCloudMode}
          />
        </section>
        <section className="card setup-card setup-problem-card" aria-labelledby="setup-problem-title">
          <h2 id="setup-problem-title"><span className="setup-step" aria-hidden="true">2</span>Pick a problem</h2>
          <ProblemSection
            catalog={rows}
            own={own}
            selectedId={selected ? selected.id : null}
            onSelect={selectProblem}
            online={online}
          />
        </section>
        <section className="card setup-card" aria-labelledby="setup-style-title">
          <h2 id="setup-style-title"><span className="setup-step" aria-hidden="true">3</span>Interviewer</h2>
          <InterviewerOptions settings={settings} onChange={update} />
        </section>
      </main>
      <StartBar
        privacy={privacy}
        blocker={blocker}
        problemTitle={selected ? selected.title : null}
        demoMode={settings.debug}
        starting={starting}
        error={startError}
        onStart={start}
      />
    </div>
  );
}
