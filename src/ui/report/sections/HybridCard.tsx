import type { MeterSnapshot } from '@/contracts';
import { Disclosure } from '../Disclosure';
import { avgSuffix, hybridCounts, hybridSentences, plural, taskRows, voiceText } from '../format';

/**
 * Counts and latencies exactly as telemetry recorded them for this session; nothing here is a
 * constant. On-device and cloud are model inference, and the share is computed over those two
 * only. The interviewer's voice is listed apart.
 */
export function HybridCard({ hybrid, cloudNote }: { hybrid: MeterSnapshot; cloudNote: string }) {
  const counts = hybridCounts(hybrid);
  const rows = taskRows(hybrid);

  return (
    <section className="card" aria-labelledby="rp-hybrid">
      <h3 id="rp-hybrid">Where the AI ran</h3>
      <div className="hyb">
        <span className="badge local" title="AI model calls that ran on this device">
          ⚡ {counts.onDevice} on-device{avgSuffix(counts.avgOnDeviceMs)}
        </span>
        <span className="badge cloud" title="AI model calls that ran in the cloud (the voice is not counted here)">
          ☁ {counts.cloud} cloud{avgSuffix(counts.avgCloudMs)}
        </span>
        {counts.voice > 0 && (
          <span className="badge plain" title="Interviewer lines read aloud by the cloud voice. Not counted as cloud inference.">
            🔊 {voiceText(counts)}
          </span>
        )}
        {counts.rule > 0 && (
          <span className="badge plain" title="Decided by fixed rules, no AI model">{plural(counts.rule, 'rule decision')}</span>
        )}
      </div>
      <p>{hybridSentences(counts).join(' ')}</p>
      {cloudNote.trim() && <p className="rp-text rp-cloudnote">{cloudNote.trim()}</p>}
      {rows.length > 0 && (
        <Disclosure show="Show the count per task" hide="Hide the count per task" className="rp-tasks">
          <table>
            <thead>
              <tr>
                <th scope="col">Task</th>
                <th scope="col">⚡ On-device</th>
                <th scope="col">☁ Cloud</th>
                <th scope="col">Rule</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.task}>
                  <th scope="row">{row.label}</th>
                  <td>{row.onDevice}</td>
                  <td>{row.cloud}</td>
                  <td>{row.rule}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Disclosure>
      )}
    </section>
  );
}
