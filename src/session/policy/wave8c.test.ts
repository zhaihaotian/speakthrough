// Wave 8c, item 3: in hybrid the cloud may answer a possible question that the rule did not
// recognise. On the device (wave-8b build), "are negative coin values allowed" was read as
// thinking by the rule; the brief said mustReply false and maySpeak false, so the cloud, which
// labelled it a question, kept quiet. The turn now has maySpeak true and the brief says the
// candidate may be asking something. Decision 1 holds: a silent verdict or refused words leave
// the turn to layer 1 alone. Each test failed on 33d9403 unless it is marked as a guard.

import { describe, expect, it } from 'vitest';
import type { TurnBrief } from '@/contracts';
import { CODE_V1 } from '../fixtures/evidenceCoinChange';
import { DP, replying, silent } from './wave7-kit';
import { converse } from './wave8-kit';
import type { Cell } from './wave8-kit';
import { MAY_BE_ASKING, mightAsk } from './possibleQuestion';
import { tagFor } from './utterance';

const DEVICE_TURN = 'are negative coin values allowed';
// The review's set-A statements that open with an auxiliary or a wh-word (said with no "?").
const NARRATION = [
  'is going to be O of n', 'what I do here is loop', 'can be done in one pass', 'do a binary search on the answer', 'so what I need is a map',
  'is O of n times amount for time', 'will be O of amount for space', 'what we want is the minimum', 'how I do it is with a table',
  'does the job for the base case', 'should work now', 'should be O of n squared', 'do the same for the other coins',
  'is just a loop over the amounts', 'where I start is amount zero', 'what this does is fill the table', 'when the amount is zero we return zero',
  'is like a knapsack problem', 'are like the subproblems', 'have to check the boundary', 'has to be at least one coin',
  'would use bfs here instead', 'could also do it with recursion', 'will return minus one at the end', 'is dp of amount at the end',
  'do it bottom up', 'can just return dp of amount', 'when I see a coin larger than amount I skip it',
  'what happens is the loop goes through all amounts',
];
const FACT = 'Every coin value is a positive integer.';

/** A cloud that answers only when the brief lets it speak, as the device trace shows it does. */
const cloud = (kind: 'question' | 'thinking'): Cell => (brief: TurnBrief) =>
  (brief.maySpeak ? replying(FACT, { kind, intent: 'answer' }) : silent(kind));

/** The device turn, typed without a question mark as the recogniser writes it, with the rule's category. */
function deviceTurn(cell: Cell | null, text = DEVICE_TURN) {
  const c = converse(cell);
  return { d: c.say({ text, cat: 'thinking' }).d, c };
}

describe('wave 8c item 3: a possible question the rule missed may be answered by the cloud', () => {
  it('the device turn with a rule category of thinking: maySpeak true, the brief says why in one line', () => {
    let seen: TurnBrief | null = null;
    const spy = converse((brief) => { seen = brief; return null; });
    spy.say({ text: DEVICE_TURN, cat: 'thinking' });
    const brief = seen as TurnBrief | null;
    expect(brief).not.toBeNull();
    expect(brief!).toMatchObject({ maySpeak: true, mustReply: false, addressed: false, callBrain: true });
    expect(brief!.nextGoal?.startsWith(MAY_BE_ASKING)).toBe(true);
    expect(MAY_BE_ASKING.split(/\s+/).length).toBeLessThanOrEqual(12);
  });

  it('a cloud reply that states a fact is said, and the turn is tagged as the cloud read it', () => {
    const { d } = deviceTurn(cloud('question'));
    expect(d.say).toBe(FACT);
    expect(d.words).toBe('brain');
    expect(d.tag).toBe(tagFor({ text: DEVICE_TURN, category: 'question', also: [], approach: null, time: null, space: null, edgeIds: [] }, 'question'));
    expect(d.tag).not.toBe('thinking aloud');
  });

  it('a cloud reply that keeps the rule\'s label (thinking) is said too', () => {
    const { d } = deviceTurn(cloud('thinking'));
    expect(d.say).toBe(FACT);
    expect(d.words).toBe('brain');
  });

  it('decision 1 (guard): a silent verdict says nothing and decides as no brain at all', () => {
    const none = converse(null);
    none.say({ text: DEVICE_TURN, cat: 'thinking' });
    const quiet = converse(() => silent('question'));
    const { d } = quiet.say({ text: DEVICE_TURN, cat: 'thinking' });
    expect(d.say).toBeNull();
    expect(JSON.stringify(quiet.rows)).toBe(JSON.stringify(none.rows));
  });

  it('no brain decides as before, and the device brain is not invited', () => {
    const none = converse(null);
    const { d } = none.say({ text: DEVICE_TURN, cat: 'thinking' });
    expect(d.say).toBeNull();
    // The on-device brain (hybrid after a switch, routing.deviceBrain) gets the same words refused: the turn stays layer 1's.
    const device = converse((brief) => {
      const turn = replying(FACT, { kind: 'thinking', intent: 'answer' });
      return brief.maySpeak ? { ...turn, engine: 'device' } : null;
    });
    device.say({ text: DEVICE_TURN, cat: 'thinking' });
    expect(JSON.stringify(device.rows)).toBe(JSON.stringify(none.rows));
  });

  it('a hold and a recall do not become maySpeak', () => {
    for (const text of ['hmm let me think', 'what was I going to say', 'okay so now I need a loop here']) {
      let seen: TurnBrief | null = null;
      converse((brief) => { seen = brief; return null; }).say({ text, cat: 'thinking' });
      const brief = seen as TurnBrief | null;
      expect(brief?.maySpeak, text).toBe(false);
      expect(brief?.nextGoal ?? '', text).not.toContain(MAY_BE_ASKING);
    }
  });

  it('narration while coding does not become maySpeak', () => {
    let seen: TurnBrief | null = null;
    const c = converse((brief) => { seen = brief; return null; });
    // f3-coding (wave-7 check): an unasked approach and complexity, then code and thinking aloud.
    c.say({ text: "I would use dynamic programming with a table, that's what I'm going with", cat: 'approach', info: DP });
    c.say({ text: 'the time is O of amount times coins and the space is O of amount', cat: 'complexity', info: { time: 'O(n*k)', space: 'O(n)' } });
    c.setCode(CODE_V1, c.now() + 5);
    seen = null;
    c.say({ text: 'okay so now I need a loop here', cat: 'thinking' }, 3);
    const brief = seen as TurnBrief | null;
    expect(brief?.phase).toBe('coding');
    expect(brief?.maySpeak).toBe(false);
  });

  // Review M1: narration and dropped-subject statements (set A) were invited, and a cloud that says
  // "Yes, that works." to every brief was heard on 30 of them. None is heard now, discussing or coding.
  it.each([false, true])('statements that open with an auxiliary or a wh-word do not let the cloud talk over the candidate (coding %s)', (coding) => {
    const WORDS = 'Yes, that works.';
    for (const text of NARRATION) {
      let seen: TurnBrief | null = null;
      let armed = false;
      const c = converse((brief) => {
        if (!armed) return null;
        seen = brief;
        return replying(WORDS, { kind: 'thinking', intent: 'ack' });
      });
      if (coding) {
        c.say({ text: "I would use dynamic programming with a table, that's what I'm going with", cat: 'approach', info: DP });
        c.say({ text: 'the time is O of amount times coins and the space is O of amount', cat: 'complexity', info: { time: 'O(n*k)', space: 'O(n)' } });
        c.setCode(CODE_V1, c.now() + 5);
      }
      armed = true;
      const { d } = c.say({ text, cat: 'thinking' }, 3);
      expect(d.say, text).not.toBe(WORDS);
      expect((seen as TurnBrief | null)?.nextGoal ?? '', text).not.toContain(MAY_BE_ASKING);
    }
  });

  it('which turns might be a question', () => {
    const yes = [
      DEVICE_TURN, 'is zero coins a valid answer', 'okay so is coin order important', 'what about zero', 'how many coins can there be',
      'so I was wondering how much memory I have', 'um do I return minus one', 'what is the largest amount', 'should I handle negatives',
    ];
    const no = [
      'hmm let me think', 'what was I going to say', 'where was I', 'okay so now I need a loop here', 'um', 'give me a second',
      'does not matter which order we fill it', 'is a bottom up table so it is fine', 'I think I can I can use a table',
      ...NARRATION, 'is index out of range here I think not', 'is greedy which is not correct', 'is empty at the start', 'was sorted before',
      'does nothing if coin is bigger', 'is table size amount plus one', 'is dp table filled correctly I think', 'can index go negative here no',
      'is dp value infinity then skip', 'is my loop correct yes it is', 'is it fine yeah it is fine', 'do coin values first',
    ];
    // Questions the rule still misses (review M2): the cloud may answer them.
    yes.push('is amount bigger than zero', 'uh is coin value always less than amount', 'is coin value one always there',
      'is minus one the right output when impossible', 'what if coins is empty', "what's the max amount", 'how big can the amount be',
      'which coin should I pick first', 'does it matter which coins I pick', 'are negative coin values allowed here or not');
    for (const text of yes) expect(mightAsk(text), text).toBe(true);
    for (const text of no) expect(mightAsk(text), text).toBe(false);
  });
});
