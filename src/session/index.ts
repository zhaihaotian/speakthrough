// Session controller: the conductor of one interview. `createSession` is the factory named in
// src/contracts/factories.ts; `createSessionWith` lets tests and demos swap the interviewer policy.

import type { CreatePolicy, CreateSession, SessionDeps, SessionStore } from '@/contracts';
import { createController } from './controller';
import type { ControllerOptions } from './controller';
import { createLeadPolicy } from './lead/policy';
import { createPolicy } from './policy';

export interface SessionOverrides extends Omit<ControllerOptions, 'createPolicy'> {
  /** A scripted or alternative policy; the real interviewer policy by default. */
  createPolicy?: CreatePolicy;
}

export function createSessionWith(deps: SessionDeps, overrides: SessionOverrides = {}): SessionStore {
  const standard = deps.interviewer === 'lead' ? createLeadPolicy : createPolicy;
  return createController(deps, { ...overrides, createPolicy: overrides.createPolicy ?? standard });
}

export const createSession: CreateSession = (deps) => createSessionWith(deps);
