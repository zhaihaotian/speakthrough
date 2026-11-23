import { useCallback, useEffect, useRef, useState } from 'react';
import type { LocalArchive, Problem } from '@/contracts';
import { errorText } from '@/ui/components/errorText';
import { useMountedRef } from '@/ui/components/hooks';

export interface OwnProblems {
  /** Problems made this visit first, then the saved ones in the archive's order. */
  problems: readonly Problem[];
  status: 'loading' | 'ready' | 'error';
  /** Why the saved problems could not be read, or why a removal failed. */
  error: string | null;
  reload(): void;
  /** Shows a problem that createProblem just made. `saved` is false when storing it failed. */
  add(problem: Problem, saved: boolean): void;
  /** Deletes from this device. Resolves true when it is gone. */
  remove(id: string): Promise<boolean>;
}

function isListable(value: unknown): value is Problem {
  if (typeof value !== 'object' || value === null) return false;
  const p = value as Partial<Problem>;
  return typeof p.id === 'string' && typeof p.title === 'string' && Array.isArray(p.topics)
    && typeof p.hidden === 'object' && p.hidden !== null;
}

/** The user's pasted and generated problems, kept in IndexedDB on this device. */
export function useOwnProblems(archive: Pick<LocalArchive, 'listProblems' | 'deleteProblem'>): OwnProblems {
  const mounted = useMountedRef();
  const [problems, setProblems] = useState<readonly Problem[]>([]);
  const [status, setStatus] = useState<OwnProblems['status']>('loading');
  const [error, setError] = useState<string | null>(null);
  // Bumped by every load: a slow earlier read must not overwrite a newer one.
  const loadSeq = useRef(0);
  // Problems that exist only in memory (their save failed): there is nothing to delete for them.
  const unsaved = useRef(new Set<string>());
  // Everything made during this visit. A read of the archive that began before a problem was
  // saved comes back without it, and must not take it off the screen (it may be the chosen one).
  const madeHere = useRef(new Set<string>());

  const load = useCallback(async (): Promise<void> => {
    loadSeq.current += 1;
    const seq = loadSeq.current;
    try {
      const saved = await archive.listProblems();
      if (!mounted.current || seq !== loadSeq.current) return;
      const listable = (Array.isArray(saved) ? saved : []).filter(isListable);
      setProblems((current) => {
        const ids = new Set(listable.map((p) => p.id));
        return [...current.filter((p) => madeHere.current.has(p.id) && !ids.has(p.id)), ...listable];
      });
      setStatus('ready');
      setError(null);
    } catch (err) {
      if (!mounted.current || seq !== loadSeq.current) return;
      setStatus('error');
      setError(`Your saved problems could not be read from this browser (${errorText(err)}).`);
    }
  }, [archive, mounted]);

  useEffect(() => { void load(); }, [load]);

  const reload = useCallback(() => {
    setStatus('loading');
    setError(null);
    void load();
  }, [load]);

  const add = useCallback((problem: Problem, saved: boolean) => {
    madeHere.current.add(problem.id);
    if (saved) unsaved.current.delete(problem.id);
    else unsaved.current.add(problem.id);
    setProblems((current) => [problem, ...current.filter((p) => p.id !== problem.id)]);
  }, []);

  const remove = useCallback(async (id: string): Promise<boolean> => {
    try {
      // A problem that never reached the archive has nothing to delete there.
      if (!unsaved.current.has(id)) await archive.deleteProblem(id);
    } catch (err) {
      if (mounted.current) setError(`That problem could not be removed (${errorText(err)}). Try again.`);
      return false;
    }
    unsaved.current.delete(id);
    madeHere.current.delete(id);
    if (mounted.current) {
      setProblems((current) => current.filter((p) => p.id !== id));
      setError(null);
    }
    return true;
  }, [archive, mounted]);

  return { problems, status, error, reload, add, remove };
}
