import { useState } from 'react';
import type { FormEvent } from 'react';
import type { JudgeResult, RunCaseResult, RunResult, SessionView } from '@/contracts';
import { caseStatus, runSeconds, runnerNote } from './format';

export interface OutputPanelProps {
  view: Pick<SessionView, 'runner' | 'running' | 'runResult' | 'customInputs' | 'style' | 'version' | 'debug'>;
  live: boolean;
  /** A rejected `actions.run()`, shown until the next run. */
  runError: string | null;
  onAddInput(text: string): void;
  onRemoveInput(index: number): void;
}

/** Under the editor: runner state, the last Run, the candidate's own inputs. Hidden tests only in demo mode. */
export function OutputPanel({ view, live, runError, onAddInput, onRemoveInput }: OutputPanelProps) {
  const { style, debug } = view;
  return (
    <section className="out mono" aria-label="Output">
      {style.allowRun ? (
        <>
          <RunOutput view={view} runError={runError} />
          <CustomInputs inputs={view.customInputs} disabled={!live} onAdd={onAddInput} onRemove={onRemoveInput} />
        </>
      ) : (
        <div className="empty">
          Running code is off for this interview, as in a shared document. Trace your code by hand and say what
          you see.
        </div>
      )}
      {debug.enabled && debug.lastJudge !== null && <HiddenTests judge={debug.lastJudge} version={view.version} />}
    </section>
  );
}

function RunOutput({ view, runError }: Pick<OutputPanelProps, 'view' | 'runError'>) {
  const note = runnerNote(view.runner, view.running);
  const result = view.runResult;
  return (
    <div className="runout">
      {/* Always in the DOM (empty when there is nothing to say), so a change is announced. */}
      <div className={`runnote${view.runner === 'error' ? ' bad' : ''}`} role="status">{note ?? ''}</div>
      {runError !== null && <div className="runnote bad" role="alert">Run failed: {runError}</div>}
      <div aria-live="polite">
        {result === null ? (
          <div className="empty">
            ▶ Run tests your code on the examples and on your own inputs. Output and errors show here.
          </div>
        ) : (
          <RunResultView result={result} stale={view.running} />
        )}
      </div>
    </div>
  );
}

function RunResultView({ result, stale }: { result: RunResult; stale: boolean }) {
  const customs = result.cases.filter((c) => c.custom).length;
  return (
    <div className={stale ? 'stale' : undefined}>
      <div className="head">Run · examples{customs > 0 ? ` + your input${customs > 1 ? 's' : ''}` : ''}</div>
      {result.fatal !== null && <pre className="trace">{result.fatal}</pre>}
      {result.cases.map((c, i) => <CaseRow key={i} c={c} />)}
      {result.timedOut && <div className="runnote bad">Stopped: the code took too long.</div>}
      <div className="foot">Ran in this browser in {runSeconds(result.totalMs)}.</div>
    </div>
  );
}

function CaseRow({ c }: { c: RunCaseResult }) {
  const status = caseStatus(c);
  return (
    <div className="case">
      <div className="row" title={`${runSeconds(c.ms)}`}>
        <span className="in">{c.input}{c.custom ? ' (your input)' : ''}</span>
        <span className={`st ${status.cls}`.trimEnd()}>{status.text}</span>
      </div>
      {c.stdout !== '' && (
        <pre className="stdout"><span className="lbl">printed</span>{c.stdout}</pre>
      )}
      {c.error !== null && <pre className="trace">{c.error}</pre>}
    </div>
  );
}

interface CustomInputsProps {
  inputs: string[];
  disabled: boolean;
  onAdd(text: string): void;
  onRemove(index: number): void;
}

function CustomInputs({ inputs, disabled, onAdd, onRemove }: CustomInputsProps) {
  const [draft, setDraft] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (text === '') return;
    onAdd(text);
    setDraft('');
  };
  return (
    <div className="inputs">
      <div className="head">Your inputs</div>
      {inputs.length > 0 && (
        <ul className="inputlist">
          {inputs.map((input, i) => (
            <li key={`${i}-${input}`}>
              <span>{input}</span>
              <button type="button" disabled={disabled} aria-label={`Remove input ${input}`} onClick={() => onRemove(i)}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="inputform" onSubmit={submit}>
        <label className="sr-only" htmlFor="room-custom-input">Add your own input, as Python values</label>
        <input
          id="room-custom-input"
          type="text"
          className="mono"
          value={draft}
          disabled={disabled}
          placeholder={'"abc"  or  [1, 2, 3], 5'}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button type="submit" disabled={disabled || draft.trim() === ''}>Add</button>
      </form>
    </div>
  );
}

/** Demo mode only: what the silent judge saw. The candidate never gets this during a real interview. */
function HiddenTests({ judge, version }: { judge: JudgeResult; version: number }) {
  const large = judge.tests.find((t) => t.kind === 'large');
  // The large test has its own row below, with the timing.
  const failing = judge.tests.filter((t) => !t.ok && t !== large);
  return (
    <div className="hiddentests">
      <div className="head">🔒 Hidden tests{version > 0 ? ` · v${version}` : ''} · demo only</div>
      {judge.fatal !== null && <pre className="trace">{judge.fatal}</pre>}
      <div className="row">
        <span className="in">{judge.total} tests</span>
        <span className={`st ${judge.allPassed ? 'ok' : 'bad'}`}>
          {judge.passed} / {judge.total} {judge.allPassed ? '✓' : '✗'}
        </span>
      </div>
      {failing.map((t) => (
        <div className="row" key={t.index}>
          <span className="in">{t.label}</span>
          <span className="st bad">
            {t.error !== null ? 'error ✗' : `expected ${t.expected}, got ${t.got ?? 'nothing'} ✗`}
          </span>
        </div>
      ))}
      {large && (
        <div className="row">
          <span className="in">large input: {large.label}</span>
          <span className={`st ${!large.ok ? 'bad' : large.tooSlow ? 'slow' : 'ok'}`}>
            {/* Its values are too long to print; a failure still has to read as one. */}
            {!large.ok ? (large.error !== null ? 'error ✗ ' : 'wrong answer ✗ ') : large.tooSlow ? 'too slow ⏱ ' : ''}
            {runSeconds(large.ms)}
            {large.refMs !== null ? ` (reference ${runSeconds(large.refMs)})` : ''}
          </span>
        </div>
      )}
      <div className="foot">The candidate never sees this panel. All results are listed in the report.</div>
    </div>
  );
}
