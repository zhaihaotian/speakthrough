// A task is data plus four small functions. The client supplies the routing, timeouts and
// telemetry; a task only knows how to ask its question and how to read the answer.

import type { TaskIO, TaskName } from '@/contracts';
import type { JsonSchema } from '../schema';

/**
 * Every task that goes through the routed text path (router.ts, Firebase hybrid inference). 'speak'
 * is audio and has its own path; the v0.3 DIRECT_TASKS (interviewerTurn, hearTurn) have their own
 * engines (direct.ts) and specs (interviewerTurn.ts, hearTurn.ts).
 */
export type TextTaskName = Exclude<TaskName, 'speak' | 'interviewerTurn' | 'hearTurn'>;

export interface TaskSpec<K extends TextTaskName> {
  name: K;
  /**
   * Instructions and few-shot examples. Kept short: on-device, every call is a fresh session and
   * this text is processed again each time.
   */
  system: string;
  /** The single-turn user prompt, already trimmed to the task's token budget. */
  buildPrompt(input: TaskIO[K]['in']): string;
  /** Structured-output schema, used by both the on-device and the cloud model. */
  schema: JsonSchema;
  /**
   * Validates raw model text and builds the result. Throws BadOutputError when the output cannot
   * be used at all; quietly repairs or rejects (falling back to the safe value) what breaks a rule.
   */
  parse(raw: string, input: TaskIO[K]['in']): TaskIO[K]['out'];
  /** Deterministic answer when no model can be used. Required for every on-device task. Total: never throws. */
  rule?(input: TaskIO[K]['in']): TaskIO[K]['out'];
  /** Deterministic shortcut: a result when the answer is certain without a model, else null. */
  prefilter?(input: TaskIO[K]['in']): TaskIO[K]['out'] | null;
}
