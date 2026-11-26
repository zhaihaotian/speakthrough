import { useCallback, useEffect, useRef, useState } from 'react';
import type { MicCheck, MicCheckResult } from '@/contracts';
import { BusyButton } from '@/ui/components/BusyButton';
import { errorText } from '@/ui/components/errorText';
import { useMountedRef } from '@/ui/components/hooks';
import { Notice } from '@/ui/components/Notice';
import type { StatusTone } from '@/ui/components/StatusIcon';
import { ReadyRow } from './ReadyRow';

/** The MicCheck stops listening by itself after 10 s; the screen then asks for what it heard. */
export const MIC_CHECK_MAX_MS = 10000;

type Phase =
  | { kind: 'idle' }
  | { kind: 'starting' }
  | { kind: 'listening' }
  | { kind: 'hearing' }
  | { kind: 'done'; result: MicCheckResult }
  | { kind: 'failed'; reason: string };

const TEXT: Record<Phase['kind'], { tone: StatusTone; text: string }> = {
  idle: { tone: 'todo', text: 'Say one sentence and see what the app hears.' },
  starting: { tone: 'busy', text: 'Opening the microphone…' },
  listening: { tone: 'busy', text: 'Listening. Say one sentence, then press Stop.' },
  hearing: { tone: 'busy', text: 'Checking what was heard…' },
  done: { tone: 'ok', text: 'Here is what the app heard.' },
  failed: { tone: 'warn', text: 'The microphone check did not work.' },
};

/** P1: a one-sentence microphone check that shows the draft recogniser's and Gemini Nano's words. */
interface MicCheckRowProps {
  create(): MicCheck;
  /** Gets a function that ends a running check at once (Setup calls it before the session starts). */
  onRegister?(cancel: (() => void) | null): void;
  /**
   * Wave 12b: the local speech server answered. The clip then goes to it first and to Gemini Nano
   * only when it fails, and the result does not say which one heard it: the label names neither.
   */
  localServer?: boolean;
}

/** Calls fn and turns a synchronous throw into a rejected promise, so every failure takes one path. */
function settle<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return fn();
  } catch (err) {
    return Promise.reject(err);
  }
}

export function MicCheckRow({ create, onRegister, localServer = false }: MicCheckRowProps) {
  const mounted = useMountedRef();
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [draft, setDraft] = useState('');
  const check = useRef<MicCheck | null>(null);
  const unsubscribe = useRef<(() => void) | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopping = useRef(false);

  const release = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    unsubscribe.current?.();
    unsubscribe.current = null;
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
    setDraft('');
    let current: MicCheck;
    try {
      current = create();
    } catch (err) {
      setPhase({ kind: 'failed', reason: errorText(err) });
      return;
    }
    check.current = current;
    unsubscribe.current = current.onDraft((text) => { if (mounted.current && check.current === current) setDraft(text); });
    setPhase({ kind: 'starting' });
    // start() is called inside the click: the browser only opens the microphone on a user gesture.
    settle(() => current.start()).then(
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
  }, [create, mounted, release, stop]);

  const { tone, text } = TEXT[phase.kind];
  const busy = phase.kind === 'starting' || phase.kind === 'hearing';
  const action = phase.kind === 'listening'
    ? <button type="button" className="btn small primary" onClick={stop}>Stop</button>
    : (
      <BusyButton className="small" busy={busy} busyLabel={phase.kind === 'hearing' ? 'Checking…' : 'Starting…'} onClick={start}>
        {phase.kind === 'done' || phase.kind === 'failed' ? 'Check again' : 'Check your microphone'}
      </BusyButton>
    );

  return (
    <ReadyRow tone={tone} title="Microphone" text={text} action={action}>
      {(phase.kind === 'listening' || phase.kind === 'hearing') && (
        <p className="mic-draft" aria-live="polite">{draft || <span className="muted">…</span>}</p>
      )}
      {phase.kind === 'done' && <MicResult result={phase.result} localServer={localServer} />}
      {phase.kind === 'failed' && <Notice tone="error">{phase.reason}</Notice>}
    </ReadyRow>
  );
}

function MicResult({ result, localServer }: { result: MicCheckResult; localServer: boolean }) {
  return (
    <div className="mic-result">
      <p><span className="muted">Recogniser heard: </span>{result.draft || <em>nothing</em>}</p>
      {result.heard !== null
        ? <p><span className="muted">{localServer ? 'Heard on this computer: ' : 'Gemini Nano heard: '}</span>{result.heard || <em>nothing</em>}</p>
        : !result.problem && <p className="muted">{localServer ? 'The clip could not be heard on this computer.' : 'Gemini Nano could not listen on this device.'}</p>}
      {result.problem && <Notice tone="warn">{result.problem}</Notice>}
    </div>
  );
}
