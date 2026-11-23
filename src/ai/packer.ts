// Context packing. An on-device call is a fresh single-turn session with a 9216-token window, and
// latency grows with input size, so prompts aim for 1–2k tokens and never exceed 6k. Tokens are
// estimated as characters / 4.

import type { Turn } from '@/contracts';

/** What a typical on-device prompt (system + user) should stay under. */
export const SOFT_TOKEN_BUDGET = 2000;
/** Never exceeded for an on-device prompt, whatever the input. */
export const HARD_TOKEN_CAP = 6000;
/** Cloud prompts are bounded too, so one request never grows without limit. */
export const CLOUD_TOKEN_CAP = 60000;

const CUT = ' […] ';

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** Keeps the start and the end, which carry the most meaning in a long utterance. */
export function clipMiddle(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const room = Math.max(0, maxChars - CUT.length);
  const head = Math.ceil(room * 0.4);
  const tail = room - head;
  return `${text.slice(0, head).trimEnd()}${CUT}${tail > 0 ? text.slice(-tail).trimStart() : ''}`;
}

export function clipEnd(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

export interface TurnBudget {
  maxTurns?: number;
  maxTokens?: number;
  /** Per-turn limit in characters. */
  perTurnChars?: number;
}

/**
 * The newest turns that fit, oldest first, as "Interviewer: …" / "Candidate: …" lines. Older
 * turns are dropped before newer ones are shortened. '' when there is nothing to show.
 */
export function packTurns(recent: readonly Turn[], budget: TurnBudget = {}): string {
  const maxTurns = budget.maxTurns ?? 4;
  const maxChars = (budget.maxTokens ?? 250) * 4;
  const perTurn = budget.perTurnChars ?? 320;
  const lines: string[] = [];
  let used = 0;
  for (let i = recent.length - 1; i >= 0 && lines.length < maxTurns; i -= 1) {
    const turn = recent[i];
    if (!turn || !turn.text.trim()) continue;
    const who = turn.who === 'interviewer' ? 'Interviewer' : 'Candidate';
    let line = `${who}: ${clipMiddle(turn.text.trim().replace(/\s+/g, ' '), perTurn)}`;
    if (used + line.length > maxChars) {
      const room = maxChars - used;
      // Keep a shortened newest turn rather than no context at all; drop anything older.
      if (lines.length > 0 || room < 40) break;
      line = clipMiddle(line, room);
    }
    lines.unshift(line);
    used += line.length + 1;
  }
  return lines.join('\n');
}

/**
 * Code that fits the budget: the first lines (the signature) and as many of the last lines (where
 * the candidate is working) as fit, with a marker for what was left out.
 */
export function packCode(code: string, maxTokens: number): string {
  const maxChars = maxTokens * 4;
  const trimmed = code.replace(/\s+$/, '');
  if (trimmed.length <= maxChars) return trimmed;
  const lines = trimmed.split('\n').map((line) => clipEnd(line, 160));
  const headCount = Math.min(3, lines.length);
  const head = lines.slice(0, headCount);
  const tail: string[] = [];
  let used = head.join('\n').length + 40;
  for (let i = lines.length - 1; i >= headCount; i -= 1) {
    const line = lines[i] ?? '';
    if (used + line.length + 1 > maxChars) break;
    tail.unshift(line);
    used += line.length + 1;
  }
  const omitted = lines.length - headCount - tail.length;
  const marker = omitted > 0 ? [`# … ${omitted} lines omitted …`] : [];
  return clipEnd([...head, ...marker, ...tail].join('\n'), maxChars);
}

/**
 * Last line of defence: if system + prompt is still over the cap, cut the middle of the prompt.
 * Its start names the task context and its end holds the utterance and the instruction.
 */
export function fitPrompt(system: string, prompt: string, capTokens: number = HARD_TOKEN_CAP): string {
  const room = capTokens * 4 - system.length;
  if (prompt.length <= room) return prompt;
  return clipMiddle(prompt, Math.max(200, room));
}

/** Joins the non-empty sections of a prompt with blank lines. */
export function sections(...parts: (string | null | undefined | false)[]): string {
  return parts.filter((part): part is string => typeof part === 'string' && part.trim().length > 0).join('\n\n');
}
