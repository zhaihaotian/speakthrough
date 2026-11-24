// Pure text helpers for the room. Everything a test wants to pin down about wording lives here,
// so the components stay markup only.

import type { MeterSnapshot, OnDeviceState, RunCaseResult, RunnerStatus, TaskName } from '@/contracts';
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
  classifyUtterance: 'Understanding what you said',
  classifyApproach: 'Recognising your approach',
  answerClarification: 'Answering your questions',
  interviewerReply: 'Interviewer replies',
  pickHint: 'Hints',
  polishEnglish: 'English tips',
  howToSay: 'How to say it',
  pickFollowUp: 'Choosing a follow-up',
  // ITER2-STUB(room-ui): labels for the v0.3 tasks; add them to TASK_ORDER with the meter work.
  interviewerTurn: 'Interviewer turns',
  hearTurn: 'Hearing what you said',
  reviewCode: 'Complexity check of your code',
  finalReport: 'Report',
  generateProblem: 'Writing a problem',
  speak: 'Interviewer voice',
};

/**
 * Display order of the per-task inference table: the on-device tasks first, then the cloud-only
 * ones. `speak` is left out on purpose: the voice has its own line under the table.
 */
export const TASK_ORDER: readonly TaskName[] = [
  'classifyUtterance', 'classifyApproach', 'answerClarification', 'interviewerReply', 'pickHint',
  'polishEnglish', 'howToSay', 'pickFollowUp', 'reviewCode', 'finalReport', 'generateProblem',
];

export interface TaskRow {
  task: TaskName;
  label: string;
  onDevice: number;
  cloud: number;
  rule: number;
}

export function taskRows(meter: MeterSnapshot): TaskRow[] {
  const rows: TaskRow[] = [];
  for (const task of TASK_ORDER) {
    const counts = meter.byTask[task];
    if (!counts) continue;
    if (counts.onDevice + counts.cloud + counts.rule === 0) continue;
    rows.push({ task, label: TASK_LABELS[task], ...counts });
  }
  return rows;
}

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

/**
 * The headphones sentence on the start overlay, from what the candidate chose on the setup screen:
 * with headphones the microphone stays open while the interviewer speaks; without, it is ignored.
 */
export function headphonesLine(headphones: boolean): string {
  return headphones
    ? 'on, as you ticked on the setup screen. The microphone keeps listening while the interviewer speaks, so you '
      + 'can talk over it.'
    : 'not ticked on the setup screen, so the microphone waits while the interviewer speaks: answer once it has '
      + 'finished. If you are wearing headphones, tick the box there and you can talk over the interviewer.';
}

export function modelLine(onDevice: OnDeviceState, cloudMode: boolean): string {
  if (cloudMode) return 'Cloud mode: the interviewer runs on Gemini in the cloud';
  if (onDevice === 'available') return 'On-device model ready';
  if (onDevice === 'downloading') return 'On-device model is still downloading';
  return 'On-device model is not ready';
}

/**
 * The privacy sentence on the start overlay. It must be true for the mode the session is in:
 * cloud mode sends the candidate's words out, and speech recognition is only local when the
 * recogniser says so.
 */
export function privacyLine(cloudMode: boolean, speechLocal: boolean): string {
  if (cloudMode) {
    const speech = speechLocal
      ? 'Speech recognition itself runs on this device.'
      : "Speech recognition may use your browser's online speech service.";
    return 'Cloud mode: this computer has no on-device model, so what you say, what you type and your code '
      + `are sent to Gemini in the cloud to run the interviewer, as you agreed on the setup screen. ${speech}`;
  }
  const words = speechLocal
    ? 'What you say and type is handled on this device, including speech recognition.'
    : "What you type is handled on this device. Speech recognition may use your browser's online speech "
      + 'service; the text it produces stays on this device.';
  return `${words} Your code goes to the cloud for a complexity check, only after it passes every hidden `
    + "test, and nothing is uploaded for the report unless you approve it. The interviewer's own lines may be "
    + 'sent to a cloud voice to be read aloud.';
}

export function offlineLine(cloudMode: boolean): string {
  return cloudMode
    ? "You're offline. Without an on-device model the interviewer falls back to simple built-in rules until "
      + "you're back online; your report will be generated then."
    : "You're offline. The interview continues on this device; your report will be generated when you're back online.";
}

/** A thrown value as a clause that fits "Could not start: … ." (no trailing full stop of its own). */
export function errorText(err: unknown): string {
  const message = err instanceof Error ? err.message.trim().replace(/[.!\s]+$/, '') : '';
  return message === '' ? 'something went wrong' : message;
}

// Han characters, exactly as the session counts them: the two must agree on every message.
const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;

/**
 * True when at least half of the non-space characters are Chinese. The session hands such a typed
 * message to the English coach instead of the interviewer, so there is nothing to ask about.
 */
export function mostlyChinese(text: string): boolean {
  const chars = [...text.replace(/\s/g, '')];
  if (chars.length === 0) return false;
  return chars.filter((ch) => CJK.test(ch)).length * 2 >= chars.length;
}
