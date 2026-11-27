import { useCallback, useEffect, useRef, useState } from 'react';
import type { MicCheck, MicCheckResult, SpeechEngine } from '@/contracts';
import { BusyButton } from '@/ui/components/BusyButton';
import { errorText } from '@/ui/components/errorText';
import { useMountedRef } from '@/ui/components/hooks';
import { Notice } from '@/ui/components/Notice';
import { ENGINE_NAME } from './engineText';

/** The MicCheck stops recording by itself after 10 s; the screen then asks for what it heard. */
export const MIC_CHECK_MAX_MS = 10000;

type Phase =
  | { kind: 'idle' }
  | { kind: 'starting' }
  | { kind: 'listening' }
  | { kind: 'hearing' }
  | { kind: 'done'; result: MicCheckResult }
  | { kind: 'failed'; reason: string };

const TEXT: Record<Phase['kind'], string> = {
  idle: 'Say one sentence and see what the engine hears.',
  starting: 'Opening the microphone…',
  listening: 'Listening. Say one sentence, then press Stop.',
  hearing: 'Hearing what you said…',
  done: '',
  failed: 'The test did not work.',
};

interface EngineTestProps {
  engine: SpeechEngine;
  /** The engine answers: the test can run. */
  ready: boolean;
  create(): MicCheck;
  /** Gets a function that ends a running test at once (Start calls it before the session opens the microphone). */
  onRegister?(cancel: (() => void) | null): void;
}

/** Calls fn and turns a synchronous throw into a rejected promise, so every failure takes one path. */
function settle<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return fn();
  } catch (err) {
    return Promise.reject(err);
  }
}

/** "Test: say one sentence" under the chosen engine: one line of what that engine heard. Keyed by the engine. */
export function EngineTest({ engine, ready, create, onRegister }: EngineTestProps) {
  const mounted = useMountedRef();
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const check = useRef<MicCheck | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopping = useRef(false);

  const release = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    check.current?.dispose();
    check.current = null;
  }, []);

  useEffect(() => release, [release]);

  const cancel = useCallback(() => {
    if (!check.current) return;
    release();
    stopping.current = false;
    if (mounted.current) setPhase({ kind: 'idle' });
  }, [mounted, release]);

  useEffect(() => {
    if (!onRegister) return undefined;
    onRegister(cancel);
    return () => onRegister(null);
  }, [onRegister, cancel]);

  const stop = useCallback(() => {
    const current = check.current;
    if (!current || stopping.current) return;
    stopping.current = true;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    setPhase({ kind: 'hearing' });
    settle(() => current.stop()).then(
      (result) => { if (mounted.current && check.current === current) setPhase({ kind: 'done', result }); },
      (err: unknown) => { if (mounted.current && check.current === current) setPhase({ kind: 'failed', reason: errorText(err) }); },
    ).finally(() => {
      stopping.current = false;
      if (check.current === current) release();
    });
  }, [mounted, release]);

  const start = useCallback(() => {
    release();
    stopping.current = false;
    let current: MicCheck;
    try {
      current = create();
    } catch (err) {
      setPhase({ kind: 'failed', reason: errorText(err) });
      return;
    }
    check.current = current;
    setPhase({ kind: 'starting' });
    // start() runs inside the click: Chrome opens the microphone only on a user gesture.
    settle(() => current.start(engine)).then(
      () => {
        if (!mounted.current || check.current !== current) return;
        setPhase({ kind: 'listening' });
        timer.current = setTimeout(stop, MIC_CHECK_MAX_MS);
      },
      (err: unknown) => {
        if (!mounted.current || check.current !== current) return;
        setPhase({ kind: 'failed', reason: errorText(err) });
        release();
      },
    );
  }, [create, engine, mounted, release, stop]);

  const busy = phase.kind === 'starting' || phase.kind === 'hearing';
  const action = phase.kind === 'listening'
    ? <button type="button" className="btn small primary" onClick={stop}>Stop</button>
    : (
      <BusyButton
        className="small"
        busy={busy}
        busyLabel={phase.kind === 'hearing' ? 'Hearing…' : 'Starting…'}
        disabled={!ready}
        onClick={start}
      >
        {phase.kind === 'done' || phase.kind === 'failed' ? 'Test again' : 'Test: say one sentence'}
      </BusyButton>
    );

  return (
    <div className="engine-test">
      <div className="engine-test-head">
        {action}
        <span className="muted" aria-live="polite">{ready ? TEXT[phase.kind] : 'The test can run once this engine is ready.'}</span>
      </div>
      {phase.kind === 'done' && <TestResult engine={engine} result={phase.result} />}
      {phase.kind === 'failed' && <Notice tone="error">{phase.reason}</Notice>}
    </div>
  );
}

function TestResult({ engine, result }: { engine: SpeechEngine; result: MicCheckResult }) {
  return (
    <div className="mic-result" aria-live="polite">
      {result.heard !== null && (
        <p><span className="muted">{ENGINE_NAME[engine]} heard: </span>{result.heard || <em>nothing</em>}</p>
      )}
      {result.problem && <Notice tone="warn">{result.problem}</Notice>}
    </div>
  );
}
