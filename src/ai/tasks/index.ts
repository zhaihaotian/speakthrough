// The task registry: one spec per text task. hearTurn's prompts are in hearTurn.ts (direct.ts runs it).

import { coachTurns } from './coachTurns';
import { finalReport } from './finalReport';
import { generateProblem } from './generateProblem';
import { howToSay } from './howToSay';
import { interviewerAct } from './interviewerAct';
import { polishEnglish } from './polishEnglish';
import { refineTurn } from './refineTurn';
import { reviewCode } from './reviewCode';
import type { TaskSpec, TextTaskName } from './types';

export const TASKS: { readonly [K in TextTaskName]: TaskSpec<K> } = {
  interviewerAct,
  howToSay,
  coachTurns,
  reviewCode,
  finalReport,
  generateProblem,
  refineTurn,
  polishEnglish,
};

export const TEXT_TASK_NAMES = Object.keys(TASKS) as TextTaskName[];

export type { TaskSpec, TextTaskName } from './types';
