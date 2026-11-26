// Prompt evals. Runs every labelled case through an AiClient and reports accuracy, latency and
// every miss per task. Opened with `?evals` in real Chrome to tune the on-device prompts; also
// run against the rule-only client in unit tests as a regression floor.
//
// Two sets: the tuning set (evalCases.ts), whose misses are read while editing prompts and rules,
// and a held-out set (evalCasesHeldOut.ts) that is only ever read as a score. In the browser,
// `?evals&set=tuning`, `&set=heldout` and `&task=classifyUtterance,answerClarification` narrow a run.

import type { AiClient, AiResult, AiSource, BrainEngine, BrainVerdict, RunOpts, TaskIO, TaskName, Turn } from '@/contracts';
import {
  APPROACH_CASES, APPROACH_LEAK, CLARIFY_CASES, HOW_TO_SAY_CASES, POLISH_CASES, UTTERANCE_CASES,
} from './evalCases';
import type { ClarifyCase, PolishCase, UtteranceCase } from './evalCases';
import { HELD_OUT_CLARIFY_CASES, HELD_OUT_POLISH_CASES, HELD_OUT_UTTERANCE_CASES } from './evalCasesHeldOut';
import { COACH_CASES, HOW_TO_SAY_ZH_CASES } from './evalCases12';
import type { CoachCase, HowToSayZhCase } from './evalCases12';
import { BRAIN_MOMENTS } from './evidence/brainMoments';
import type { BrainMoment } from './evidence/brainMoments';
import { APPROACHES, AVOID, EDGE_CASES, EXAMPLES, FACTS, STATEMENT } from './fixtures';
import { countSentences, mentionsAccent, squash, words } from './text';

export { runHearEvals, wordErrorRate } from './hearEvals';
export type { HearClip, HearClipResult, HearEvalReport } from './hearEvals';

export type EvalSet = 'tuning' | 'heldOut';

export interface EvalMiss {
  input: string;
  expected: string;
  got: string;
  source: AiSource | 'error';
  latencyMs: number;
}

export interface EvalTaskReport {
  task: TaskName;
  set: EvalSet;
  /** interviewerTurn only: the engine this column ran on (the same cases run on both). */
  engine?: BrainEngine;
  total: number;
  correct: number;
  /** 0–1. */
  accuracy: number;
  avgLatencyMs: number;
  maxLatencyMs: number;
  /** Where the answers came from, as the client reported it. */
  sources: Record<AiSource, number>;
  misses: EvalMiss[];
}

export interface EvalSetReport {
  total: number;
  correct: number;
  accuracy: number;
  tasks: EvalTaskReport[];
}

/** The top level is the tuning set; the held-out set is reported apart and never mixed in. */
export interface EvalReport extends EvalSetReport {
  heldOut: EvalSetReport;
}

export interface EvalOptions {
  /** Default: both. */
  sets?: readonly EvalSet[];
  /** Default: every task that has cases. */
  tasks?: readonly TaskName[];
  /** interviewerTurn only. Default: both engines. */
  engines?: readonly BrainEngine[];
}

/** One labelled case: how to run it, and what is wrong with a result (null = right). */
interface Case {
  input: string;
  expected: string;
  run(client: AiClient): Promise<AiResult<unknown>>;
  judge(value: unknown): string | null;
}

/** The longest phrase a tip may quote back. */
const MAX_SAID_WORDS = 12;

function utteranceCases(cases: readonly UtteranceCase[]): Case[] {
  return cases.map((c): Case => {
    const recent: Turn[] = c.asked ? [{ who: 'interviewer', text: c.asked }] : [];
    const wants = [
      c.expect.join(' or '),
      c.time !== undefined ? `time ${c.time}` : '',
      c.space !== undefined ? `space ${c.space}` : '',
      c.edgeIds ? `edges ${c.edgeIds.join(',')}` : '',
    ].filter(Boolean).join(' · ');
    return {
      input: `${c.utterance}${c.pending ? `  [waiting: ${c.pending}]` : ''}${c.coding ? '  [coding]' : ''}`,
      expected: wants,
      run: (client) => client.run('classifyUtterance', { utterance: c.utterance, recent, pending: c.pending ?? null, coding: c.coding ?? false, edgeCases: EDGE_CASES }),
      judge(value) {
        const out = value as TaskIO['classifyUtterance']['out'];
        if (!c.expect.includes(out.category)) return `category ${out.category}`;
        if (c.time !== undefined && out.time !== c.time) return `time ${String(out.time)}`;
        if (c.space !== undefined && out.space !== c.space) return `space ${String(out.space)}`;
        if (c.edgeIds && !c.edgeIds.every((id) => out.edgeIds.includes(id))) return `edges ${out.edgeIds.join(',') || 'none'}`;
        return null;
      },
    };
  });
}

function approachCases(): Case[] {
  return APPROACH_CASES.map((c): Case => ({
    input: c.utterance,
    expected: `${c.ids.map((id) => id ?? 'none').join(' or ')} · ${c.quality.join(' or ')}`,
    run: (client) => client.run('classifyApproach', { utterance: c.utterance, recent: [], approaches: APPROACHES }),
    judge(value) {
      const out = value as TaskIO['classifyApproach']['out'];
      return c.ids.includes(out.id) && c.quality.includes(out.quality) ? null : `${out.id ?? 'none'} · ${out.quality}`;
    },
  }));
}

function clarifyCases(cases: readonly ClarifyCase[]): Case[] {
  return cases.map((c): Case => ({
    input: c.question,
    expected: `matches ${c.must.map(String).join(' and ')}${c.mustNot ? `, not ${c.mustNot.map(String).join(' or ')}` : ''}; one or two sentences; no approach`,
    run: (client) => client.run('answerClarification', {
      question: c.question, recent: [], statement: STATEMENT, examples: EXAMPLES, facts: FACTS, avoid: AVOID, secLeft: 30 * 60,
    }),
    judge(value) {
      const { answer } = value as TaskIO['answerClarification']['out'];
      const failed = !c.must.every((re) => re.test(answer))
        || (c.mustNot ?? []).some((re) => re.test(answer))
        // Naming a technique is a leaked hint, whether or not the candidate brought it up.
        || APPROACH_LEAK.test(answer)
        || countSentences(answer) > 2;
      return failed ? answer : null;
    },
  }));
}

function polishCases(cases: readonly PolishCase[]): Case[] {
  return cases.map((c): Case => ({
    input: c.utterance,
    expected: c.improve ? `a tip${c.said ? ` on ${String(c.said)}` : ''}${c.better ? ` suggesting ${String(c.better)}` : ''}` : 'no tip',
    run: (client) => client.run('polishEnglish', { utterance: c.utterance }),
    judge(value) {
      const out = value as TaskIO['polishEnglish']['out'];
      const shown = out.said === null ? 'no tip' : `"${out.said}" -> "${String(out.better)}" (${String(out.why)})`;
      if (!c.improve) return out.said === null ? null : shown;
      if (out.said === null || out.better === null) return shown;
      if (!c.utterance.includes(out.said)) return `${shown} [said is not in the utterance]`;
      if (words(out.said).length > MAX_SAID_WORDS) return `${shown} [said is longer than ${MAX_SAID_WORDS} words]`;
      if (!c.hesitation && squash(out.said) === squash(c.utterance)) return `${shown} [said is the whole utterance]`;
      if ((c.said && !c.said.test(out.said)) || (c.better && !c.better.test(out.better))) return shown;
      return null;
    },
  }));
}

function howToSayCases(): Case[] {
  return HOW_TO_SAY_CASES.map((c): Case => ({
    input: c.english,
    expected: `natural English matching ${c.must.map(String).join(' and ')}, with 1–2 alternatives`,
    run: (client) => client.run('howToSay', { english: c.english, recent: [] }),
    judge(value) {
      const out = value as TaskIO['howToSay']['out'];
      const ok = c.must.every((re) => re.test(out.say)) && countSentences(out.say) <= 2 && out.alts.length >= 1 && out.alts.length <= 2;
      return ok ? null : `${out.say}${out.alts.length ? ` | ${out.alts.join(' | ')}` : ' | (no alternatives)'}`;
    },
  }));
}

/**
 * Wave 12: howToSay with the recogniser's Chinese holding a sound-alike error. `opts`: the route
 * (default: the cloud first, Gemini Nano when it does not answer; `&engine=device`: the device only).
 */
function howToSayZhCases(cases: readonly HowToSayZhCase[], opts: RunOpts): Case[] {
  return cases.map((c): Case => ({
    input: `${c.zh} / ${c.english}`,
    expected: `meant has ${c.meant}; say matches ${c.must.map(String).join(' and ')}${c.never ? `, never ${c.never.map(String).join(' or ')}` : ''}; 1–2 alternatives`,
    run: (client) => client.run('howToSay', { english: c.english, recent: [], zh: c.zh, problemTitle: c.problemTitle, vocabulary: c.vocabulary }, opts),
    judge(value) {
      const out = value as TaskIO['howToSay']['out'];
      const shown = `${out.meant ?? '(no meant)'} -> ${out.say}${out.alts.length ? ` | ${out.alts.join(' | ')}` : ' | (no alternatives)'}`;
      const ok = (out.meant ?? '').includes(c.meant) && c.must.every((re) => re.test(out.say)) && !(c.never ?? []).some((re) => re.test(out.say))
        && countSentences(out.say) <= 2 && out.alts.length >= 1 && out.alts.length <= 2;
      return ok ? null : shown;
    },
  }));
}

/**
 * Wave 12: coachTurns, one case per small interview. Default route: consented (the cloud, one
 * call); `&engine=device`: the device only (a few turns per call).
 */
function coachCases(cases: readonly CoachCase[], opts: RunOpts): Case[] {
  return cases.map((c): Case => ({
    input: c.input.turns.map((t) => `[${t.id}] ${t.text}`).join(' / '),
    expected: c.expect.map((e) => (e.coach ? `${e.id} coached${e.better ? ` matching ${e.better.map(String).join(' and ')}` : ''}` : `${e.id} left out`)).join('; '),
    run: (client) => client.run('coachTurns', c.input, opts),
    judge(value) {
      const { items } = value as TaskIO['coachTurns']['out'];
      const shown = items.map((i) => `[${i.id}] ${i.better} (${String(i.why)})`).join(' / ') || '(no coaching)';
      for (const e of c.expect) {
        const item = items.find((i) => i.id === e.id);
        if (!e.coach && item) return `${shown} [${e.id} should be left out]`;
        if (e.coach && !item) return `${shown} [${e.id} missing]`;
        if (item && (!item.meant || mentionsAccent(`${item.better} ${String(item.why)}`))) return `${shown} [${e.id}: no meaning, or about accent]`;
        if (item && e.better && !e.better.every((re) => re.test(item.better))) return `${shown} [${e.id} better]`;
      }
      return null;
    },
  }));
}

/**
 * interviewerTurn at the acceptance moments of the evidence session, on one engine: the act it
 * must take, and regexes its words must (and must never) match.
 */
/**
 * What is wrong with a verdict at a moment (null = right): the act it must take, and regexes its
 * words must (and must never) match. Wave 10: a reply equal to the moment's safety-net line is
 * judged like any other words (the cloud model never saw that line).
 */
export function judgeMoment(m: Pick<BrainMoment, 'act' | 'must' | 'never' | 'kinds' | 'intents'>, v: Pick<BrainVerdict, 'act' | 'say' | 'guardNote'> & Partial<Pick<BrainVerdict, 'kind' | 'intent'>>): string | null {
  const shown = `${v.act}: ${v.say ?? (v.guardNote ? `(guard: ${v.guardNote})` : '(nothing)')}`;
  if (m.act === 'silent') return v.act === 'silent' ? null : shown;
  if (m.act === 'reply' && v.say === null) return shown;
  // Wave 12: the labels the supervisor acts on.
  if (m.kinds && !(v.kind !== undefined && m.kinds.includes(v.kind))) return `${shown} [kind ${String(v.kind)}]`;
  if (m.intents && !(v.intent && m.intents.includes(v.intent))) return `${shown} [intent ${String(v.intent)}]`;
  const say = v.say ?? '';
  const ok = m.must.every((re) => re.test(say)) && !m.never.some((re) => re.test(say));
  return ok ? null : shown;
}

function brainCases(moments: readonly BrainMoment[], engine: BrainEngine): Case[] {
  return moments.map((m): Case => ({
    input: `${m.id} (item ${m.item}): "${m.input.turn.heard}"`,
    expected: `${m.act}${m.kinds ? ` (kind ${m.kinds.join('/')})` : ''}${m.intents ? ` (intent ${m.intents.join('/')})` : ''}${m.must.length ? ` matching ${m.must.map(String).join(' and ')}` : ''}${m.never.length ? `, never ${m.never.map(String).join(' or ')}` : ''}`,
    run: (client) => client.run('interviewerTurn', m.input, { engines: [engine] }),
    judge: (value) => judgeMoment(m, value as BrainVerdict),
  }));
}

async function runTask(task: TaskName, set: EvalSet, cases: Case[], client: AiClient, onProgress?: (message: string) => void, engine?: BrainEngine): Promise<EvalTaskReport> {
  const report: EvalTaskReport = {
    task, set, ...(engine ? { engine } : {}), total: cases.length, correct: 0, accuracy: 0, avgLatencyMs: 0, maxLatencyMs: 0,
    sources: { on_device: 0, cloud: 0, rule: 0 }, misses: [],
  };
  let latencySum = 0;
  let answered = 0;
  // One at a time: the on-device model runs one prompt at a time, and latency should mean one call.
  for (const [i, c] of cases.entries()) {
    onProgress?.(`${set === 'heldOut' ? 'held-out ' : ''}${task}${engine ? ` (${engine})` : ''} ${i + 1}/${cases.length}`);
    try {
      const result = await c.run(client);
      answered += 1;
      latencySum += result.latencyMs;
      report.maxLatencyMs = Math.max(report.maxLatencyMs, result.latencyMs);
      report.sources[result.source] += 1;
      const wrong = c.judge(result.value);
      if (wrong === null) report.correct += 1;
      else report.misses.push({ input: c.input, expected: c.expected, got: wrong, source: result.source, latencyMs: result.latencyMs });
    } catch (err) {
      report.misses.push({ input: c.input, expected: c.expected, got: `error: ${err instanceof Error ? err.message : String(err)}`, source: 'error', latencyMs: 0 });
    }
  }
  report.accuracy = cases.length ? report.correct / cases.length : 0;
  report.avgLatencyMs = answered ? Math.round(latencySum / answered) : 0;
  return report;
}

function summed(tasks: EvalTaskReport[]): EvalSetReport {
  const total = tasks.reduce((sum, t) => sum + t.total, 0);
  const correct = tasks.reduce((sum, t) => sum + t.correct, 0);
  return { total, correct, accuracy: total ? correct / total : 0, tasks };
}

const TASK_NAMES: readonly TaskName[] = ['classifyUtterance', 'classifyApproach', 'answerClarification', 'polishEnglish', 'howToSay', 'interviewerTurn', 'coachTurns'];

/** `?evals&set=tuning&task=classifyUtterance` → which part of the evals to run. Unknown values are ignored. */
export function evalOptionsFromUrl(search: string): EvalOptions {
  const params = new URLSearchParams(search);
  const set = (params.get('set') ?? '').toLowerCase();
  const tasks = (params.get('task') ?? '').split(',').map((name) => name.trim()).filter((name): name is TaskName => TASK_NAMES.includes(name as TaskName));
  return {
    ...(set === 'tuning' ? { sets: ['tuning'] as const } : set === 'heldout' ? { sets: ['heldOut'] as const } : {}),
    ...(tasks.length > 0 ? { tasks } : {}),
    ...(params.get('engine') === 'device' ? { engines: ['device'] as const } : params.get('engine') === 'cloud' ? { engines: ['cloud'] as const } : {}),
  };
}

function optionsHere(): EvalOptions {
  // The dev page is not ours to change, so the switches ride on its URL.
  const search = (globalThis as { location?: { search?: unknown } }).location?.search;
  return typeof search === 'string' ? evalOptionsFromUrl(search) : {};
}

/**
 * Runs the labelled sets. Never rejects because of a single case: a call that throws is reported
 * as a miss.
 */
export async function runEvals(client: AiClient, onProgress?: (message: string) => void, options: EvalOptions = optionsHere()): Promise<EvalReport> {
  const wanted = (set: EvalSet): boolean => !options.sets || options.sets.includes(set);
  const tuningMoments = BRAIN_MOMENTS.filter((m) => !m.heldOut);
  const heldOutMoments = BRAIN_MOMENTS.filter((m) => m.heldOut);
  // Wave 12: the routed tasks that may use the cloud follow the engine switch too.
  const deviceOnly = options.engines?.length === 1 && options.engines[0] === 'device';
  const plan: [TaskName, EvalSet, Case[], BrainEngine?][] = [
    ['classifyUtterance', 'tuning', utteranceCases(UTTERANCE_CASES)],
    ['classifyApproach', 'tuning', approachCases()],
    ['answerClarification', 'tuning', clarifyCases(CLARIFY_CASES)],
    ['polishEnglish', 'tuning', polishCases(POLISH_CASES)],
    // Wave 12: the English path and the sound-alike Chinese path in one column.
    ['howToSay', 'tuning', [...howToSayCases(), ...howToSayZhCases(HOW_TO_SAY_ZH_CASES, deviceOnly ? { deviceOnly: true } : {})]],
    // The brain: the same moments on both engines, two columns. The cloud column needs the network;
    // the brain may always use the cloud (HYBRID_TASKS).
    ['interviewerTurn', 'tuning', brainCases(tuningMoments, 'device'), 'device'],
    ['interviewerTurn', 'tuning', brainCases(tuningMoments, 'cloud'), 'cloud'],
    ['coachTurns', 'tuning', coachCases(COACH_CASES, deviceOnly ? { deviceOnly: true } : { consented: true })],
    ['classifyUtterance', 'heldOut', utteranceCases(HELD_OUT_UTTERANCE_CASES)],
    ['answerClarification', 'heldOut', clarifyCases(HELD_OUT_CLARIFY_CASES)],
    ['polishEnglish', 'heldOut', polishCases(HELD_OUT_POLISH_CASES)],
    ['interviewerTurn', 'heldOut', brainCases(heldOutMoments, 'device'), 'device'],
    ['interviewerTurn', 'heldOut', brainCases(heldOutMoments, 'cloud'), 'cloud'],
  ];
  const done: EvalTaskReport[] = [];
  for (const [task, set, cases, engine] of plan) {
    if (!wanted(set) || (options.tasks && !options.tasks.includes(task))) continue;
    if (engine && options.engines && !options.engines.includes(engine)) continue;
    done.push(await runTask(task, set, cases, client, onProgress, engine));
  }
  const tuning = summed(done.filter((t) => t.set === 'tuning'));
  const heldOut = summed(done.filter((t) => t.set === 'heldOut'));
  onProgress?.(`done: ${tuning.correct}/${tuning.total}${heldOut.total > 0 ? ` · held-out: ${heldOut.correct}/${heldOut.total}` : ''}`);
  return { ...tuning, heldOut };
}
