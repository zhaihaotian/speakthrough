// Everything that touches the candidate's code: Run, the silent hidden-test judge behind
// "I'm done", and the cloud review after every hidden test has passed, which labels the version.

import { RUNNER_LIMITS } from '@/contracts';
import type { JudgeResult, RunResult } from '@/contracts';
import type { SessionCore } from './core';
import type { TimedResult } from './timers';
import { followOn, messageOf } from './types';
import type { Origin, Ports } from './types';
import { approachLabel, makeVersion, reviewLabel, summarizeJudge } from './versions';

// Deadlock guards. The runner has its own limits (per case, and about 90 s to load Python, which
// it may have to do twice after a restart); these only fire when it never answers at all, so
// that a stuck worker cannot freeze the interview or leave a button disabled for good.
const RUNNER_SLACK_MS = 195_000;
const REVIEW_SLACK_MS = 5000;

export interface CodeWork {
  /** Effect 'judge': run the hidden tests, save a version, tell the policy. */
  judge(origin: Origin): Promise<void>;
  /** Effect 'review': starts the cloud review in the background; its answer labels the version. */
  review(): void;
  /** The Run button. */
  run(): Promise<void>;
}

/**
 * The judge runs outside the event queue and its 'judged' event is delivered through
 * ports.enqueue, which holds it while a candidate turn is in the pipeline.
 */
export function createCodeWork(core: SessionCore, ports: Pick<Ports, 'enqueue'>): CodeWork {
  const { deps, memory, problem, store, timers } = core;
  const reviewsInFlight = new Set<number>();

  /** Why the runner (not the candidate's code) failed, in plain words. */
  function runnerProblem(outcome: Exclude<TimedResult<unknown>, { ok: true }>): string {
    if (outcome.reason === 'timeout') return 'Python did not answer in time';
    let known: string | null = null;
    try {
      known = deps.runner.lastError;
    } catch {
      known = null;
    }
    return typeof known === 'string' && known.trim() !== '' ? known.trim() : messageOf(outcome.error);
  }

  async function judge(origin: Origin): Promise<void> {
    const code = store.get().code;
    store.patch({ judging: true });
    core.privacy('device', 'Hidden tests', 'your code');
    const capMs = problem.hidden.tests.length * RUNNER_LIMITS.caseTimeoutMs + 2 * RUNNER_LIMITS.largeTimeoutMs + RUNNER_SLACK_MS;
    const outcome = await timers.withTimeout(Promise.resolve().then(() => deps.runner.judge(code, problem)), capMs);
    if (!core.alive()) return;
    store.patch({ judging: false });
    if (!core.live()) return;

    const result: JudgeResult | null = outcome.ok ? outcome.value : null;
    const failure = outcome.ok ? null : runnerProblem(outcome);
    const version = memory.versions.length + 1;
    const label = result ? approachLabel(problem, core.policy.view().approach, result.tooSlow) : null;
    memory.versions.push(makeVersion({ version, atSec: core.nowSec(), code, result, failure, label }));
    memory.lastJudge = result;
    // Hidden-test results never reach the view unless the demo panels are on.
    store.update((view) => ({
      ...view,
      version,
      debug: { ...view.debug, lastJudge: view.debug.enabled ? result : null },
    }));
    if (!result) {
      // The runner broke, not the candidate's code. The transcript says so, and the policy is told
      // "no result" (null), so the interviewer blames nothing and a later "I'm done" tries again.
      core.addLine({
        who: 'system',
        text: `The hidden tests could not run in this browser (${failure ?? 'unknown error'}), so v${version} was saved untested. `
          + "You can say “I'm done” again to retry.",
      });
    }
    const summary = result ? summarizeJudge(result, code) : null;
    ports.enqueue(() => {
      // From now on the policy knows this judge: the model's facts compare against its code.
      memory.judgedCodeSeen = code;
      return { kind: 'judged', at: core.eventAt(), version, result: summary };
    }, followOn(origin));
  }

  function review(): void {
    const version = memory.versions[memory.versions.length - 1];
    const judged = memory.lastJudge;
    const n = version?.version ?? 0;
    // Only a version that passes every hidden test is reviewed, once.
    if (!version || !judged || !judged.allPassed || reviewsInFlight.has(n) || memory.reviews.has(n)) return;

    reviewsInFlight.add(n);
    const input = {
      statement: problem.statement,
      entry: problem.entry,
      code: version.code,
      approaches: problem.hidden.approaches.map(({ id, name, time, space, tier }) => ({ id, name, time, space, tier })),
    };
    // The call itself, one retry of it in the AI layer, and a margin.
    const capMs = deps.routing().cloudTimeoutMs * 2 + REVIEW_SLACK_MS;
    // The log and the transcript say what is known to have happened, so they are written when the
    // call settles: an answer from the cloud proves the code was sent; no answer means it may or
    // may not have arrived.
    core.call('reviewCode', input, { capMs })
      .then((res) => {
        if (!res.ok) {
          if (res.reason === 'disposed') return;
          memory.reviews.set(n, null);
          memory.unansweredReviews.push(n);
          core.privacy('cloud', 'Complexity check (no answer)', 'your code + the problem');
          console.warn('[session] the cloud review failed', res.reason === 'timeout' ? 'no answer in time' : res.error);
          return;
        }
        const answer = res.value;
        if (answer.source === 'cloud') {
          memory.reviewedVersions.push(n);
          core.privacy('cloud', 'Complexity check', 'your code + the problem');
          if (core.live()) {
            core.addLine({ who: 'system', text: 'Your code and the problem were sent to the cloud for a complexity check' });
          }
        }
        // Model output: a review without its two complexities is no review.
        if (typeof answer.value?.time !== 'string' || typeof answer.value?.space !== 'string') {
          memory.reviews.set(n, null);
          return;
        }
        memory.reviews.set(n, answer);
        const label = reviewLabel(problem, answer.value);
        if (label) version.label = label;
      })
      .catch((err: unknown) => { console.error('[session] could not read the cloud review', err); })
      .finally(() => { reviewsInFlight.delete(n); });
  }

  async function run(): Promise<void> {
    const view = store.get();
    if (!core.live() || !view.style.allowRun || view.running) return;
    store.patch({ running: true });
    core.privacy('device', 'Run', 'your code');
    const cases = problem.examples.length + view.customInputs.length + 1;
    const outcome = await timers.withTimeout(
      Promise.resolve().then(() => deps.runner.run(view.code, problem, view.customInputs)),
      cases * RUNNER_LIMITS.caseTimeoutMs + RUNNER_SLACK_MS,
    );
    if (!core.alive()) return;
    // The runner broke, not the candidate's code: show it, but it is not a "run" for the policy.
    const result: RunResult = outcome.ok
      ? outcome.value
      : { cases: [], totalMs: 0, fatal: `Python could not run here: ${runnerProblem(outcome)}`, timedOut: false };
    store.patch({ running: false, runResult: result });
  }

  return { judge, review, run };
}
