// Routing: where each task runs, from a fixed table (wave 13: one engine per task, no fallback).
// Cloud tasks run ONLY_IN_CLOUD on their one model, device tasks ONLY_ON_DEVICE on Gemini Nano, and
// hearTurn on the speech engine its call names. Remote Config may set a cloud task's model name and
// the timeouts; it cannot add a second model or move a task. Pure, so the table is tested whole.

import { CLOUD_TASKS, DEFAULT_ROUTING, DEVICE_TASKS } from '@/contracts';
import type { CloudTaskName, DeviceTaskName, RoutingPolicy, TaskName } from '@/contracts';

/**
 * How a cloud task retries its one model: 'interactive' = one try, plus one quick retry when the
 * model said "busy" at once; 'patient' = rounds with backoff inside an overall budget (cloudRun.ts).
 */
export type Patience = 'interactive' | 'patient';

export interface CloudRoute { where: 'cloud'; model: string; timeoutMs: number; patience: Patience }
export interface DeviceRoute { where: 'device'; timeoutMs: number }
export type Route = CloudRoute | DeviceRoute | { where: 'speech' };

/** Nobody waits on these turn by turn, and a failure costs the whole result: patient retries, long timeout. */
const PATIENT_TASKS: readonly CloudTaskName[] = ['finalReport', 'generateProblem'];
/** One long answer the report waits on beside finalReport: the long timeout, interactive retries. */
const LONG_ANSWER_TASKS: readonly CloudTaskName[] = ['coachTurns'];

function positive(value: number, byDefault: number): number {
  return Number.isFinite(value) && value > 0 ? value : byDefault;
}

export function isCloudTask(task: TaskName): task is CloudTaskName {
  return (CLOUD_TASKS as readonly TaskName[]).includes(task);
}

export function isDeviceTask(task: TaskName): task is DeviceTaskName {
  return (DEVICE_TASKS as readonly TaskName[]).includes(task);
}

export function resolveRoute(task: TaskName, policy: RoutingPolicy): Route {
  if (isDeviceTask(task)) return deviceRoute(policy);
  return isCloudTask(task) ? cloudRoute(task, policy) : { where: 'speech' };
}

/** Every device task: Gemini Nano with the same per-call timeout. */
export function deviceRoute(policy: RoutingPolicy): DeviceRoute {
  return { where: 'device', timeoutMs: positive(policy.onDeviceTimeoutMs, DEFAULT_ROUTING.onDeviceTimeoutMs) };
}

export function cloudRoute(task: CloudTaskName, policy: RoutingPolicy): CloudRoute {
  const patient = PATIENT_TASKS.includes(task);
  const timeoutMs = patient || LONG_ANSWER_TASKS.includes(task)
    ? positive(policy.strongTimeoutMs, DEFAULT_ROUTING.strongTimeoutMs)
    : positive(policy.cloudTimeoutMs, DEFAULT_ROUTING.cloudTimeoutMs);
  return { where: 'cloud', model: policy.models[task], timeoutMs, patience: patient ? 'patient' : 'interactive' };
}
