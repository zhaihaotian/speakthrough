// Pure text helpers for the room. Everything a test wants to pin down about wording lives here,
// so the components stay markup only.

import type { MeterSnapshot, RunCaseResult, RunnerStatus, SpeechEngine, TaskName, TranscriptLine } from '@/contracts';
import { mmss, secs } from '@/shared/format';

/** "02:40 / 45:00", or only the elapsed time in practice mode. */
export function timerText(elapsedSec: number, totalSec: number | null): string {
  return totalSec === null ? mmss(elapsedSec) : `${mmss(elapsedSec)} / ${mmss(totalSec)}`;
}

export function timerLabel(elapsedSec: number, totalSec: number | null): string {
  return totalSec === null
    ? `Elapsed ${mmss(elapsedSec)}, no time limit`
    : `Elapsed ${mmss(elapsedSec)} of ${mmss(totalSec)}`;
}

export type TimeLevel = 'normal' | 'low' | 'over';

/** 'low' in the last five minutes, 'over' once the time is used up. Always 'normal' when untimed. */
export function timeLevel(elapsedSec: number, totalSec: number | null): TimeLevel {
  if (totalSec === null) return 'normal';
  const left = totalSec - elapsedSec;
  if (left <= 0) return 'over';
  return left <= 300 ? 'low' : 'normal';
}

export interface MeterText {
  /** "⚡ 21 on-device": the count without the latency. */
  local: string;
  cloud: string;
  /** Lines read by the cloud voice. Shown apart: reading a line aloud is not model inference. */
  voice: string;
  /** Mean latency of each side as "0.6s", or null when that side has no timed call yet. */
  localAvg: string | null;
  cloudAvg: string | null;
  /** One sentence for assistive tech and the tooltip. */
  label: string;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The three Hybrid meter badges. Every number comes from the snapshot; nothing here is a constant. */
export function meterText(meter: MeterSnapshot): MeterText {
  const localAvg = meter.avgOnDeviceMs === null ? null : secs(meter.avgOnDeviceMs);
  const cloudAvg = meter.avgCloudMs === null ? null : secs(meter.avgCloudMs);
  return {
    local: `⚡ ${meter.onDevice} on-device`,
    cloud: `☁ ${meter.cloud} cloud`,
    voice: `🔊 ${plural(meter.voice, 'voice line', 'voice lines')}`,
    localAvg,
    cloudAvg,
    label:
      `AI calls so far: ${meter.onDevice} on this device${localAvg === null ? '' : `, average ${localAvg}`}; `
      + `${meter.cloud} in the cloud${cloudAvg === null ? '' : `, average ${cloudAvg}`}. `
      + `${plural(meter.voice, 'line', 'lines')} read aloud by the cloud voice, counted separately. Open for details.`,
  };
}

/**
 * The panel's sentence about the voice. The voice reads lines the interviewer already has; no
 * model decides anything there, which is why it is kept out of the cloud inference count.
 */
export function voiceNote(meter: MeterSnapshot): string {
  if (meter.voice <= 0) {
    return "No line has been read by the cloud voice so far. When it reads the interviewer's lines aloud, "
      + 'that is counted here, not as cloud inference.';
  }
  const first = meter.avgVoiceMs === null ? '' : `, with the first sound after ${secs(meter.avgVoiceMs)} on average`;
  return `The cloud voice read ${plural(meter.voice, 'interviewer line', 'interviewer lines')} aloud${first}. `
    + "It only reads the interviewer's lines out, so it is counted here, not as cloud inference.";
}

export const TASK_LABELS: Record<TaskName, string> = {
  polishEnglish: 'English tips',
  howToSay: 'How to say it',
  hearTurn: 'Hearing what you said',
  reviewCode: 'Complexity check of your code',
  finalReport: 'Report',
  generateProblem: 'Writing a problem',
  speak: 'Interviewer voice',
  coachTurns: 'English coaching',
  interviewerAct: 'Interviewer',
  refineTurn: 'Clean up your words',
};

/**
 * Display order of the per-task inference table: the turn tasks (hearing, the interviewer, the
 * clean-up) first, then the English help, then the report's. `speak` is left out on purpose: the
 * voice has its own line under the table.
 */
export const TASK_ORDER: readonly TaskName[] = [
  'hearTurn', 'interviewerAct', 'refineTurn', 'polishEnglish', 'howToSay', 'coachTurns', 'reviewCode', 'finalReport', 'generateProblem',
];

export interface TaskRow {
  task: TaskName;
  label: string;
  onDevice: number;
  cloud: number;
}

export function taskRows(meter: MeterSnapshot): TaskRow[] {
  const rows: TaskRow[] = [];
  for (const task of TASK_ORDER) {
    const counts = meter.byTask[task];
    if (!counts) continue;
    if (counts.onDevice + counts.cloud === 0) continue;
    rows.push({ task, label: TASK_LABELS[task], onDevice: counts.onDevice, cloud: counts.cloud });
  }
  return rows;
}

/** The speech engine of this interview, named once in the meter panel. */
export const ENGINE_LABEL: Record<SpeechEngine, string> = {
  whisper: 'Whisper large-v3-turbo on your GPU',
  nano: 'Gemini Nano in Chrome',
};

export interface CaseStatus {
  text: string;
  cls: 'ok' | 'bad' | '';
}

/** "→ 5 ✓", "→ 3 ✗ expected 2", "→ 0" for an input with nothing to compare against. */
export function caseStatus(c: RunCaseResult): CaseStatus {
  if (c.error !== null) return { text: 'error ✗', cls: 'bad' };
  if (c.output === null) return { text: 'no result ✗', cls: 'bad' };
  if (c.ok === true) return { text: `→ ${c.output} ✓`, cls: 'ok' };
  if (c.ok === false) {
    return { text: `→ ${c.output} ✗${c.expected === null ? '' : ` expected ${c.expected}`}`, cls: 'bad' };
  }
  return { text: `→ ${c.output}`, cls: '' };
}

/** 40 → "0.04 s"; 1234 → "1.23 s". Runs are short, so two decimals. */
export function runSeconds(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(2)} s`;
}

/**
 * The status line above the output. "Running…" follows `running` (a Run the candidate started),
 * not the runner's own state: the runner is also busy during the silent hidden-test run, and that
 * must not look like a Run here.
 */
export function runnerNote(runner: RunnerStatus, running: boolean): string | null {
  if (running) return 'Running…';
  if (runner === 'error') return 'Python could not start. Press Run to try again.';
  if (runner === 'ready' || runner === 'running') return null;
  return 'Loading Python…';
}

export interface TextPiece {
  code: boolean;
  text: string;
}

/** Splits "Given a string `s`, …" into prose and code pieces. An unmatched backtick stays prose. */
export function splitInlineCode(text: string): TextPiece[] {
  const parts = text.split('`');
  const closed = parts.length % 2 === 1;
  const pieces: TextPiece[] = [];
  parts.forEach((part, i) => {
    const last = i === parts.length - 1;
    const code = i % 2 === 1 && (closed || !last);
    const value = !closed && last && i % 2 === 1 ? `\`${part}` : part;
    if (value !== '') pieces.push({ code, text: value });
  });
  return pieces;
}

export function capitalise(word: string): string {
  return word === '' ? word : word.charAt(0).toUpperCase() + word.slice(1);
}

export const OFFLINE_LINE = "You're offline. The interviewer cannot answer until the connection is back.";

/** A thrown value as a clause for an error line (no trailing full stop of its own). */
export function errorText(err: unknown): string {
  const message = err instanceof Error ? err.message.trim().replace(/[.!\s]+$/, '') : '';
  return message === '' ? 'something went wrong' : message;
}

const HAN = /\p{Script=Han}/u;

/** The "said in Chinese" tag's hover. A line whose English is not on it yet keeps its Chinese text. */
export function saidInChineseTitle(line: Pick<TranscriptLine, 'text' | 'lang'>): string {
  if (HAN.test(line.text)) return 'You said this in Chinese. Its English shows in the “How to say it” tip.';
  return line.lang === 'mixed'
    ? 'You said this partly in Chinese. The line shows its English meaning.'
    : 'You said this in Chinese. The line shows its English meaning.';
}
