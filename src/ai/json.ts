// Reading model output. Models wrap JSON in code fences, add a sentence before it, or stop short;
// every task parser goes through these helpers and throws BadOutputError on anything unusable,
// which the client treats as a failed attempt.

export class BadOutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BadOutputError';
  }
}

function tryParse(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

/** End index (exclusive) of the balanced JSON value starting at `start`, or -1. */
function balancedEnd(text: string, start: number): number {
  const open = text[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

/** The first JSON object or array in the text: bare, in a ``` fence, or after leading prose. */
export function extractJson(raw: string): unknown {
  const text = raw.replace(/^﻿/, '').trim();
  if (!text) throw new BadOutputError('empty output');
  const direct = tryParse(text);
  if (direct.ok && typeof direct.value === 'object' && direct.value !== null) return direct.value;
  const fence = /```(?:json|JSON)?\s*([\s\S]*?)```/.exec(text);
  if (fence?.[1]) {
    const fenced = tryParse(fence[1].trim());
    if (fenced.ok && typeof fenced.value === 'object' && fenced.value !== null) return fenced.value;
  }
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch !== '{' && ch !== '[') continue;
    const end = balancedEnd(text, i);
    if (end < 0) continue;
    const candidate = tryParse(text.slice(i, end));
    if (candidate.ok && typeof candidate.value === 'object' && candidate.value !== null) return candidate.value;
  }
  throw new BadOutputError(`no JSON found in: ${text.slice(0, 80)}`);
}

export function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new BadOutputError(`${what} is not an object`);
  return value as Record<string, unknown>;
}

/** Parses the output and insists on a JSON object. */
export function extractObject(raw: string): Record<string, unknown> {
  return record(extractJson(raw), 'output');
}

/** A non-empty trimmed string, or throws. */
export function text(value: unknown, what: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new BadOutputError(`${what} is missing`);
  return value.trim();
}

/** A trimmed string; '' when missing or not a string. */
export function looseText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function enumValue<T extends string>(value: unknown, allowed: readonly T[], what: string): T {
  const found = typeof value === 'string' ? allowed.find((a) => a.toLowerCase() === value.trim().toLowerCase()) : undefined;
  if (found === undefined) throw new BadOutputError(`${what} "${String(value)}" is not one of ${allowed.join(', ')}`);
  return found;
}

/** Non-empty trimmed strings from an array; [] when the value is not an array. */
export function textList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string').map((v) => v.trim()).filter(Boolean);
}

export function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function finiteNumber(value: unknown, what: string): number {
  const n = typeof value === 'string' && value.trim() ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new BadOutputError(`${what} is not a number`);
  return n;
}
