// The task registry: one spec per routed text task. The v0.3 direct tasks are not here: their
// specs are interviewerTurn.ts and hearTurn.ts, and direct.ts runs them.

import { answerClarification } from './answerClarification';
import { classifyApproach } from './classifyApproach';
import { classifyUtterance } from './classifyUtterance';
import { coachTurns } from './coachTurns';
import { finalReport } from './finalReport';
import { generateProblem } from './generateProblem';
import { howToSay } from './howToSay';
import { interviewerAct } from './interviewerAct';
import { interviewerReply } from './interviewerReply';
import { pickFollowUp } from './pickFollowUp';
import { pickHint } from './pickHint';
import { polishEnglish } from './polishEnglish';
import { refineTurn } from './refineTurn';
import { reviewCode } from './reviewCode';
import type { TaskSpec, TextTaskName } from './types';

export const TASKS: { readonly [K in TextTaskName]: TaskSpec<K> } = {
  classifyUtterance,
  classifyApproach,
  answerClarification,
  interviewerReply,
  pickHint,
  polishEnglish,
  howToSay,
  pickFollowUp,
  reviewCode,
  finalReport,
  generateProblem,
  coachTurns,
  interviewerAct,
  refineTurn,
};

export const TEXT_TASK_NAMES = Object.keys(TASKS) as TextTaskName[];

export type { TaskSpec, TextTaskName } from './types';
