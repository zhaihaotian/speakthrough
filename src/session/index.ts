// Session controller: the conductor of one interview. `createSession` is the factory named in
// src/contracts/factories.ts.

import type { CreateSession } from '@/contracts';
import { createController } from './controller';
import { createLeadPolicy } from './lead/policy';

export const createSession: CreateSession = (deps) => createController(deps, { createPolicy: createLeadPolicy });
