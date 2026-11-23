// Pure text helpers for the room. Everything a test wants to pin down about wording lives here,
// so the components stay markup only.

import type { MeterSnapshot, MicView, OnDeviceState, RunCaseResult, RunnerStatus, SessionStatus, SessionView, TaskName } from '@/contracts';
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
  local: string;
  cloud: string;
  /** One sentence for assistive tech and the tooltip. */
  label: string;
}

/** The two Hybrid meter badges. Every number comes from the snapshot; nothing here is a constant. */
export function meterText(meter: MeterSnapshot): MeterText {
  const localAvg = meter.avgOnDeviceMs === null ? '' : ` · avg ${secs(meter.avgOnDeviceMs)}`;
  const cloudAvg = meter.avgCloudMs === null ? '' : ` · avg ${secs(meter.avgCloudMs)}`;
  return {
    local: `⚡ ${meter.onDevice} on-device${localAvg}`,
    cloud: `☁ ${meter.cloud} cloud${cloudAvg}`,
    label:
      `AI calls so far: ${meter.onDevice} on this device${localAvg ? `, average ${secs(meter.avgOnDeviceMs ?? 0)}` : ''}; `
      + `${meter.cloud} in the cloud${cloudAvg ? `, average ${secs(meter.avgCloudMs ?? 0)}` : ''}. Open for details.`,
  };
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
  reviewCode: 'Complexity check of your code',
  finalReport: 'Report',
  generateProblem: 'Writing a problem',
  speak: 'Interviewer voice',
};

/** Display order of the per-task table: the on-device tasks first, then the cloud-only ones. */
export const TASK_ORDER: readonly TaskName[] = [
  'classifyUtterance', 'classifyApproach', 'answerClarification', 'interviewerReply', 'pickHint',
  'polishEnglish', 'howToSay', 'pickFollowUp', 'reviewCode', 'finalReport', 'generateProblem', 'speak',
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

export interface PillText {
  /** Modifier class on `.pill` (theme.css): listening, speaking, zh, quiet, thinking or ''. */
  cls: string;
  text: string;
  title: string;
}

export function micPill(mic: MicView, status: SessionStatus, speechLocal: boolean): PillText {
  if (status === 'finishing' || status === 'ended') {
    return { cls: '', text: 'Interview ended', title: 'The microphone is off.' };
  }
  switch (mic) {
    case 'listening':
      return {
        cls: 'listening',
        text: 'Listening',
        title: speechLocal
          ? 'Speech is turned into text on this device.'
          : "Speech is turned into text by your browser's speech service.",
      };
    case 'speaking':
      return { cls: 'speaking', text: 'Interviewer speaking', title: 'The interviewer is speaking.' };
    case 'thinking':
      return { cls: 'thinking', text: 'Thinking…', title: 'The interviewer is working out a reply.' };
    case 'zh':
      return { cls: 'zh', text: 'Listening for Chinese', title: 'The interviewer does not hear this.' };
    case 'denied':
      return {
        cls: 'quiet',
        text: 'Microphone blocked',
        title: 'Allow the microphone in the site settings, or type what you want to say.',
      };
    case 'unsupported':
      return {
        cls: 'quiet',
        text: 'No speech recognition: type instead',
        title: 'This browser has no speech recognition. Type what you want to say.',
      };
    case 'muted':
    case 'off':
      return { cls: '', text: 'Mic off', title: 'The microphone is off. You can type instead.' };
  }
}

/** True while the microphone is actually in use (for the on/off toggle). */
export function micIsOn(mic: MicView): boolean {
  return mic === 'listening' || mic === 'speaking' || mic === 'thinking' || mic === 'zh';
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
 * Has the wrap-up begun? Then "End interview" would skip straight to the report, and the button
 * must say so. The view has no phase field, so this reads the two signals it does have.
 */
export function wrapUpSignal(view: Pick<SessionView, 'status' | 'debug'>): boolean {
  if (view.status === 'finishing' || view.status === 'ended') return true;
  return view.debug.lastMove === 'selfAssess' || view.debug.lastMove === 'wrapUp';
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
  return `${words} Your code goes to the cloud for one complexity check, only after it passes every hidden `
    + 'test, and nothing is uploaded for the report unless you approve it.';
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
