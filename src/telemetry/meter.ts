// The Hybrid meter: where each AI call actually ran, and the call log.
//
// Everything the UI shows about on-device vs cloud comes from the records handed to this object.
// Counts and averages cover calls that produced an answer (`ok: true`): a failed call has no
// `response.inferenceSource`, so counting it would claim a model ran when none answered.

import type {
  AiSource, CallRecord, CreateMeter, Meter, MeterSnapshot, PrivacyEntry, TaskName,
} from '@/contracts';

/** Where a call ran: the two headline totals, and the per-task columns of the report. */
type Bucket = 'onDevice' | 'cloud';
type Counts = Record<Bucket, number>;

const BUCKET: Record<AiSource, Bucket> = { on_device: 'onDevice', cloud: 'cloud' };

const NO_COUNTS: Counts = { onDevice: 0, cloud: 0 };

function isAiSource(value: unknown): value is AiSource {
  return value === 'on_device' || value === 'cloud';
}

function mean(sum: number, n: number): number | null {
  return n === 0 ? null : Math.round(sum / n);
}

function noTotals(): Counts {
  return { onDevice: 0, cloud: 0 };
}

function noLatency(): Record<Bucket, { sum: number; n: number }> {
  return { onDevice: { sum: 0, n: 0 }, cloud: { sum: 0, n: 0 } };
}

export const createMeter: CreateMeter = (): Meter => {
  // Each subscription gets its own entry, so subscribing the same function twice works as two.
  const listeners = new Set<{ cb: () => void }>();

  let totals = noTotals();
  let perTask = new Map<TaskName, Counts>();
  // Latency sums cover only successful calls with a usable (finite, non-negative) latency.
  let latency = noLatency();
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

      const task = perTask.get(call.task) ?? NO_COUNTS;
      perTask.set(call.task, { ...task, [bucket]: task[bucket] + 1 });

      if (Number.isFinite(call.latencyMs) && call.latencyMs >= 0) {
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
      // Every counted call is in perTask, so these two say whether anything was ever recorded.
      if (entries.length === 0 && perTask.size === 0) return;
      totals = noTotals();
      perTask = new Map();
      latency = noLatency();
      entries = [];
      current = build();
      notify();
    },
  };
};
