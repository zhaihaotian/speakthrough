import { describe, expect, it } from 'vitest';
import { AiUnavailableError } from '@/contracts';
import type { Problem, ProblemValidation, RunOpts, TaskIO } from '@/contracts';
import { HIDDEN_MARK, makeProblem } from '../fakeServices';
import { createProblem, ProblemCreationError } from './createProblem';
import type { CreateDeps, CreateStage } from './createProblem';

interface Harness {
  deps: CreateDeps;
  inputs: TaskIO['generateProblem']['in'][];
  validated: Problem[];
  saved: Problem[];
}

function harness(options: {
  written?: unknown;
  writeError?: Error;
  validation?: ProblemValidation;
  validateError?: Error;
  saveError?: Error;
  online?: boolean;
  taken?: string[];
} = {}): Harness {
  const inputs: Harness['inputs'] = [];
  const validated: Problem[] = [];
  const saved: Problem[] = [];
  const deps: CreateDeps = {
    ai: {
      // Only generateProblem is exercised; the cast keeps the generic signature of AiClient.run.
      run: (async (_task: string, input: TaskIO['generateProblem']['in'], _opts?: RunOpts) => {
        inputs.push(input);
        if (options.writeError) throw options.writeError;
        return { value: options.written ?? makeProblem({ id: 'whatever', source: 'bank' }), source: 'cloud', latencyMs: 5, task: 'generateProblem' };
      }) as CreateDeps['ai']['run'],
    },
    runner: {
      validate: async (problem) => {
        validated.push(problem);
        if (options.validateError) throw options.validateError;
        return options.validation ?? { ok: true, badTests: [], error: null };
      },
    },
    archive: {
      saveProblem: async (problem) => {
        if (options.saveError) throw options.saveError;
        saved.push(problem);
      },
    },
    online: () => options.online ?? true,
    takenIds: () => new Set(options.taken ?? []),
  };
  return { deps, inputs, validated, saved };
}

async function failure(run: Promise<unknown>): Promise<ProblemCreationError> {
  try {
    await run;
  } catch (err) {
    if (err instanceof ProblemCreationError) return err;
    throw err;
  }
  throw new Error('expected createProblem to refuse');
}

describe('createProblem', () => {
  it('sends pasted text to the cloud, checks it, saves it and reports the stages', async () => {
    const h = harness();
    const stages: CreateStage[] = [];
    const created = await createProblem(h.deps, { pasted: '  Find two numbers that add up to a target.  ' }, { onStage: (s) => stages.push(s) });

    expect(h.inputs).toEqual([{ pasted: 'Find two numbers that add up to a target.' }]);
    expect(stages).toEqual(['writing', 'checking', 'saving']);
    expect(created.problem.source).toBe('pasted');
    expect(created.problem.id).toBe('own-two-sum');
    expect(created).toMatchObject({ kept: 8, dropped: 0, saveError: null });
    expect(h.saved).toEqual([created.problem]);
  });

  it('sends only topic and difficulty when generating, and marks the problem as generated', async () => {
    const h = harness();
    const created = await createProblem(h.deps, { topic: ' sliding window ', difficulty: 'hard' });
    expect(h.inputs).toEqual([{ topic: 'sliding window', difficulty: 'hard' }]);
    expect(created.problem.source).toBe('generated');
  });

  it('gives the problem an id nothing else uses', async () => {
    const h = harness({ taken: ['two-sum', 'own-two-sum', 'own-two-sum-2'] });
    const created = await createProblem(h.deps, { topic: 'arrays' });
    expect(created.problem.id).toBe('own-two-sum-3');
  });

  it('drops the tests the reference solution fails and keeps the rest in order', async () => {
    const h = harness({ validation: { ok: false, badTests: [2, 5], error: null } });
    const before = makeProblem().hidden.tests;
    const created = await createProblem(h.deps, { pasted: 'a pasted problem statement' });

    expect(created).toMatchObject({ kept: 6, dropped: 2 });
    expect(created.problem.hidden.tests).toEqual(before.filter((_, i) => i !== 2 && i !== 5));
    expect(h.saved[0]?.hidden.tests).toHaveLength(6);
  });

  it('also drops a visible example whose test was dropped', async () => {
    // Test 0 has the same arguments as the first example.
    const h = harness({ validation: { ok: false, badTests: [0], error: null } });
    const created = await createProblem(h.deps, { pasted: 'a pasted problem statement' });
    expect(created.problem.examples.map((e) => e.input)).toEqual(['nums = [1, 2], target = 1']);
  });

  it('refuses when every example disagrees with the reference solution', async () => {
    const h = harness({ validation: { ok: false, badTests: [0, 1], error: null } });
    const err = await failure(createProblem(h.deps, { pasted: 'a pasted problem statement' }));
    expect(err.reason).toBe('reference');
    expect(h.saved).toHaveLength(0);
  });

  it('refuses a problem left with fewer than 5 tests', async () => {
    const h = harness({ validation: { ok: false, badTests: [2, 3, 4, 5], error: null } });
    const err = await failure(createProblem(h.deps, { pasted: 'a pasted problem statement' }));
    expect(err.reason).toBe('too_few_tests');
    expect(err.message).toContain('Only 4 of the 8 tests');
    expect(h.saved).toHaveLength(0);
  });

  it('refuses when the reference solution does not run, without quoting it', async () => {
    const h = harness({ validation: { ok: false, badTests: [], error: `NameError in: return ${HIDDEN_MARK}` } });
    const err = await failure(createProblem(h.deps, { pasted: 'a pasted problem statement' }));
    expect(err.reason).toBe('reference');
    expect(err.message).not.toContain(HIDDEN_MARK);
    expect(h.saved).toHaveLength(0);
  });

  it('explains a cloud failure in plain words', async () => {
    const h = harness({ writeError: new AiUnavailableError('generateProblem', 'every model in the chain timed out') });
    const err = await failure(createProblem(h.deps, { topic: 'graphs' }));
    expect(err.reason).toBe('cloud');
    expect(err.message).toContain('every model in the chain timed out');
    expect(err.message).toContain('try again');
    expect(h.validated).toHaveLength(0);
  });

  it('does not call the cloud at all when offline', async () => {
    const h = harness({ online: false });
    const err = await failure(createProblem(h.deps, { pasted: 'a pasted problem statement' }));
    expect(err.reason).toBe('offline');
    expect(h.inputs).toHaveLength(0);
  });

  it('refuses an answer that is not a complete problem', async () => {
    const h = harness({ written: { title: 'Half a problem', hidden: {} } });
    const err = await failure(createProblem(h.deps, { topic: 'graphs' }));
    expect(err.reason).toBe('malformed');
    expect(h.validated).toHaveLength(0);
  });

  it('says so when Python could not check the tests', async () => {
    const h = harness({ validateError: new Error('Pyodide failed to load') });
    const err = await failure(createProblem(h.deps, { topic: 'graphs' }));
    expect(err.reason).toBe('runner');
    expect(err.message).toContain('Pyodide failed to load');
    expect(h.saved).toHaveLength(0);
  });

  it('still returns a checked problem when saving fails, with the reason', async () => {
    const h = harness({ saveError: new Error('QuotaExceededError: the disk is full') });
    const created = await createProblem(h.deps, { topic: 'graphs' });
    expect(created.saveError).toBe('the disk is full');
    expect(created.problem.title).toBe('Two Sum');
  });

  it('stops with an AbortError when cancelled while the cloud is writing', async () => {
    const controller = new AbortController();
    const h = harness();
    const run = createProblem(h.deps, { topic: 'graphs' }, { signal: controller.signal });
    controller.abort();
    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
    expect(h.validated).toHaveLength(0);
    expect(h.saved).toHaveLength(0);
  });
});
