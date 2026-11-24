// Rule-only AI client: prefilters and deterministic rules, no model, no network. Used by other
// workstreams' tests and by the app's `?fake=1` demo mode. Cloud-only tasks have no rule, so they
// are unavailable here exactly as they are offline.

import { AiMissError, AiUnavailableError, DIRECT_TASKS } from '@/contracts';
import type { AiClient, AiResult, CreateFakeAiClient, RunOpts, SpeechChunk, TaskIO, TaskName } from '@/contracts';
import { TASKS } from './tasks';
import type { TextTaskName } from './tasks';

interface LooseSpec {
  rule?(input: unknown): unknown;
  prefilter?(input: unknown): unknown;
}

export const createFakeAiClient: CreateFakeAiClient = (deps): AiClient => {
  const record = (task: TaskName, started: number, ok: boolean): number => {
    const latencyMs = Math.max(0, Math.round(performance.now() - started));
    try {
      deps.meter.record({ t: deps.sessionClock(), task, source: 'rule', latencyMs, ok });
    } catch (err) {
      console.warn('[ai] could not record a call', err);
    }
    return latencyMs;
  };

  return {
    // `ruleOnly` changes nothing here: this client only ever answers by rule.
    async run<K extends TaskName>(task: K, input: TaskIO[K]['in'], _opts?: RunOpts): Promise<AiResult<TaskIO[K]['out']>> {
      const started = performance.now();
      // DIRECT_TASKS have no rule: no engine here, so the brain and the ears always miss and the
      // session answers from layer 1 / keeps the draft (track R of the acceptance list).
      if (DIRECT_TASKS.includes(task)) {
        record(task, started, false);
        throw new AiMissError(task, null, 'unavailable', `${task} has no rule: the rule-only client never answers it.`);
      }
      const spec = task === 'speak' ? undefined : (TASKS[task as TextTaskName] as unknown as LooseSpec | undefined);
      let value: unknown;
      try {
        value = spec?.prefilter?.(input) ?? spec?.rule?.(input);
      } catch {
        value = undefined;
      }
      if (value === undefined || value === null) {
        record(task, started, false);
        throw new AiUnavailableError(task, `${task} needs a cloud model, and the rule-only client has none.`);
      }
      return { value: value as TaskIO[K]['out'], source: 'rule', latencyMs: record(task, started, true), task };
    },

    async *speakStream(_text: string, _opts?: RunOpts): AsyncGenerator<SpeechChunk> {
      throw new AiUnavailableError('speak', 'The rule-only client has no cloud voice.');
    },

    async warmUp(): Promise<void> {
      // Nothing to warm.
    },
  };
};
