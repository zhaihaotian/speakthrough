import type { MeterSnapshot } from '@/contracts';
import { Disclosure } from '../Disclosure';
import { avgSuffix, onDeviceShare, percent, plural, taskRows } from '../format';

/** Counts and latencies exactly as telemetry recorded them for this session; nothing here is a constant. */
export function HybridCard({ hybrid, cloudNote }: { hybrid: MeterSnapshot; cloudNote: string }) {
  const share = onDeviceShare(hybrid.onDevice, hybrid.cloud);
  const rows = taskRows(hybrid);
  const nothing = hybrid.onDevice + hybrid.cloud + hybrid.rule === 0;

  return (
    <section className="card" aria-labelledby="rp-hybrid">
      <h3 id="rp-hybrid">Where the AI ran</h3>
      <div className="hyb">
        <span className="badge local">⚡ {hybrid.onDevice} on-device{avgSuffix(hybrid.avgOnDeviceMs)}</span>
        <span className="badge cloud">☁ {hybrid.cloud} cloud{avgSuffix(hybrid.avgCloudMs)}</span>
        {hybrid.rule > 0 && (
          <span className="badge plain" title="Decided by fixed rules, no AI model">{plural(hybrid.rule, 'rule decision')}</span>
        )}
      </div>
      <p>
        {nothing
          ? 'No AI calls were recorded for this session. '
          : share !== null && `${percent(share)} of the AI model calls ran on this device. `}
        {cloudNote}
      </p>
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
