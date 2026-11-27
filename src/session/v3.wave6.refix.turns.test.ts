// Wave 6 refix, the session side (conversation-review.md): the shared cut-off rule reads a reduced
// relative clause as finished and a trailing "since" as cut off (Major 3, m7).

import { describe, expect, it } from 'vitest';
import { cutOff } from '@/shared/cutOff';
import { endingOf } from './turnText';
import { spokenText } from './spokenCode';

const REDUCED = [
  "I'm not sure yet, greedy is the first idea I came up with",
  "I think DP is the approach I'd go with",
  'this is the plan I came up with',
  "a hash map is the structure I'm thinking of",
  'DP is the approach we should go for',
  "it's the best I can think of",
];
/** A verb with no object, or a phrase put in front: still waiting for the rest. */
const STILL_CUT = [
  'I would go with', 'so we start by', 'I think I would go with', 'and then we iterate over', 'for this problem I would go with',
  "yeah I was thinking about", 'the time is O of n because we loop over',
  // b2-R-cut: the preposition belongs to the object, and the rest of the sentence follows.
  'so the idea is that we keep a table where and for every amount we take the minimum of', 'for each coin we look at the value of',
];
const SUBORDINATE = ['we need to use a hash map since', 'we keep going until', 'it fails unless', 'it is fast although'];

describe('Major 3 and m7: the shared cut-off rule', () => {
  it('Major 3: a preposition after a reduced relative clause is finished for both the assembler and the policy', () => {
    for (const text of REDUCED) {
      expect(cutOff(text), text).toBe(false);
      expect(endingOf(text), text).not.toBe('dangling');
    }
  });
  it('guard: a verb with no object, or a fronted phrase, still stops mid-sentence', () => {
    for (const text of STILL_CUT) expect(cutOff(text), text).toBe(true);
  });
  it('m7: a subordinator at the end is cut off', () => {
    for (const text of SUBORDINATE) {
      expect(cutOff(text), text).toBe(true);
      expect(endingOf(text), text).toBe('dangling');
    }
  });
});

describe('m2: spoken code keeps a grouping that changes the meaning', () => {
  it.each([
    ['Line 4 is `if not (i < n and ok):`.', 'Line 4 says if not, i is less than n and ok.'],
    ['Is `x and (y or z)` true?', 'Is x and, y or z true?'],
    // Guard: after a statement head the brackets hold the whole condition, so no pause.
    ['Line 3 is `while (lo < hi):`.', 'Line 3 says while lo is less than hi.'],
  ])('%s', (line, spoken) => {
    expect(spokenText(line)).toBe(spoken);
  });
});
