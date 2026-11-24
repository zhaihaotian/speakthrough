// Telemetry contract: drives the Hybrid meter and the privacy log. Numbers shown in the UI must
// come only from these records, never from constants.

import type { TaskName } from './ai';

/** Where an AI call actually ran. 'rule' = answered by deterministic code, no model involved. */
export type AiSource = 'on_device' | 'cloud' | 'rule';

export interface CallRecord {
  /** Seconds since the interview started (0 before it starts). */
  t: number;
  task: TaskName;
  source: AiSource;
  latencyMs: number;
  /** Cloud model name when source is 'cloud'. */
  model?: string;
  ok: boolean;
  /** True when the on-device attempt failed or timed out and the cloud answered instead. */
  fellBack?: boolean;
  /**
   * v0.3: a speculative call (hearTurn started at about 600 ms of silence). Counted like any other
   * call when it answered, even if the session then did not use the answer. `discarded`: the caller
   * aborted it before it answered (speech resumed); recorded with ok false, so the meter does not
   * count it.
   */
  speculative?: boolean;
  discarded?: boolean;
}

/**
 * Counts successful calls only (`ok: true`). The interviewer's voice is counted apart from model
 * inference: `cloud` is cloud text inference (review, report, problem generation, cloud-mode tasks)
 * and never includes the `speak` task; `voice` is the number of lines spoken by the cloud voice.
 */
export interface MeterSnapshot {
  onDevice: number;
  cloud: number;
  /** Lines spoken by the cloud voice (task 'speak'). Not part of `cloud`. */
  voice: number;
  rule: number;
  /** Mean latency of on-device calls, ms; null when there were none. */
  avgOnDeviceMs: number | null;
  /** Mean latency of cloud text-inference calls (not voice), ms. */
  avgCloudMs: number | null;
  /** Mean time to first audio of cloud voice lines, ms. */
  avgVoiceMs: number | null;
  /** Per-task counts, for the report. */
  byTask: Partial<Record<TaskName, { onDevice: number; cloud: number; rule: number }>>;
}

/** One line of the privacy log: what happened to which data, and where. */
export interface PrivacyEntry {
  t: number;
  where: 'device' | 'cloud';
  /** Short English label: 'Speech → text', 'Hidden tests', 'Complexity check', 'Report'. */
  what: string;
  /** What data was involved: 'your voice', 'your code + the problem'. */
  data: string;
}
// v0.3 rows: { where: 'device', what: 'Hearing', data: 'your voice (one turn)' } per hearTurn call;
// { where: 'cloud', what: 'Interviewer turn', data: 'your words + code + test results' } per cloud
// interviewerTurn (hybrid); { where: 'device', what: 'Interviewer turn', data: 'your words + code' }.
// The meter's byTask covers the two new tasks; the engine switch is SessionView.interviewer.

export interface Meter {
  record(call: CallRecord): void;
  privacy(entry: PrivacyEntry): void;
  snapshot(): MeterSnapshot;
  privacyLog(): PrivacyEntry[];
  subscribe(cb: () => void): () => void;
  reset(): void;
}

export const EMPTY_METER: MeterSnapshot = {
  onDevice: 0, cloud: 0, voice: 0, rule: 0, avgOnDeviceMs: null, avgCloudMs: null, avgVoiceMs: null, byTask: {},
};
