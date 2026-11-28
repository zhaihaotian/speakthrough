// P0-2: Retry of a failed report also asks again for the per-turn coaching when the last coaching
// call got no answer; a coaching call that answered, or is still running, is reused.

import { describe, expect, it } from 'vitest';
import { AiUnavailableError } from '@/contracts';
import type { ReportAi, TaskIO } from '@/contracts';
import { COACHING_WAIT_MS } from './coaching';
import { CLOUD_REPORT, answered, defer } from './testkit/fakes';
import { setup } from './testkit/harness';
import type { Harness } from './testkit/harness';

type CoachIn = TaskIO['coachTurns']['in'];
type CoachOut = TaskIO['coachTurns']['out'];

/** One coaching item for the first turn sent. */
const coachFirst = (input: CoachIn, better: string) =>
  answered<CoachOut>({ items: [{ id: input.turns[0]?.id ?? '', meant: 'm', better, why: null }] }, { source: 'cloud' });

/** A session with one turn worth coaching, ended; finalReport fails until `reportUp` is set. */
async function ended(coach: (input: CoachIn, call: number) => ReturnType<typeof coachFirst> | Promise<ReturnType<typeof coachFirst>>) {
  const h = setup();
  const state = { reportUp: false, coachCalls: 0 };
  h.ai.on('finalReport', (): ReportAi => {
    if (!state.reportUp) throw new AiUnavailableError('finalReport', 'the cloud is busy');
    return CLOUD_REPORT;
  });
  h.ai.on('coachTurns', (input) => {
    state.coachCalls += 1;
    return coach(input, state.coachCalls);
  });
  h.policy.on('start', { move: 'opening', say: 'Here is the problem.' });
  h.policy.on('endPressed', { effects: ['finish'] });
  await h.start();
  await h.clock.advance(10_000);
  await h.say('I would keep a window over the string.', 1000);
  h.actions.end();
  await h.settle();
  return { h, state };
}

const coached = (h: Harness) => h.view().report.report?.turnCoaching?.map((t) => t.better);

describe('report flow: Retry and the per-turn coaching', () => {
  it('a coaching call that failed with the report is asked again on Retry, and the report carries it', async () => {
    const { h, state } = await ended((input, call) => {
      if (call === 1) throw new AiUnavailableError('coachTurns', 'the cloud is busy');
      return coachFirst(input, 'second try');
    });
    expect(h.view().report.state).toBe('error');
    expect(state.coachCalls).toBe(1);

    state.reportUp = true;
    h.actions.retryReport();
    await h.settle();
    expect(state.coachCalls).toBe(2);
    expect(h.ai.callsOf('coachTurns')[1]?.input).toEqual(h.ai.callsOf('coachTurns')[0]?.input);
    expect(h.view().report.state).toBe('ready');
    expect(h.view().report.report).toMatchObject({ coachingSource: 'cloud' });
    expect(coached(h)).toEqual(['second try']);
    expect(h.persisted.at(-1)?.report?.turnCoaching?.map((t) => t.better)).toEqual(['second try']);
  });

  it('the retried report waits for the new coaching call as the first report did', async () => {
    const second = defer<void>();
    const { h, state } = await ended(async (input, call) => {
      if (call === 1) throw new AiUnavailableError('coachTurns', 'the cloud is busy');
      await second.promise;
      return coachFirst(input, 'waited for');
    });
    state.reportUp = true;
    h.actions.retryReport();
    await h.settle();
    await h.clock.advance(COACHING_WAIT_MS - 1000);
    expect(h.view().report.state).toBe('generating');
    second.resolve();
    await h.settle();
    expect(h.view().report.state).toBe('ready');
    expect(coached(h)).toEqual(['waited for']);
  });

  it('a late answer of the coaching call that timed out does not overwrite the new one', async () => {
    const first = defer<void>();
    const { h, state } = await ended(async (input, call) => {
      if (call === 1) {
        await first.promise;
        return coachFirst(input, 'too late');
      }
      return coachFirst(input, 'new run');
    });
    await h.clock.advance(COACHING_WAIT_MS + 1000);
    expect(h.view().report.state).toBe('error');

    state.reportUp = true;
    h.actions.retryReport();
    await h.settle();
    expect(coached(h)).toEqual(['new run']);
    first.resolve();
    await h.settle();
    expect(coached(h)).toEqual(['new run']);
    expect(h.persisted.at(-1)?.report?.turnCoaching?.map((t) => t.better)).toEqual(['new run']);
  });

  it('a coaching call that answered is reused on Retry, not asked again', async () => {
    const { h, state } = await ended((input) => coachFirst(input, 'first answer'));
    expect(h.view().report.state).toBe('error');
    state.reportUp = true;
    h.actions.retryReport();
    await h.settle();
    expect(state.coachCalls).toBe(1);
    expect(coached(h)).toEqual(['first answer']);
  });

  it('a coaching call still running at Retry is reused, not asked again', async () => {
    const slow = defer<void>();
    const { h, state } = await ended(async (input) => {
      await slow.promise;
      return coachFirst(input, 'still running');
    });
    expect(h.view().report.state).toBe('error');
    state.reportUp = true;
    h.actions.retryReport();
    await h.settle();
    expect(h.view().report.state).toBe('generating');
    slow.resolve();
    await h.settle();
    expect(state.coachCalls).toBe(1);
    expect(coached(h)).toEqual(['still running']);
  });
});
