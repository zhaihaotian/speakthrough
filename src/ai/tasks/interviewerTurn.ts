// ITER2-STUB(ai): the brain task. Replace this whole file (docs/briefs/iter2/ai.md): prompt, schema,
// parse with the content guards, few-shot for the device leg. Nothing calls it yet: client.ts and
// fake.ts reject DIRECT_TASKS with AiMissError until the AI package builds them.

import type { TaskSpec } from './types';
import { BadOutputError } from '../json';
import { obj } from '../schema';

export const interviewerTurn: TaskSpec<'interviewerTurn'> = {
  name: 'interviewerTurn',
  system: 'Not built yet. Reply with JSON only: {}',
  schema: obj({}),
  buildPrompt: () => '',
  parse() {
    throw new BadOutputError('interviewerTurn is not built yet');
  },
};
