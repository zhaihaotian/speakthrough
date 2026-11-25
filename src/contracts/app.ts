// App-level contract: the service bundle every screen receives, and the props of each screen.
// src/app (lead-owned) builds the Services object and switches between screens.

import type { AiClient, OnDeviceState, Readiness } from './ai';
import type { Backend, LocalArchive } from './backend';
import type { InterviewerStyle } from './interview';
import type { Problem } from './problem';
import type { Report } from './report';
import type { CodeRunner } from './runner';
import type { SessionStore, TranscriptLine } from './session';
import type { MicCheck, Speaker, SpeechInput, ZhHelp } from './speech';
import type { Meter } from './telemetry';

export interface Settings {
  style: InterviewerStyle;
  /**
   * The user agreed that, without an on-device model, their words go to cloud Gemini (cloud mode).
   * Asked on Setup only on a machine whose on-device model is not usable; Start stays disabled there
   * until it is given. With a usable model nothing is asked: there is one way the interview runs
   * (InterviewMode), and Setup says what it sends. Wave 11 removed the `interviewMode` setting; a
   * stored value from an earlier version is dropped when the settings load.
   */
  cloudModeAccepted: boolean;
  /** Demo mode: show the hidden notes, the interviewer's checklist and hidden-test results. */
  debug: boolean;
  voiceMuted: boolean;
  /** 'cloud' = natural Gemini voice; 'browser' = instant browser voice. */
  voice: 'cloud' | 'browser';
  /** With headphones the candidate can talk over the interviewer; without, the mic is ignored while it speaks. */
  headphones: boolean;
  lastProblemId: string | null;
}

export const DEFAULT_SETTINGS: Settings = {
  style: { format: 'google', strictness: 'strict', allowRun: true },
  cloudModeAccepted: false,
  debug: false,
  voiceMuted: false,
  voice: 'cloud',
  headphones: false,
  lastProblemId: null,
};

export interface Services {
  backend: Backend;
  archive: LocalArchive;
  meter: Meter;
  ai: AiClient;
  readiness: Readiness;
  speech: SpeechInput;
  speaker: Speaker;
  zh: ZhHelp;
  runner: CodeRunner;
  /** Built-in bank; pasted and generated problems live in archive.listProblems(). */
  problems: readonly Problem[];

  online(): boolean;
  onOnline(cb: (online: boolean) => void): () => void;

  settings(): Settings;
  updateSettings(patch: Partial<Settings>): void;
  onSettings(cb: (settings: Settings) => void): () => void;

  /** Last known on-device model state (probed at startup; refresh after a download). */
  onDevice(): OnDeviceState;
  refreshOnDevice(): Promise<OnDeviceState>;
  /** Fires whenever the known on-device state changes (the start-up probe, a refresh). */
  onOnDevice(cb: (state: OnDeviceState) => void): () => void;

  /** v0.3 (P1): a mic check for Setup. A new one per check; dispose() it when done. */
  createMicCheck(): MicCheck;

  /** Creates the session for the room. The caller then calls session.actions.start() from a click. */
  createSession(problem: Problem, style: InterviewerStyle, opts?: { debug?: boolean }): SessionStore;
}

/** src/ui/setup/index.tsx → export function SetupScreen */
export interface SetupScreenProps {
  onStart(problem: Problem, style: InterviewerStyle, opts: { debug: boolean }): void;
  onHistory(): void;
}

/** src/ui/room/index.tsx → export function RoomScreen. Shown while the interview is live. */
export interface RoomScreenProps {
  session: SessionStore;
  /** Leave without a report (back to Setup). */
  onLeave(): void;
}

/**
 * src/ui/report/index.tsx → export function ReportScreen. Shown once session.report.state is not
 * 'none': the upload consent dialog, the generating state, the deferred (offline) state, the report.
 */
export interface ReportScreenProps {
  session: SessionStore;
  onAgain(): void;
  onHistory(): void;
}

/** src/ui/report/index.tsx → export function ReportView. Pure: also used by History for past sessions. */
export interface ReportViewProps {
  report: Report;
  lines: TranscriptLine[];
  onAgain?: () => void;
}

/** src/ui/history/index.tsx → export function HistoryScreen */
export interface HistoryScreenProps {
  onBack(): void;
}
