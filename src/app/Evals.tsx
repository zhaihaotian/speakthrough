// Dev page (open with ?evals): runs the labelled prompt set against the real models in this
// browser and prints accuracy and latency per task. Used to tune the on-device prompts.
// v0.3: interviewerTurn runs on both engines (the services allow the cloud brain on this page), and
// a file input takes synthetic clips for hearTurn (runHearEvals). The clips stay out of git.

import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { runEvals, runHearEvals } from '@/ai/evals';
import type { HearClip } from '@/ai/evals';
import { useServices } from '@/app/context';

/** One manifest row: which WAV file, what was said, and the terms hearing must keep. */
interface ManifestRow {
  file: string;
  script: string;
  mustContain?: string[];
}

/**
 * Pairs the picked WAV files with a manifest (`clips.json`: [{ file, script, mustContain }]).
 * Without a manifest a clip's script is the text file of the same name (`a.wav` + `a.txt`).
 */
export async function clipsFromFiles(files: readonly File[]): Promise<HearClip[]> {
  const byName = new Map(files.map((f) => [f.name, f]));
  const manifestFile = files.find((f) => f.name.endsWith('.json'));
  const rows: ManifestRow[] = manifestFile
    ? JSON.parse(await manifestFile.text()) as ManifestRow[]
    : await Promise.all(files.filter((f) => f.name.endsWith('.wav')).map(async (f) => {
      const script = byName.get(f.name.replace(/\.wav$/, '.txt'));
      return { file: f.name, script: script ? (await script.text()).trim() : '' };
    }));
  const clips: HearClip[] = [];
  for (const row of rows) {
    const audio = byName.get(row.file);
    if (audio) clips.push({ name: row.file, audio, script: row.script, mustContain: row.mustContain ?? [] });
  }
  return clips;
}

export function Evals() {
  const { ai, meter } = useServices();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [result, setResult] = useState('');

  const report = async (work: () => Promise<unknown>, key: string) => {
    setBusy(true);
    setResult('');
    meter.reset();
    try {
      const value = await work();
      const out = { report: value, meter: meter.snapshot() };
      setResult(JSON.stringify(out, null, 2));
      (window as unknown as Record<string, unknown>)[key] = out;
    } catch (err) {
      setResult(`Evals failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const run = () => report(() => runEvals(ai, (message: string) => setProgress(message)), '__evals');

  const hear = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    event.target.value = '';
    if (files.length === 0) return;
    void report(async () => {
      const clips = await clipsFromFiles(files);
      if (clips.length === 0) throw new Error('No clip matched: pick the WAV files with clips.json, or each WAV with its .txt script.');
      // Item 18 reads `withinDeadline` (the production 2.5 s), not `answered`.
      return runHearEvals(clips, ai, (message: string) => setProgress(message));
    }, '__hearEvals');
  };

  return (
    <div style={{ padding: 16, overflow: 'auto', height: '100vh' }}>
      <h2 style={{ marginTop: 0 }}>Prompt evals</h2>
      <p className="muted">Runs every labelled case through the AI client in this browser (on-device when available; the brain on both engines).</p>
      <div className="row">
        <button className="btn primary" disabled={busy} onClick={() => void run()}>{busy ? 'Running…' : 'Run evals'}</button>
        <label className="btn">
          Hearing clips…
          <input type="file" accept=".wav,.json,.txt" multiple disabled={busy} onChange={hear} style={{ display: 'none' }} />
        </label>
        <span className="muted" id="evals-progress">{progress}</span>
      </div>
      <pre className="mono" id="evals-result" style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>{result}</pre>
    </div>
  );
}
