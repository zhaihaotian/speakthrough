// ITER2-STUB(ai): on-device hearing of one turn's audio. Replace this whole file
// (docs/briefs/iter2/ai.md). Nothing calls it yet: client.ts and fake.ts reject DIRECT_TASKS with
// AiMissError until the AI package builds them.

import type { TaskSpec } from './types';
import { BadOutputError } from '../json';
import { obj } from '../schema';

export const hearTurn: TaskSpec<'hearTurn'> = {
  name: 'hearTurn',
  system: 'Not built yet. Reply with JSON only: {}',
  schema: obj({}),
  buildPrompt: () => '',
  parse() {
    throw new BadOutputError('hearTurn is not built yet');
  },
};
