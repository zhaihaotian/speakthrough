// The Hybrid meter: where each AI call actually ran, and the privacy log.
//
// Everything the UI shows about on-device vs cloud comes from the records handed to this object.
// Counts and averages cover calls that produced an answer (`ok: true`): a failed call has no
// `response.inferenceSource`, so counting it would claim a model ran when none answered.

import type {
  AiSource, CallRecord, CreateMeter, Meter, MeterSnapshot, PrivacyEntry, TaskName,
} from '@/contracts';

type Bucket = 'onDevice' | 'cloud' | 'rule';
type Counts = Record<Bucket, number>;

const BUCKET: Record<AiSource, Bucket> = { on_device: 'onDevice', cloud: 'cloud', rule: 'rule' };

function isAiSource(value: unknown): value is AiSource {
  return value === 'on_device' || value === 'cloud' || value === 'rule';
}

function mean(sum: number, n: number): number | null {
  return n === 0 ? null : Math.round(sum / n);
}

export const createMeter: CreateMeter = (): Meter => {
  // Each subscription gets its own entry, so subscribing the same function twice works as two.
  const listeners = new Set<{ cb: () => void }>();

  let totals: Counts = { onDevice: 0, cloud: 0, rule: 0 };
  let perTask = new Map<TaskName, Counts>();
  // Latency sums cover only successful calls with a usable (finite, non-negative) latency.
  let latency = { onDevice: { sum: 0, n: 0 }, cloud: { sum: 0, n: 0 } };
  let entries: PrivacyEntry[] = [];
  let current: MeterSnapshot = build();

  function build(): MeterSnapshot {
    const byTask: MeterSnapshot['byTask'] = {};
    for (const [task, counts] of perTask) byTask[task] = { ...counts };
    return {
      ...totals,
      avgOnDeviceMs: mean(latency.onDevice.sum, latency.onDevice.n),
      avgCloudMs: mean(latency.cloud.sum, latency.cloud.n),
      byTask,
    };
  }

  function notify(): void {
    for (const listener of [...listeners]) {
      try {
        listener.cb();
      } catch (err) {
        // One broken subscriber must not stop the others (or the AI call that is recording).
        console.error('[meter] subscriber threw', err);
      }
    }
  }

  return {
    record(call: CallRecord): void {
      if (!call.ok || !isAiSource(call.source)) return;
      const bucket = BUCKET[call.source];
      totals = { ...totals, [bucket]: totals[bucket] + 1 };

      const task = perTask.get(call.task) ?? { onDevice: 0, cloud: 0, rule: 0 };
      perTask.set(call.task, { ...task, [bucket]: task[bucket] + 1 });

      if (bucket !== 'rule' && Number.isFinite(call.latencyMs) && call.latencyMs >= 0) {
        latency[bucket].sum += call.latencyMs;
        latency[bucket].n += 1;
      }
      current = build();
      notify();
    },

    privacy(entry: PrivacyEntry): void {
      // Copy on write: an array already handed out by privacyLog() never changes under its reader.
      entries = [...entries, { ...entry }];
      notify();
    },

    snapshot: () => current,
    privacyLog: () => entries,

    subscribe(cb: () => void): () => void {
      const listener = { cb };
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },

    reset(): void {
      const hadData = entries.length > 0 || perTask.size > 0;
      totals = { onDevice: 0, cloud: 0, rule: 0 };
      perTask = new Map();
      latency = { onDevice: { sum: 0, n: 0 }, cloud: { sum: 0, n: 0 } };
      if (!hadData) return;
      entries = [];
      current = build();
      notify();
    },
  };
};
