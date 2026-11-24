// Hearing evals (`?evals`, real Chrome only): clips the lead picks with a file input on the Evals
// page go through hearTurn on the device; each is scored by word error rate against its script and
// by the key terms it must contain. The clips stay out of git.

import { DEFAULT_ROUTING } from '@/contracts';
import type { AiClient, TurnLang } from '@/contracts';
import { words } from './text';

export interface HearClip {
  name: string;
  /** audio/wav, 16-bit PCM mono (any rate). */
  audio: Blob;
  /** What was really said. */
  script: string;
  /** Terms the text must contain ("dp of i|dp[i]": alternatives split by "|"). */
  mustContain: string[];
}

export interface HearClipResult {
  name: string;
  text: string | null;
  lang: TurnLang | null;
  original: string | null;
  /** Word error rate against the script (0 = perfect); 1 when hearing missed. */
  wer: number;
  missing: string[];
  latencyMs: number;
  /** Answered within the production hearing deadline (routing.hearing.deadlineMs), not just the eval's longer one. */
  withinDeadline: boolean;
  /** Every second clip is held out: tune the wording on the others, report these apart. */
  heldOut: boolean;
  error: string | null;
}

export interface HearEvalReport {
  clips: HearClipResult[];
  /** Mean word error rate over the clips that answered; null when none did. */
  meanWer: number | null;
  /** Share of must-contain terms found, over every clip (a miss finds none). */
  termRecall: number;
  answered: number;
  /** Clips that answered within the production hearing deadline (acceptance item 18 reads this, not `answered`). */
  withinDeadline: number;
  /** The production deadline the clips were measured against. */
  deadlineMs: number;
  /** The same means over the held-out clips only. */
  heldOut: { meanWer: number | null; termRecall: number; withinDeadline: number; clips: number };
}

/** Words for comparing: lowercase, "dp[i]" → "dp i", digits kept. */
function norm(text: string): string[] {
  return words(text.replace(/\[/g, ' ').replace(/\]/g, ' '));
}

export function wordErrorRate(hypothesis: string, reference: string): number {
  const h = norm(hypothesis);
  const r = norm(reference);
  if (r.length === 0) return h.length === 0 ? 0 : 1;
  let prev = Array.from({ length: h.length + 1 }, (_, j) => j);
  for (let i = 1; i <= r.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= h.length; j += 1) {
      cur.push(Math.min((prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + (r[i - 1] === h[j - 1] ? 0 : 1)));
    }
    prev = cur;
  }
  return (prev[h.length] ?? 0) / r.length;
}

export function missingTerms(text: string, terms: readonly string[]): string[] {
  const said = ` ${norm(text).join(' ')} `;
  return terms.filter((term) => !term.split('|').some((alt) => {
    const want = norm(alt).join(' ');
    return want !== '' && said.includes(` ${want} `);
  }));
}

/** Length of a PCM WAV clip from its header; a 16 kHz mono 16-bit guess when the header is odd. */
export async function wavDurationMs(audio: Blob): Promise<number> {
  const bytes = new DataView(await audio.arrayBuffer());
  const tag = (at: number): string => String.fromCharCode(bytes.getUint8(at), bytes.getUint8(at + 1), bytes.getUint8(at + 2), bytes.getUint8(at + 3));
  let rate = 16_000;
  let blockAlign = 2;
  let dataBytes = Math.max(0, bytes.byteLength - 44);
  if (bytes.byteLength >= 12 && tag(0) === 'RIFF' && tag(8) === 'WAVE') {
    for (let at = 12; at + 8 <= bytes.byteLength;) {
      const id = tag(at);
      const size = bytes.getUint32(at + 4, true);
      if (id === 'fmt ' && at + 16 <= bytes.byteLength) {
        rate = bytes.getUint32(at + 12, true) || rate;
        blockAlign = bytes.getUint16(at + 20, true) || blockAlign;
      } else if (id === 'data') {
        dataBytes = Math.min(size, bytes.byteLength - at - 8);
        break;
      }
      at += 8 + size + (size % 2);
    }
  }
  return Math.round((dataBytes / blockAlign / rate) * 1000);
}

/** The coin-change words for the hearing prompt when the caller gives none. */
export const COIN_VOCABULARY = ['coins', 'amount', 'coin_change', 'dp', 'dp of i', 'dp[i]', 'array', 'dynamic programming', 'minus one', 'line eleven', 'IndexError', 'O of n times k'];

/** The eval's own deadline: long, so a slow clip still gets a WER; `withinDeadline` says whether production would have used it. */
const EVAL_DEADLINE_MS = 10_000;

/**
 * Runs each clip through hearTurn on the device (one at a time: Nano answers one prompt at a time).
 * Never rejects because of one clip: a miss scores WER 1 and finds no terms.
 */
export async function runHearEvals(
  clips: readonly HearClip[], ai: AiClient, onProgress?: (message: string) => void, vocabulary: readonly string[] = COIN_VOCABULARY,
  deadlineMs: number = DEFAULT_ROUTING.hearing.deadlineMs,
): Promise<HearEvalReport> {
  const results: HearClipResult[] = [];
  for (const [i, c] of clips.entries()) {
    onProgress?.(`hearTurn ${i + 1}/${clips.length}`);
    try {
      const durationMs = await wavDurationMs(c.audio);
      const { value, latencyMs } = await ai.run('hearTurn', { audio: c.audio, durationMs, vocabulary: [...vocabulary], purpose: 'turn' }, { engines: ['device'], deadlineMs: Math.max(EVAL_DEADLINE_MS, deadlineMs) });
      results.push({
        name: c.name, text: value.text, lang: value.lang, original: value.original, wer: wordErrorRate(value.text, c.script),
        missing: missingTerms(value.text, c.mustContain), latencyMs, withinDeadline: latencyMs <= deadlineMs, heldOut: i % 2 === 1, error: null,
      });
    } catch (err) {
      results.push({ name: c.name, text: null, lang: null, original: null, wer: 1, missing: [...c.mustContain], latencyMs: 0, withinDeadline: false, heldOut: i % 2 === 1, error: err instanceof Error ? err.message : String(err) });
    }
  }
  const answered = results.filter((r) => r.error === null);
  const all = summary(results, clips);
  const held = summary(results.filter((r) => r.heldOut), clips.filter((_, i) => i % 2 === 1));
  onProgress?.(`hearing done: ${answered.length}/${clips.length} answered, ${all.withinDeadline} within ${deadlineMs} ms`);
  return {
    clips: results,
    meanWer: all.meanWer,
    termRecall: all.termRecall,
    answered: answered.length,
    withinDeadline: all.withinDeadline,
    deadlineMs,
    heldOut: { ...held, clips: held.count },
  };
}

function summary(results: readonly HearClipResult[], clips: readonly HearClip[]): { meanWer: number | null; termRecall: number; withinDeadline: number; count: number } {
  const answered = results.filter((r) => r.error === null);
  const terms = clips.reduce((sum, c) => sum + c.mustContain.length, 0);
  const found = terms - results.reduce((sum, r) => sum + r.missing.length, 0);
  return {
    meanWer: answered.length ? answered.reduce((sum, r) => sum + r.wer, 0) / answered.length : null,
    termRecall: terms ? found / terms : 1,
    withinDeadline: results.filter((r) => r.withinDeadline).length,
    count: results.length,
  };
}
