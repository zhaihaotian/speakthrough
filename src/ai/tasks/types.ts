// A task is data plus three small functions. The client supplies the routing, timeouts and
// telemetry; a task only knows how to ask its question and how to read the answer.

import type { TaskIO, TaskName } from '@/contracts';
import type { JsonSchema } from '../schema';

/**
 * Every task that sends a text prompt to a model (Gemini Nano or cloud Gemini). 'speak' is the
 * voice (voice.ts) and hearTurn is the speech engine (direct.ts, hearTurn.ts).
 */
export type TextTaskName = Exclude<TaskName, 'speak' | 'hearTurn'>;

export interface TaskSpec<K extends TextTaskName> {
  name: K;
  /** Instructions and few-shot examples. Kept short: on-device, every call is a fresh session. */
  system: string;
  /** The single-turn user prompt, already trimmed to the task's token budget. */
  buildPrompt(input: TaskIO[K]['in']): string;
  /** Structured-output schema, used by both the on-device and the cloud model. */
  schema: JsonSchema;
  /**
   * Validates raw model text and builds the result. Throws BadOutputError when the output cannot
   * be used at all; an answer that breaks a rule is cut down to what is usable, never replaced.
   */
  parse(raw: string, input: TaskIO[K]['in']): TaskIO[K]['out'];
}
