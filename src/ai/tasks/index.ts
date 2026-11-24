// The task registry: one spec per text task.

import { answerClarification } from './answerClarification';
import { classifyApproach } from './classifyApproach';
import { classifyUtterance } from './classifyUtterance';
import { finalReport } from './finalReport';
import { generateProblem } from './generateProblem';
import { hearTurn } from './hearTurn';
import { howToSay } from './howToSay';
import { interviewerReply } from './interviewerReply';
import { interviewerTurn } from './interviewerTurn';
import { pickFollowUp } from './pickFollowUp';
import { pickHint } from './pickHint';
import { polishEnglish } from './polishEnglish';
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
  interviewerTurn, // ITER2-STUB(ai)
  hearTurn, // ITER2-STUB(ai)
  reviewCode,
  finalReport,
  generateProblem,
};

export const TEXT_TASK_NAMES = Object.keys(TASKS) as TextTaskName[];

export type { TaskSpec, TextTaskName } from './types';
