// Prompt evals. Runs every labelled case of evalCases.ts through an AiClient and reports
// accuracy, latency and every miss per task. Opened with `?evals` in real Chrome to tune the
// on-device prompts; also run against the rule-only client in unit tests as a regression floor.

import type { AiClient, AiResult, AiSource, TaskIO, TaskName, Turn } from '@/contracts';
import {
  APPROACH_CASES, APPROACH_LEAK, CLARIFY_CASES, HOW_TO_SAY_CASES, POLISH_CASES, UTTERANCE_CASES,
} from './evalCases';
import { APPROACHES, EDGE_CASES, EXAMPLES, FACTS, STATEMENT } from './fixtures';
import { countSentences } from './text';

export interface EvalMiss {
  input: string;
  expected: string;
  got: string;
  source: AiSource | 'error';
  latencyMs: number;
}

export interface EvalTaskReport {
  task: TaskName;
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

export interface EvalReport {
  total: number;
  correct: number;
  accuracy: number;
  tasks: EvalTaskReport[];
}

/** One labelled case: how to run it, and what is wrong with a result (null = right). */
interface Case {
  input: string;
  expected: string;
  run(client: AiClient): Promise<AiResult<unknown>>;
  judge(value: unknown): string | null;
}

function utteranceCases(): Case[] {
  return UTTERANCE_CASES.map((c): Case => {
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

function clarifyCases(): Case[] {
  return CLARIFY_CASES.map((c): Case => ({
    input: c.question,
    expected: `matches ${c.must.map(String).join(' and ')}; one or two sentences; no approach`,
    run: (client) => client.run('answerClarification', { question: c.question, recent: [], statement: STATEMENT, examples: EXAMPLES, facts: FACTS, secLeft: 30 * 60 }),
    judge(value) {
      const { answer } = value as TaskIO['answerClarification']['out'];
      const failed = !c.must.every((re) => re.test(answer))
        || (c.mustNot ?? []).some((re) => re.test(answer))
        // Naming a technique the candidate did not bring up is a leaked hint.
        || (APPROACH_LEAK.test(answer) && !APPROACH_LEAK.test(c.question))
        || countSentences(answer) > 3;
      return failed ? answer : null;
    },
  }));
}

function polishCases(): Case[] {
  return POLISH_CASES.map((c): Case => ({
    input: c.utterance,
    expected: c.improve ? `a tip${c.said ? ` on ${String(c.said)}` : ''}${c.better ? ` suggesting ${String(c.better)}` : ''}` : 'no tip',
    run: (client) => client.run('polishEnglish', { utterance: c.utterance }),
    judge(value) {
      const out = value as TaskIO['polishEnglish']['out'];
      const shown = out.said === null ? 'no tip' : `"${out.said}" -> "${String(out.better)}" (${String(out.why)})`;
      if (!c.improve) return out.said === null ? null : shown;
      if (out.said === null || out.better === null) return shown;
      if (!c.utterance.includes(out.said)) return `${shown} [said is not in the utterance]`;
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

async function runTask(task: TaskName, cases: Case[], client: AiClient, onProgress?: (message: string) => void): Promise<EvalTaskReport> {
  const report: EvalTaskReport = {
    task, total: cases.length, correct: 0, accuracy: 0, avgLatencyMs: 0, maxLatencyMs: 0,
    sources: { on_device: 0, cloud: 0, rule: 0 }, misses: [],
  };
  let latencySum = 0;
  let answered = 0;
  // One at a time: the on-device model runs one prompt at a time, and latency should mean one call.
  for (const [i, c] of cases.entries()) {
    onProgress?.(`${task} ${i + 1}/${cases.length}`);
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

/**
 * Runs the whole labelled set. Never rejects because of a single case: a call that throws is
 * reported as a miss.
 */
export async function runEvals(client: AiClient, onProgress?: (message: string) => void): Promise<EvalReport> {
  const sets: [TaskName, Case[]][] = [
    ['classifyUtterance', utteranceCases()],
    ['classifyApproach', approachCases()],
    ['answerClarification', clarifyCases()],
    ['polishEnglish', polishCases()],
    ['howToSay', howToSayCases()],
  ];
  const tasks: EvalTaskReport[] = [];
  for (const [task, cases] of sets) tasks.push(await runTask(task, cases, client, onProgress));
  const total = tasks.reduce((sum, t) => sum + t.total, 0);
  const correct = tasks.reduce((sum, t) => sum + t.correct, 0);
  onProgress?.(`done: ${correct}/${total}`);
  return { total, correct, accuracy: total ? correct / total : 0, tasks };
}
