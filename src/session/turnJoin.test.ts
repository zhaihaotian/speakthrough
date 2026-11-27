import { describe, expect, it } from 'vitest';
import { CONTINUE_MS, HOLD_MAX_MS, createTurnJoin, withoutJoinedParts } from './turnJoin';

const first = 'so I would fill a table where';
const rest = 'each entry is the fewest coins for that amount';

describe('withoutJoinedParts', () => {
  it('leaves out the candidate line the joined turn already holds', () => {
    const turns = [
      { who: 'interviewer' as const, text: 'Can you walk me through your approach?' },
      { who: 'you' as const, text: first },
    ];
    expect(withoutJoinedParts(turns, `${first} ${rest}`, rest)).toEqual([turns[0]]);
  });

  it('stops at an interviewer line', () => {
    const turns = [
      { who: 'you' as const, text: first },
      { who: 'interviewer' as const, text: 'What would the time complexity be?' },
    ];
    expect(withoutJoinedParts(turns, `${first} ${rest}`, rest)).toEqual(turns);
  });

  it('a turn read as it was said keeps every line', () => {
    const turns = [{ who: 'you' as const, text: first }];
    expect(withoutJoinedParts(turns, rest, rest)).toEqual(turns);
  });
});

describe('createTurnJoin', () => {
  const turn = (startMs: number, closedMs: number, typed = false) => ({
    lineId: `l${startMs}`, startMs, closedMs, lastVoiceMs: closedMs, typed, draft: '', closedBy: 'silence', longestPauseMs: 0,
  }) as unknown as Parameters<ReturnType<typeof createTurnJoin>['read']>[0];

  it('a turn whose call was stopped is read with the next one, once', () => {
    const join = createTurnJoin();
    const first = turn(0, 3000);
    join.owe(first, 'first part');
    const read = join.read(turn(4000, 7000), 'second part', false);
    expect(read).toMatchObject({ text: 'first part second part', joined: true });
    join.decided(turn(4000, 7000), read);
    expect(join.read(turn(20_000, 22_000), 'third', false)).toMatchObject({ text: 'third', joined: false });
  });

  it('an owed turn older than HOLD_MAX_MS is not joined', () => {
    const join = createTurnJoin();
    join.owe(turn(0, 1000), 'old part');
    expect(join.read(turn(HOLD_MAX_MS + 2000, HOLD_MAX_MS + 3000), 'new part', false)).toMatchObject({ text: 'new part', joined: false });
  });

  it('a cut-off turn is continued by one that starts within CONTINUE_MS; a finished one is not', () => {
    const join = createTurnJoin();
    const cut = turn(0, 2000);
    join.decided(cut, { text: 'so I would fill a table where', joined: false, pauseMs: 0 });
    expect(join.read(turn(2000 + CONTINUE_MS - 100, 9000), 'each entry is the fewest coins', false).joined).toBe(true);
    join.decided(turn(10_000, 12_000), { text: 'That is my plan.', joined: false, pauseMs: 0 });
    expect(join.read(turn(12_500, 14_000), 'next part', false).joined).toBe(false);
  });
});
