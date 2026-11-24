import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useOnline, useServices, useSettings } from '@/app/context';
import type { Settings, SetupScreenProps } from '@/contracts';
import { errorText } from '@/ui/components/errorText';
import { InterviewerOptions, offeredStyle } from './InterviewerOptions';
import { ModeChooser } from './ModeChooser';
import { privacyMode, privacySummary, shownMode, startBlocker } from './privacy';
import { buildCatalog } from './problems/catalog';
import { ProblemSection } from './problems/ProblemSection';
import { useOwnProblems } from './problems/useOwnProblems';
import { useReadiness } from './readiness';
import { ReadyChecklist } from './readiness/ReadyChecklist';
import { SetupHeader } from './SetupHeader';
import { useDeviceVoice } from './useDeviceVoice';
import { useHeadset } from './useHeadset';
import { StartBar } from './StartBar';
import './setup.css';

/** If the app is still showing Setup this long after Start, something upstream failed: let the user press again. */
const START_RELEASE_MS = 3000;

/** The first screen: get the machine ready, pick a problem, choose where the interviewer runs and its style, start. */
export function SetupScreen({ onStart, onHistory }: SetupScreenProps) {
  const services = useServices();
  const settings = useSettings();
  const online = useOnline();
  const readiness = useReadiness(services, online);
  const own = useOwnProblems(services.archive);
  const deviceVoice = useDeviceVoice(services.speaker);
  const headset = useHeadset();

  const catalog = useMemo(() => buildCatalog(services.problems, own.problems), [services.problems, own.problems]);
  // The picker renders from these public rows; full problems (with hidden notes) stay in byId.
  const rows = useMemo(() => ({ own: catalog.own, bank: catalog.bank }), [catalog]);
  const selectedId = settings.lastProblemId;
  const selected = selectedId ? catalog.byId.get(selectedId) ?? null : null;

  const update = useCallback((patch: Partial<Settings>) => services.updateSettings(patch), [services]);
  const selectProblem = useCallback((id: string | null) => services.updateSettings({ lastProblemId: id }), [services]);
  const createMicCheck = useCallback(() => services.createMicCheck(), [services]);
  // A running mic check is cancelled before the session starts: Chrome runs one recogniser at a time.
  const cancelMicCheck = useRef<(() => void) | null>(null);
  const registerMicCheck = useCallback((cancel: (() => void) | null) => { cancelMicCheck.current = cancel; }, []);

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
  const mode = privacyMode(readiness.model, settings);
  const chosenMode = shownMode(readiness.model, settings);
  const privacy = privacySummary({ mode, speech: readiness.speech.status, voice: settings.voice, noModelHere, deviceVoice });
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
    cancelMicCheck.current?.();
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
    // Capture phase: any click on Setup is the user gesture the Chinese-help downloads need.
    <div className="setup-screen" onClickCapture={(event) => readiness.zh.onGesture(event.target)}>
      <SetupHeader backend={services.backend} onHistory={onHistory} onLaptop={mode === 'private'} />
      <main className="setup-main">
        <section className="card setup-card" aria-labelledby="setup-ready-title">
          <h2 id="setup-ready-title"><span className="setup-step" aria-hidden="true">1</span>Get ready</h2>
          <ReadyChecklist readiness={readiness} interviewMode={chosenMode} createMicCheck={createMicCheck} onMicCheck={registerMicCheck} />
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
          <ModeChooser model={readiness.model} speech={readiness.speech.status} settings={settings} deviceVoice={deviceVoice} onChange={update} />
          <InterviewerOptions settings={settings} privateMode={mode === 'private'} deviceVoice={deviceVoice} headset={headset} onChange={update} />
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
