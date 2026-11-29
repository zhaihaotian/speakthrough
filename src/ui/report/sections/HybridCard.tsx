import type { MeterSnapshot } from '@/contracts';
import { Icon } from '@/ui/components/Icon';
import { Disclosure } from '../Disclosure';
import { avgSuffix, hybridCounts, hybridSentence, taskRows } from '../format';

/**
 * Counts and latencies exactly as telemetry recorded them for this session; nothing here is a
 * constant.
 */
export function HybridCard({ hybrid }: { hybrid: MeterSnapshot }) {
  const counts = hybridCounts(hybrid);
  const rows = taskRows(hybrid);

  return (
    <section className="card" aria-labelledby="rp-hybrid">
      <h3 id="rp-hybrid">Where the AI ran</h3>
      <div className="hyb">
        <span className="badge local" title="AI model calls that ran on this device">
          <Icon name="device" />{counts.onDevice} on-device{avgSuffix(counts.avgOnDeviceMs)}
        </span>
        <span className="badge cloud" title="AI model calls that ran in the cloud">
          <Icon name="cloud" />{counts.cloud} cloud{avgSuffix(counts.avgCloudMs)}
        </span>
      </div>
      <p>{hybridSentence(counts)}</p>
      {rows.length > 0 && (
        <Disclosure show="Show the count per task" hide="Hide the count per task" className="rp-tasks">
          <table>
            <thead>
              <tr>
                <th scope="col">Task</th>
                <th scope="col"><Icon name="device" />On-device</th>
                <th scope="col"><Icon name="cloud" />Cloud</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.task}>
                  <th scope="row">{row.label}</th>
                  <td>{row.onDevice}</td>
                  <td>{row.cloud}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Disclosure>
      )}
    </section>
  );
}
