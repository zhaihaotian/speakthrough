// Dev only: a short record of every model call behind the interviewer, so "it did not answer me"
// can be traced to what the model was asked and what it said back (seen on the device: a reply
// went missing in two runs of twenty, and nothing recorded why). The record lives in this tab's
// memory and sessionStorage; nothing in it is sent anywhere, and production builds never install it.

import type { AiClient } from '@/contracts';

export interface TraceEntry {
  /** Wall-clock time of the call's start (ISO). */
  at: string;
  task: string;
  ms: number;
  /** 'device' | 'cloud' | 'rule' when the call answered. */
  source?: string;
  /** The cloud model that answered. */
  model?: string;
  /** What went in, cut down to what explains a reply. */
  in?: Record<string, unknown>;
  out?: Record<string, unknown>;
  /** The error's name and reason when the call did not answer. */
  error?: string;
}

export interface DevTrace {
  entries(): TraceEntry[];
  clear(): void;
}

const KEEP = 400;
const TEXT = 200;
export const TRACE_KEY = 'speakthrough.devTrace';

type Bag = Record<string, unknown>;
const bag = (v: unknown): Bag => (v !== null && typeof v === 'object' ? (v as Bag) : {});
const clip = (v: unknown): unknown => (typeof v === 'string' && v.length > TEXT ? `${v.slice(0, TEXT)}…` : v);

/** The given keys of `from`, strings clipped; keys that are absent are left out. */
function pick(from: unknown, keys: readonly string[]): Bag {
  const src = bag(from);
  const out: Bag = {};
  for (const key of keys) if (src[key] !== undefined) out[key] = clip(src[key]);
  return out;
}

function summariseIn(task: string, input: unknown, opts: unknown): Bag {
  const i = bag(input);
  const o = pick(opts, ['engines', 'deadlineMs', 'ruleOnly', 'deviceOnly', 'forceCloud', 'speculative']);
  if (task === 'interviewerTurn') {
    const brief = bag(i.brief);
    return {
      ...o,
      turn: pick(i.turn, ['heard', 'draft', 'typed', 'lang']),
      brief: {
        ...pick(brief, ['phase', 'mustReply', 'maySpeak', 'addressed', 'answersPending', 'mandatory', 'lastLine', 'nextGoal', 'comesNext']),
        pending: bag(brief.pending).ask ?? null,
        fallback: pick(brief.fallback, ['move', 'say']),
        // Wave 10: the hint the model may give, and (below) why an earlier attempt was not used.
        hint: brief.hint ? pick(brief.hint, ['level', 'rung']) : null,
      },
      ...(i.retry ? { retry: pick(i.retry, ['say', 'why']) } : {}),
    };
  }
  if (task === 'classifyUtterance') return { ...o, ...pick(i, ['utterance', 'pending', 'coding']) };
  if (task === 'hearTurn') return { ...o, ...pick(i, ['draft', 'lang']) };
  return { ...o, ...pick(i, ['question', 'utterance', 'text', 'pending']) };
}

function summariseOut(task: string, value: unknown): Bag {
  if (task === 'interviewerTurn') {
    return pick(value, ['kind', 'also', 'act', 'say', 'intent', 'answersPending', 'answerValue', 'time', 'space', 'guardNote', 'heard']);
  }
  if (task === 'classifyUtterance') return pick(value, ['category', 'also', 'time', 'space']);
  if (typeof value === 'string') return { text: clip(value) };
  return pick(value, ['text', 'heard', 'answer', 'kind', 'say', 'english', 'lang', 'guardNote']);
}

function describeError(err: unknown): string {
  const e = bag(err);
  const parts = [e.name, e.engine, e.reason, e.message].filter((p) => typeof p === 'string' && p !== '');
  return parts.length > 0 ? parts.join(': ').slice(0, TEXT) : String(err).slice(0, TEXT);
}

/**
 * Wraps `ai.run` in place. Every call passes through unchanged (same result object, same error);
 * the trace only reads. Installing twice on the same client returns the first trace.
 */
export function installDevTrace(
  ai: AiClient,
  env: { now?: () => number; storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null } = {},
): DevTrace {
  const marked = ai as AiClient & { __devTrace?: DevTrace };
  if (marked.__devTrace) return marked.__devTrace;
  const now = env.now ?? (() => Date.now());
  const storage = env.storage === undefined ? safeSessionStorage() : env.storage;
  let list: TraceEntry[] = restore(storage);

  const save = () => {
    try {
      storage?.setItem(TRACE_KEY, JSON.stringify(list));
    } catch {
      // A full or blocked storage must never break a model call.
    }
  };
  const push = (entry: TraceEntry) => {
    list.push(entry);
    if (list.length > KEEP) list = list.slice(-KEEP);
    save();
  };

  const run = ai.run.bind(ai);
  ai.run = (async (task: string, input: unknown, opts?: unknown) => {
    const started = now();
    const entry: TraceEntry = { at: new Date(started).toISOString(), task, ms: 0 };
    try {
      entry.in = summariseIn(task, input, opts);
    } catch {
      // The trace only reads; a shape it does not know is not an error.
    }
    try {
      const result = await (run as (t: string, i: unknown, o?: unknown) => Promise<unknown>)(task, input, opts);
      entry.ms = now() - started;
      const r = bag(result);
      if (typeof r.source === 'string') entry.source = r.source;
      if (typeof r.model === 'string') entry.model = r.model;
      try {
        entry.out = summariseOut(task, r.value);
      } catch {
        // As above.
      }
      push(entry);
      return result;
    } catch (err) {
      entry.ms = now() - started;
      entry.error = describeError(err);
      push(entry);
      throw err;
    }
  }) as AiClient['run'];

  const trace: DevTrace = {
    entries: () => list.map((e) => ({ ...e })),
    clear: () => {
      list = [];
      try {
        storage?.removeItem(TRACE_KEY);
      } catch {
        // Nothing to clear then.
      }
    },
  };
  marked.__devTrace = trace;
  return trace;
}

function restore(storage: Pick<Storage, 'getItem'> | null): TraceEntry[] {
  try {
    const raw = storage?.getItem(TRACE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as TraceEntry[]).slice(-KEEP) : [];
  } catch {
    return [];
  }
}

function safeSessionStorage(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}
