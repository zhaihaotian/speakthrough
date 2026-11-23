// Routing config contract. Defaults are bundled; Firebase Remote Config parameter `routing_policy`
// (JSON) may override them at run time. Every remote value is validated against these types and
// the allowlists below; anything invalid is ignored.
//
// Remote Config never decides where private data goes: see cloudAllowedForPrivate in AiDeps.

import type { TaskName } from './ai';

export type InferenceModeName = 'PREFER_ON_DEVICE' | 'ONLY_ON_DEVICE' | 'ONLY_IN_CLOUD' | 'PREFER_IN_CLOUD';

export interface RoutingPolicy {
  tasks: Record<TaskName, { mode: InferenceModeName }>;
  /** Interactive cloud calls walk this chain on 429 / 5xx / timeout. */
  cloudModelChain: string[];
  /** Work the user is not waiting on turn by turn: problem notes, final report. */
  strongModelChain: string[];
  ttsModel: string;
  ttsVoice: string;
  onDeviceTimeoutMs: number;
  cloudTimeoutMs: number;
  strongTimeoutMs: number;
  english: { enabled: boolean; minShowIntervalSec: number };
  interviewer: { stuckAfterSec: number; warnAtSecLeft: number[]; maxHintLevel: number };
}

export const DEFAULT_ROUTING: RoutingPolicy = {
  tasks: {
    classifyUtterance: { mode: 'PREFER_ON_DEVICE' },
    classifyApproach: { mode: 'PREFER_ON_DEVICE' },
    answerClarification: { mode: 'PREFER_ON_DEVICE' },
    interviewerReply: { mode: 'PREFER_ON_DEVICE' },
    pickHint: { mode: 'PREFER_ON_DEVICE' },
    polishEnglish: { mode: 'PREFER_ON_DEVICE' },
    howToSay: { mode: 'PREFER_ON_DEVICE' },
    pickFollowUp: { mode: 'PREFER_ON_DEVICE' },
    reviewCode: { mode: 'ONLY_IN_CLOUD' },
    finalReport: { mode: 'ONLY_IN_CLOUD' },
    generateProblem: { mode: 'ONLY_IN_CLOUD' },
    speak: { mode: 'ONLY_IN_CLOUD' },
  },
  cloudModelChain: ['gemini-3.5-flash-lite', 'gemini-3.8-flash'],
  // Measured 2026-11-23 on the free tier: gemini-4-hydrogen timed out at 45 s or answered 500
  // "high demand", gemini-3.8-flash hit its 20-requests-a-day limit, gemini-3.5-flash-lite wrote a
  // good report in about 8 s. Light model first; switch through Remote Config when quota allows.
  strongModelChain: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-3.8-flash'],
  ttsModel: 'gemini-3.8-flash-tts',
  ttsVoice: 'Kore',
  onDeviceTimeoutMs: 8000,
  cloudTimeoutMs: 12000,
  strongTimeoutMs: 30000,
  english: { enabled: true, minShowIntervalSec: 15 },
  interviewer: { stuckAfterSec: 90, warnAtSecLeft: [900, 600], maxHintLevel: 5 },
};

/** Remote Config may only name models from this list. */
export const ALLOWED_MODELS: readonly string[] = [
  'gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-3.8-flash-tts',
];

/** Tasks that must stay cloud-only whatever Remote Config says (too hard or too long for the on-device model). */
export const CLOUD_ONLY_TASKS: readonly TaskName[] = ['reviewCode', 'finalReport', 'generateProblem', 'speak'];

/**
 * Tasks whose input contains the candidate's own words or code. They reach the cloud only when
 * the user has agreed to cloud mode (no on-device model on this machine). Hard-coded on purpose.
 */
export const PRIVATE_TASKS: readonly TaskName[] = [
  'classifyUtterance', 'classifyApproach', 'answerClarification', 'interviewerReply',
  'pickHint', 'polishEnglish', 'howToSay', 'pickFollowUp',
];

export const REMOTE_CONFIG_KEY = 'routing_policy';
