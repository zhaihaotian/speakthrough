import { useEffect, useRef, useState } from 'react';
import type { SessionActions, SessionView } from '@/contracts';
import { CodeEditor } from './CodeEditor';
import { errorText } from './format';
import { OutputPanel } from './OutputPanel';

export interface EditorCardProps {
  view: SessionView;
  actions: SessionActions;
  /** Ctrl+Enter inside the editor. */
  onAsk(): void;
}

export function EditorCard({ view, actions, onAsk }: EditorCardProps) {
  const live = view.status === 'live';
  const busy = view.running || view.judging;
  const [runError, setRunError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = () => {
    setRunError(null);
    const fail = (err: unknown) => {
      if (mounted.current) setRunError(errorText(err));
    };
    try {
      actions.run().catch(fail);
    } catch (err) {
      fail(err);
    }
  };

  return (
    <section className="card editor" aria-label="Code">
      <div className="tabs">
        <span className="mono">solution.py</span>
        <span className="ver" title="Saved each time you say you're done">{view.version > 0 ? `v${view.version}` : ''}</span>
        <span className="spacer" />
        {view.style.allowRun && (
          <button type="button" disabled={!live || busy || view.runner === 'loading'} onClick={run}>
            {view.running ? 'Running…' : '▶ Run'}{' '}
            <span className="badge local" title="Python runs in this browser. Running is not an AI call and does not upload your code.">⚡</span>
          </button>
        )}
        <button type="button" className="submit" disabled={!live || busy} onClick={() => actions.done()}>
          I'm done
        </button>
      </div>
      <CodeEditor value={view.code} onChange={(code) => actions.setCode(code)} onAsk={onAsk} readOnly={!live} />
      <OutputPanel
        view={view}
        live={live}
        runError={runError}
        onAddInput={(text) => actions.addCustomInput(text)}
        onRemoveInput={(index) => actions.removeCustomInput(index)}
      />
    </section>
  );
}
