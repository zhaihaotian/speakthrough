// Routing: which backends a call may use, and in what order. Pure, so the privacy rules can be
// tested exhaustively. Remote Config can change a task's mode and the model chains; it can never
// send private data to the cloud, because the clamp here is decided before the mode is read.

import { CLOUD_ONLY_TASKS, DEFAULT_ROUTING, PRIVATE_TASKS } from '@/contracts';
import type { RoutingPolicy, RunOpts, TaskName } from '@/contracts';

/** Tasks the user is not waiting on turn by turn: they get the strong models and a long timeout. */
export const STRONG_TASKS: readonly TaskName[] = ['finalReport', 'generateProblem'];
export const INTERVIEWER_MODEL_CHAIN: readonly string[] = ['gemini-3.8-flash', 'gemini-3.5-flash-lite'];

/**
 * Wave 12: private tasks whose cloud leg needs RunOpts.consented (the user approved this very
 * payload in the report dialog), in every mode, cloud mode included. Without it they stay on the
 * device. With it the cloud goes first (one call) and the device is the fallback. `consented` means
 * nothing for any other task.
 */
export const CONSENT_TASKS: readonly TaskName[] = ['coachTurns'];

/** Wave 12: not strong (the interactive model chain), but one long answer: the strong timeout. */
const LONG_ANSWER_TASKS: readonly TaskName[] = ['coachTurns'];

export interface RouteFacts {
  online: boolean;
  /** True only in cloud mode: no on-device model and the user agreed on Setup. */
  cloudAllowedForPrivate: boolean;
}

export interface Route {
  /**
   * 'only': ONLY_ON_DEVICE, which never makes a network request.
   * 'prefer': PREFER_ON_DEVICE, where the SDK answers from the cloud if the model is unavailable.
   */
  device: 'none' | 'only' | 'prefer';
  /** Cloud models to walk, in order. Empty means no cloud attempt at all. */
  cloudModels: string[];
  order: 'device-first' | 'cloud-first';
  deviceTimeoutMs: number;
  cloudTimeoutMs: number;
  /** The cloud is forbidden for this call (privacy clamp or opts.deviceOnly). */
  clamped: boolean;
  cloudOnly: boolean;
}

function positive(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function chain(models: readonly string[] | undefined): string[] {
  const out: string[] = [];
  for (const model of models ?? []) {
    if (typeof model === 'string' && model.trim() && !out.includes(model.trim())) out.push(model.trim());
  }
  return out;
}

export function resolveRoute(task: TaskName, policy: RoutingPolicy, facts: RouteFacts, opts: RunOpts = {}): Route {
  const deviceTimeoutMs = positive(policy.onDeviceTimeoutMs, DEFAULT_ROUTING.onDeviceTimeoutMs);
  const strong = STRONG_TASKS.includes(task);
  const cloudTimeoutMs = strong || LONG_ANSWER_TASKS.includes(task)
    ? positive(policy.strongTimeoutMs, DEFAULT_ROUTING.strongTimeoutMs)
    : positive(policy.cloudTimeoutMs, DEFAULT_ROUTING.cloudTimeoutMs);
  // The model interviewer (lead mode) uses the stronger flash model: on replays of the owner's
  // interview flash-lite answered in ~1.1 s but misjudged code and gave the solution away; 3.8 flash
  // with no thinking budget answered in ~2.5 s and judged correctly (2026-11-26).
  const models = task === 'speak' ? chain([policy.ttsModel])
    : task === 'interviewerAct' ? chain(INTERVIEWER_MODEL_CHAIN)
      : chain(strong ? policy.strongModelChain : policy.cloudModelChain);

  if (CLOUD_ONLY_TASKS.includes(task)) {
    // Too hard or too long for the on-device model, whatever Remote Config says.
    const allowed = facts.online && !opts.deviceOnly;
    return {
      device: 'none', cloudModels: allowed ? models : [], order: 'cloud-first', deviceTimeoutMs, cloudTimeoutMs,
      clamped: Boolean(opts.deviceOnly), cloudOnly: true,
    };
  }

  const consentTask = CONSENT_TASKS.includes(task);
  const clamped = Boolean(opts.deviceOnly)
    || (consentTask ? !opts.consented : PRIVATE_TASKS.includes(task) && !facts.cloudAllowedForPrivate);
  const base = { deviceTimeoutMs, cloudTimeoutMs, clamped, cloudOnly: false };
  // The clamp comes first: no routing value and no option below can widen it.
  if (clamped) return { ...base, device: 'only', cloudModels: [], order: 'device-first' };

  const cloudModels = facts.online ? models : [];
  const mode = policy.tasks[task]?.mode ?? 'PREFER_ON_DEVICE';
  // Consented: the cloud writes it (one call), the device only when the cloud does not answer.
  // Remote Config may still keep it on the device.
  if (consentTask) {
    return mode === 'ONLY_ON_DEVICE'
      ? { ...base, device: 'only', cloudModels: [], order: 'device-first' }
      : { ...base, device: 'only', cloudModels, order: 'cloud-first' };
  }
  if (opts.forceCloud) return { ...base, device: 'none', cloudModels, order: 'cloud-first' };
  switch (mode) {
    case 'ONLY_ON_DEVICE':
      return { ...base, device: 'only', cloudModels: [], order: 'device-first' };
    case 'ONLY_IN_CLOUD':
      return { ...base, device: 'none', cloudModels, order: 'cloud-first' };
    case 'PREFER_IN_CLOUD':
      return { ...base, device: 'only', cloudModels, order: 'cloud-first' };
    case 'PREFER_ON_DEVICE':
    default:
      // Offline there is no cloud leg, so the hybrid mode would only fail slowly: ask the device alone.
      return { ...base, device: cloudModels.length > 0 ? 'prefer' : 'only', cloudModels, order: 'device-first' };
  }
}
