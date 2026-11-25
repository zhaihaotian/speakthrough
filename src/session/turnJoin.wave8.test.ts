// Lead decision (wave 8, policy request 1 / session request 2): a "Go on." between the parts of a
// joined turn does not keep the first part in the brain's recent lines.
import { describe, expect, it } from 'vitest';
import { withoutJoinedParts } from './turnJoin';

const first = 'so I would fill a table where';
const rest = 'each entry is the fewest coins for that amount';

describe('withoutJoinedParts', () => {
  it('steps over a "Go on." between the parts and keeps it', () => {
    const turns = [
      { who: 'interviewer' as const, text: 'Can you walk me through your approach?' },
      { who: 'you' as const, text: first },
      { who: 'interviewer' as const, text: 'Go on.' },
    ];
    expect(withoutJoinedParts(turns, `${first} ${rest}`, rest)).toEqual([turns[0], turns[2]]);
  });

  it('guard: stops at any other interviewer line', () => {
    const turns = [
      { who: 'you' as const, text: first },
      { who: 'interviewer' as const, text: 'What would the time complexity be?' },
    ];
    expect(withoutJoinedParts(turns, `${first} ${rest}`, rest)).toEqual(turns);
  });

  it('guard: a turn read as it was said keeps every line', () => {
    const turns = [{ who: 'you' as const, text: first }, { who: 'interviewer' as const, text: 'Go on.' }];
    expect(withoutJoinedParts(turns, rest, rest)).toEqual(turns);
  });
});
