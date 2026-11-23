// Everything that touches the candidate's code: Run, the silent hidden-test judge behind
// "I'm done", and the one cloud review that is allowed after every hidden test has passed.

import type { CodeReview, JudgeResult, RunResult } from '@/contracts';
import { QUIET_MS } from './core';
import type { SessionCore } from './core';
import { UNPROMPTED, followOn, messageOf } from './types';
import type { Origin, Ports } from './types';
import { approachLabel, makeVersion, reviewLabel, runOk, summarizeJudge } from './versions';

export interface CodeWork {
  /** Effect 'judge': run the hidden tests, save a version, tell the policy. */
  judge(origin: Origin): Promise<void>;
  /** Effect 'review': starts the cloud review in the background; the policy hears back by itself. */
  review(): void;
  /** The Run button. */
  run(): Promise<void>;
}

export function createCodeWork(core: SessionCore, ports: Ports): CodeWork {
  const { deps, memory, problem, store } = core;
  const reviewsInFlight = new Set<number>();

  async function judge(origin: Origin): Promise<void> {
    const code = store.get().code;
    store.patch({ judging: true });
    core.privacy('device', 'Hidden tests', 'your code');
    let result: JudgeResult | null = null;
    let failure: string | null = null;
    try {
      result = await deps.runner.judge(code, problem);
    } catch (err) {
      failure = messageOf(err);
    }
    if (!core.alive()) return;
    store.patch({ judging: false });
    if (!core.live()) return;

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
      // The runner broke, not the candidate's code. Telling the policy "it does not run" would
      // make the interviewer say something untrue, so it hears nothing and treats the run as lost.
      core.addLine({
        who: 'system',
        text: 'The hidden tests could not run in this browser, so this version was saved untested.',
      });
      return;
    }
    await ports.dispatch({ kind: 'judged', at: core.eventAt(), result: summarizeJudge(result) }, followOn(origin));
  }

  function review(): void {
    const version = memory.versions[memory.versions.length - 1];
    const judged = memory.lastJudge;
    // The answer arrives whenever the cloud is done, so the line it leads to must not talk over
    // the candidate, and it is queued behind whatever the interviewer is saying right now.
    const origin: Origin = { lineId: null, text: null, quietMs: QUIET_MS };
    const tell = (result: CodeReview | null) => {
      ports.enqueue(() => ({ kind: 'reviewed', at: core.eventAt(), review: result }), origin);
    };

    // Privacy rule, enforced here as well as in the policy: code leaves this device only after
    // every hidden test has passed.
    if (!version || !judged || !judged.allPassed) {
      tell(null);
      return;
    }
    const n = version.version;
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
    // The privacy log and the transcript say what is known to have happened, so they are written
    // when the call settles: an answer from the cloud proves the code left this device; no answer
    // means it may or may not have.
    Promise.resolve()
      .then(() => deps.ai.run('reviewCode', input, { signal: core.signal }))
      .then(
        (res) => {
          if (res.source === 'cloud') {
            memory.reviewedVersions.push(n);
            core.privacy('cloud', 'Complexity check', 'your code + the problem');
            if (core.live()) {
              core.addLine({ who: 'system', text: 'Your code and the problem were sent to the cloud for a complexity check' });
            }
          }
          // Model output: a review without its two complexities is no review.
          if (typeof res.value?.time !== 'string' || typeof res.value?.space !== 'string') {
            memory.reviews.set(n, null);
            return null;
          }
          memory.reviews.set(n, res);
          const label = reviewLabel(problem, res.value);
          if (label) version.label = label;
          return res.value;
        },
        (err: unknown) => {
          memory.reviews.set(n, null);
          memory.unansweredReviews.push(n);
          core.privacy('cloud', 'Complexity check (no answer)', 'your code + the problem');
          if (core.alive()) console.warn('[session] the cloud review failed', err);
          return null;
        },
      )
      .then((result) => {
        reviewsInFlight.delete(n);
        if (core.live()) tell(result);
      })
      .catch((err: unknown) => {
        console.error('[session] could not report the cloud review', err);
      });
  }

  async function run(): Promise<void> {
    const view = store.get();
    if (!core.live() || !view.style.allowRun || view.running) return;
    store.patch({ running: true });
    core.privacy('device', 'Run', 'your code');
    let result: RunResult;
    let ran = true;
    try {
      result = await deps.runner.run(view.code, problem, view.customInputs);
    } catch (err) {
      // The runner broke, not the candidate's code: show it, but it is not a "run" for the policy.
      ran = false;
      result = { cases: [], totalMs: 0, fatal: `Python could not run here: ${messageOf(err)}`, timedOut: false };
    }
    if (!core.alive()) return;
    store.patch({ running: false, runResult: result });
    if (!ran || !core.live()) return;
    const ok = runOk(result);
    ports.enqueue(() => ({ kind: 'run', at: core.eventAt(), ok }), UNPROMPTED);
  }

  return { judge, review, run };
}
