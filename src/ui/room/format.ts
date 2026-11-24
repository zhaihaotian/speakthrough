// Pure text helpers for the room. Everything a test wants to pin down about wording lives here,
// so the components stay markup only.

import type {
  InterviewMode, InterviewerView, MeterSnapshot, OnDeviceState, RunCaseResult, RunnerStatus, TaskName, ZhReadiness,
} from '@/contracts';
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
  interviewerTurn: 'Interviewer turns',
  hearTurn: 'Hearing what you said',
  reviewCode: 'Complexity check of your code',
  finalReport: 'Report',
  generateProblem: 'Writing a problem',
  speak: 'Interviewer voice',
};

/**
 * Display order of the per-task inference table: the v0.3 turn tasks (hearing, the interviewer's
 * brain) first, then the other on-device tasks, then the cloud-only ones. `speak` is left out on purpose: the voice has its own line under the table.
 */
export const TASK_ORDER: readonly TaskName[] = [
  'hearTurn', 'interviewerTurn', 'classifyUtterance', 'classifyApproach', 'answerClarification', 'interviewerReply', 'pickHint',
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
export function privacyLine(
  cloudMode: boolean, speechLocal: boolean, mode: InterviewMode | null = null, deviceVoice: boolean | null = null,
): string {
  if (cloudMode) {
    const speech = speechLocal
      ? 'Speech recognition itself runs on this device.'
      : "Speech recognition may use your browser's online speech service.";
    // Cloud mode also covers a model that is downloadable, downloading or not answering (wave 5, m5).
    return 'Cloud mode: without a ready on-device model, what you say, what you type and your code '
      + `are sent to Gemini in the cloud to run the interviewer, as you agreed on the setup screen. ${speech}`;
  }
  if (mode === 'hybrid') return hybridPrivacyLine(speechLocal);
  const words = speechLocal
    ? 'What you say and type is handled on this device, including speech recognition.'
    : "What you type is handled on this device. Speech recognition may use your browser's online speech "
      + 'service; the text it produces stays on this device.';
  // Private mode gives no line to the cloud voice (CLAUDE.md rule 8); the iteration-1 path still may.
  const voice = mode === 'private'
    ? privateVoiceSentence(deviceVoice)
    : "The interviewer's own lines may be sent to a cloud voice to be read aloud.";
  // Lead decision 7 (wave 5): in private mode the check's one sentence may open the follow-up.
  const followUp = mode === 'private' ? ' One sentence from that check can start the follow-up question.' : '';
  return `${words} Your code goes to the cloud for a complexity check, only after it passes every hidden `
    + `test, and nothing is uploaded for the report unless you approve it.${followUp} ${voice}`;
}

/**
 * Lead decision 2 (wave 4): private mode speaks only with a voice that runs on the device, or not at
 * all. `deviceVoice` is speaker.deviceVoice(); null = not known yet, so no claim either way.
 */
function privateVoiceSentence(deviceVoice: boolean | null): string {
  if (deviceVoice === true) return 'The interviewer speaks with a voice on this device, never an online voice.';
  if (deviceVoice === false) {
    return 'This browser has no voice on this device, so the interviewer is text only: its lines are shown, not read aloud.';
  }
  return 'The interviewer speaks only with a voice on this device; if this browser has none, its lines are shown as text.';
}

/**
 * Hybrid mode (chosen on Setup): the interviewer's replies are written in the cloud, so the text of
 * the conversation and the code leave the device on every turn. The audio never does.
 */
function hybridPrivacyLine(speechLocal: boolean): string {
  const speech = speechLocal
    ? 'Your voice stays on this device: speech recognition runs here.'
    : "Speech recognition may use your browser's online speech service.";
  return `Hybrid mode, as you chose on the setup screen: on each turn, the text of what you say and type, your code `
    + 'and its test results are sent to Gemini in the cloud so the interviewer can reply. When the cloud is slow or '
    + `out of reach, the interviewer carries on without it. ${speech} Nothing is uploaded for the report `
    + "unless you approve it. The interviewer's own lines may be sent to a cloud voice to be read aloud, "
    + 'and they can quote your code.';
}

/** `engine` is `view.interviewer.engine`: on 'rules' no model words the replies, so none is named. */
export function offlineLine(cloudMode: boolean, engine?: InterviewerView['engine']): string {
  if (cloudMode) {
    return "You're offline. Without an on-device model the interviewer falls back to simple built-in rules until "
      + "you're back online; your report will be generated then.";
  }
  if (engine === 'rules') {
    return "You're offline. The interviewer goes on with its built-in replies; your report will be generated when "
      + "you're back online.";
  }
  return "You're offline. The interview continues on this device; your report will be generated when you're back online.";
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

// ---------- v0.3: the interviewer's brain and Chinese help ----------

export type EngineSwitch = NonNullable<InterviewerView['lastSwitch']>;

/** How long the engine banner stays up unless dismissed. */
export const ENGINE_BANNER_MS = 8000;

/**
 * One true sentence per switch (docs/briefs/iter2/room-ui.md). `engine` is where the next reply is
 * worded now: a switch to the device can be followed by layer 1 without a new entry (wave 4: the
 * device does not word replies by default), and then "runs on this device" would be false.
 */
export function engineSwitchText(change: EngineSwitch, engine?: InterviewerView['engine']): string {
  if (change.reason === 'back' || change.to === 'cloud') return 'The interviewer is back on the cloud model.';
  const ending = change.to === 'rules' || engine === 'rules'
    ? 'so the interviewer uses its built-in replies.'
    : 'so the interviewer runs on this device.';
  switch (change.reason) {
    case 'misses':
      // In private mode it is the on-device model that keeps missing: never blame the cloud for that.
      return `${change.from === 'device' ? 'The on-device model' : 'The cloud model'} is slow right now, ${ending}`;
    case 'quota':
      return `The cloud model's free quota is used up for now, ${ending}`;
    case 'offline':
      return `You're offline, ${ending}`;
  }
}

/** Identity of a switch, so the same entry seen in two views does not raise the banner twice. */
export function engineSwitchKey(change: EngineSwitch | null): string | null {
  return change === null ? null : `${change.at}|${change.from}|${change.to}|${change.reason}`;
}

export interface ZhStateText {
  /** 'idle' when absent. Used as a class and for tests. */
  state: ZhReadiness['state'];
  /** Short visible text next to the hold button; null when there is nothing worth the space. */
  text: string | null;
  /** The longer sentence for the tooltip; null when there is nothing to add. */
  title: string | null;
}

/** 0.437 → 44. Clamped, so a stray value never reads "120 %". */
export function percent(fraction: number): number {
  if (!Number.isFinite(fraction)) return 0;
  return Math.round(Math.min(1, Math.max(0, fraction)) * 100);
}

/** What the mic bar says about Chinese help. Absent = idle (iteration-1 sessions). */
export function zhStateText(zh: ZhReadiness | undefined): ZhStateText {
  const ready = zh ?? { state: 'idle' as const };
  switch (ready.state) {
    case 'idle':
      return { state: 'idle', text: null, title: null };
    case 'ready':
      return { state: 'ready', text: null, title: 'Chinese help is ready.' };
    case 'downloading': {
      const pct = percent(ready.fraction);
      return {
        state: 'downloading',
        text: `Chinese: downloading ${pct} %`,
        title: `Chinese help is still downloading (${pct} %). You can hold the button already: what you say in `
          + 'Chinese is kept.',
      };
    }
    case 'unavailable': {
      const reason = ready.reason.trim().replace(/[.\s]+$/, '');
      return {
        state: 'unavailable',
        text: 'Chinese: unavailable',
        title: `Chinese help is unavailable${reason === '' ? '' : `: ${reason}`}. You can type Chinese in the English `
          + 'coach box instead.',
      };
    }
  }
}
