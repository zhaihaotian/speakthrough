// Everything that touches the candidate's code: Run, the silent hidden-test judge behind
// "I'm done", and the one cloud review that is allowed after every hidden test has passed.

import { RUNNER_LIMITS } from '@/contracts';
import type { CodeReview, JudgeResult, RunResult } from '@/contracts';
import { QUIET_MS } from './core';
import type { SessionCore } from './core';
import type { TimedResult } from './timers';
import { UNPROMPTED, followOn, messageOf } from './types';
import type { Origin, Ports } from './types';
import { approachLabel, makeVersion, reviewLabel, runOk, summarizeJudge } from './versions';

// Deadlock guards. The runner has its own limits (per case, and about 90 s to load Python, which
// it may have to do twice after a restart); these only fire when it never answers at all, so
// that a stuck worker cannot freeze the interview or leave a button disabled for good.
const RUNNER_SLACK_MS = 195_000;
const REVIEW_SLACK_MS = 5000;

export interface CodeWork {
  /** Effect 'judge': run the hidden tests, save a version, tell the policy. */
  judge(origin: Origin): Promise<void>;
  /** Effect 'review': starts the cloud review in the background; the policy hears back by itself. */
  review(): void;
  /** The Run button. */
  run(): Promise<void>;
}

/**
 * `background` (v0.3): the judge runs outside the event queue and its 'judged' event is delivered
 * through ports.enqueue, which holds it while a candidate turn is in the pipeline.
 */
export function createCodeWork(core: SessionCore, ports: Ports, opts: { background?: boolean } = {}): CodeWork {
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
    if (opts.background) {
      ports.enqueue(() => {
        // From now on the policy knows this judge: the code facts may compare against its code.
        memory.judgedCodeSeen = code;
        return { kind: 'judged', at: core.eventAt(), version, result: summary };
      }, followOn(origin));
      return;
    }
    await ports.dispatch({ kind: 'judged', at: core.eventAt(), version, result: summary }, followOn(origin));
  }

  function review(): void {
    const version = memory.versions[memory.versions.length - 1];
    const judged = memory.lastJudge;
    const n = version?.version ?? 0;
    // The answer arrives whenever the cloud is done, so the line it leads to must not talk over
    // the candidate, and it is queued behind whatever the interviewer is saying right now.
    const origin: Origin = { lineId: null, text: null, quietMs: QUIET_MS };
    const tell = (result: CodeReview | null) => {
      ports.enqueue(() => ({ kind: 'reviewed', at: core.eventAt(), version: n, review: result }), origin);
    };

    // Privacy rule, enforced here as well as in the policy: code leaves this device only after
    // every hidden test has passed.
    if (!version || !judged || !judged.allPassed) {
      tell(null);
      return;
    }
    if (reviewsInFlight.has(n)) return;
    const known = memory.reviews.get(n);
    if (known) {
      tell(known.value);
      return;
    }
    if (!deps.online()) {
      tell(null);
      return;
    }

    reviewsInFlight.add(n);
    const input = {
      statement: problem.statement,
      entry: problem.entry,
      code: version.code,
      approaches: problem.hidden.approaches.map(({ id, name, time, space, tier }) => ({ id, name, time, space, tier })),
    };
    const routing = deps.routing();
    // One pass over the chain plus the AI layer's one quick retry, and a margin.
    const capMs = routing.cloudTimeoutMs * (Math.max(1, routing.cloudModelChain.length) + 1) + REVIEW_SLACK_MS;
    // The interviewer is waiting for this before it moves on: the pill shows it, unless the
    // candidate has been asked something and the floor is theirs.
    const done = core.waiting();
    // The privacy log and the transcript say what is known to have happened, so they are written
    // when the call settles: an answer from the cloud proves the code left this device; no answer
    // means it may or may not have.
    core.call('reviewCode', input, { capMs })
      .then((res): CodeReview | null => {
        if (!res.ok) {
          if (res.reason === 'disposed') return null;
          memory.reviews.set(n, null);
          memory.unansweredReviews.push(n);
          core.privacy('cloud', 'Complexity check (no answer)', 'your code + the problem');
          console.warn('[session] the cloud review failed', res.reason === 'timeout' ? 'no answer in time' : res.error);
          return null;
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
          return null;
        }
        memory.reviews.set(n, answer);
        const label = reviewLabel(problem, answer.value);
        if (label) version.label = label;
        return answer.value;
      })
      .then((result) => {
        reviewsInFlight.delete(n);
        done();
        if (core.live()) tell(result);
      })
      .catch((err: unknown) => {
        reviewsInFlight.delete(n);
        done();
        console.error('[session] could not report the cloud review', err);
        // The policy is waiting for an answer either way.
        if (core.live()) tell(null);
      });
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
    if (!outcome.ok || !core.live()) return;
    const ok = runOk(result);
    ports.enqueue(() => ({ kind: 'run', at: core.eventAt(), ok }), UNPROMPTED);
  }

  return { judge, review, run };
}
