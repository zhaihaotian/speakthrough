import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText } from '@/ui/components/errorText';
import { createProblem, ProblemCreationError } from './createProblem';
import type { CreatedProblem, CreateDeps, CreateRequest, CreateStage } from './createProblem';

export type CreatorKind = 'paste' | 'generate';

export interface ProblemCreator {
  /** The one job in progress, if any. Only one runs at a time: each is a slow cloud call. */
  job: { kind: CreatorKind; stage: CreateStage } | null;
  /** The last failure, kept until the same form is submitted again. */
  failure: { kind: CreatorKind; message: string } | null;
  start(kind: CreatorKind, request: CreateRequest): void;
  /** Stops waiting for the cloud. Not offered once the problem is being saved. */
  cancel(): void;
}

/**
 * Runs createProblem for the paste and generate forms: one job at a time, cancellable, and
 * silent after unmount (the request is aborted and its result ignored).
 */
export function useProblemCreator(
  deps: CreateDeps,
  onCreated: (kind: CreatorKind, created: CreatedProblem) => void,
): ProblemCreator {
  const [job, setJob] = useState<ProblemCreator['job']>(null);
  const [failure, setFailure] = useState<ProblemCreator['failure']>(null);
  // The controller of the current job doubles as its identity: a job whose controller is no
  // longer here was cancelled or belongs to an unmounted screen, and may not touch state.
  const current = useRef<AbortController | null>(null);
  const latest = useRef({ deps, onCreated });
  latest.current = { deps, onCreated };

  useEffect(() => () => {
    current.current?.abort();
    current.current = null;
  }, []);

  const start = useCallback((kind: CreatorKind, request: CreateRequest) => {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    const live = () => current.current === controller;
    setFailure(null);
    setJob({ kind, stage: 'writing' });

    createProblem(latest.current.deps, request, {
      signal: controller.signal,
      onStage: (stage) => { if (live()) setJob({ kind, stage }); },
    }).then(
      (created) => {
        if (!live()) return;
        current.current = null;
        setJob(null);
        latest.current.onCreated(kind, created);
      },
      (err: unknown) => {
        if (!live()) return;
        current.current = null;
        setJob(null);
        const message = err instanceof ProblemCreationError
          ? err.message
          : `Something went wrong while preparing the problem (${errorText(err)}). Try again.`;
        setFailure({ kind, message });
      },
    );
  }, []);

  const cancel = useCallback(() => {
    if (!current.current) return;
    current.current.abort();
    current.current = null;
    setJob(null);
  }, []);

  return { job, failure, start, cancel };
}
