// Dev page (open with ?evals): runs the labelled prompt set against the real models in this
// browser and prints accuracy and latency per task. Used to tune the on-device prompts.

import { useState } from 'react';
import { runEvals } from '@/ai/evals';
import { useServices } from '@/app/context';

export function Evals() {
  const { ai, meter } = useServices();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [result, setResult] = useState('');

  const run = async () => {
    setBusy(true);
    setResult('');
    meter.reset();
    try {
      const report = await runEvals(ai, (message: string) => setProgress(message));
      const text = JSON.stringify({ report, meter: meter.snapshot() }, null, 2);
      setResult(text);
      (window as unknown as { __evals?: unknown }).__evals = { report, meter: meter.snapshot() };
    } catch (err) {
      setResult(`Evals failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ padding: 16, overflow: 'auto', height: '100vh' }}>
      <h2 style={{ marginTop: 0 }}>Prompt evals</h2>
      <p className="muted">Runs every labelled case through the AI client in this browser (on-device when available).</p>
      <div className="row">
        <button className="btn primary" disabled={busy} onClick={() => void run()}>{busy ? 'Running…' : 'Run evals'}</button>
        <span className="muted" id="evals-progress">{progress}</span>
      </div>
      <pre className="mono" id="evals-result" style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>{result}</pre>
    </div>
  );
}
