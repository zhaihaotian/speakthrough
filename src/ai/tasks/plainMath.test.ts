// Lead (retest 2 replay): a cloud reply wrote its big-O as TeX math. Captions and voice get plain text.
// And a reply that judges their code and then writes the fix keeps the judgement, not the fix.
import { describe, expect, it } from 'vitest';
import { K_CODE_COUNTS_CLOSE, WAVE12_MOMENTS } from '@/ai/evidence/brainMoments12';
import { parseBrain, plainMath } from './interviewerTurn';

describe('a reply that writes the fix after its judgement', () => {
  const m = WAVE12_MOMENTS.find((x) => x.id === 'follow-up-code-wrong');
  if (!m) throw new Error('moment missing');
  const reply = (say: string): string => JSON.stringify({ heard: m.input.turn.heard, kind: 'codeQuestion', also: [], answersPending: true, approachId: 'none', approachQuality: 'unclear', time: '', space: '', edgeIds: [], answerValue: '', lineRefs: [], act: 'reply', say, intent: 'probe' });

  it('keeps the judgement before the code sentence and drops the fix', () => {
    expect(m.input.code).toBe(K_CODE_COUNTS_CLOSE);
    const v = parseBrain(reply('Line 6 only checks the distance when moving left, so line 5 still counts pairs closer than k. Change line 4 to `while right - left >= k:` instead.'), m.input, 'cloud');
    expect(v.say).toBe('Line 6 only checks the distance when moving left, so line 5 still counts pairs closer than k.');
    expect(v.guardNote).toMatch(/writes code/);
  });

  it('refuses the whole reply when the fix comes first, or nothing of its own is left', () => {
    expect(parseBrain(reply('Write `while right - left >= k:` on line 4. Then run it.'), m.input, 'cloud').say).toBeNull();
    expect(parseBrain(reply('Close. Use `while right - left >= k:` on line 4.'), m.input, 'cloud').say).toBeNull();
  });
});

describe('plainMath: TeX delimiters leave the interviewer line', () => {
  it('drops $…$ and keeps the notation', () => {
    expect(plainMath("That's right, $O(n^2)$ time. Can we do better than that?")).toBe("That's right, O(n^2) time. Can we do better than that?");
    expect(plainMath('That works, but can we do it faster than $O(n^2)$?')).toBe('That works, but can we do it faster than O(n^2)?');
  });

  it('drops $$…$$, \\(…\\) and braces around a power', () => {
    expect(plainMath('It is $$O(n \\log n)$$ overall.')).toBe('It is O(n log n) overall.');
    expect(plainMath('So \\(O(n^{2})\\) time.')).toBe('So O(n^2) time.');
  });

  it('leaves ordinary text and code alone', () => {
    expect(plainMath('Line 3 is `ans = max(ans, h)`; what does it cost?')).toBe('Line 3 is `ans = max(ans, h)`; what does it cost?');
    expect(plainMath('It costs $5 or $10 a month')).toBe('It costs $5 or $10 a month');
  });
});

describe('the second replay: their own technique in other words, and test inputs, are not refused', () => {
  const base = WAVE12_MOMENTS.find((x) => x.id === 'follow-up-code-wrong');
  if (!base) throw new Error('moment missing');
  const BRUTE = 'def max_area(heights: list[int]) -> int:\n    best = 0\n    for i in range(len(heights)):\n        for j in range(i + 1, len(heights)):\n            best = max(best, min(heights[i], heights[j]) * (j - i))\n    return best\n';
  const at = (heard: string, code: string) => ({
    ...base.input, code, recent: [],
    turn: { heard, draft: heard, typed: false, lang: 'en' as const },
    brief: { ...base.input.brief, phase: 'coding' as const, pending: null, facts: [] },
  });
  const say = (input: ReturnType<typeof at>, words: string) => parseBrain(JSON.stringify({ heard: input.turn.heard, kind: 'question', also: [], answersPending: false, approachId: 'none', approachQuality: 'unclear', time: '', space: '', edgeIds: [], answerValue: '', lineRefs: [], act: 'reply', say: words, intent: 'answer' }), input, 'cloud');

  it('"double pointer" is their two pointers', () => {
    const input = at('I think it is a double pointer, we move the shorter side each time. Is it correct?', BRUTE);
    expect(say(input, 'Yes, two pointers that move the shorter side work. What is the complexity?')).toMatchObject({ guardNote: null });
  });

  it('a for loop inside a for loop is their nested loop', () => {
    const input = at('Is it correct?', BRUTE);
    expect(say(input, 'Yes, the nested loop checks every pair. Can it be faster?').guardNote).toBeNull();
  });

  it('a technique they have not named is still refused', () => {
    const input = at('Is it correct?', BRUTE);
    expect(say(input, 'Yes. Could a monotonic stack make it faster?').guardNote).toMatch(/technique/);
  });

  it('a test input is not code; a statement still is', () => {
    const input = at('Can you give me a test case?', BRUTE);
    expect(say(input, 'Try `heights = [1, 1]`. What should it return?').say).toBe('Try `heights = [1, 1]`. What should it return?');
    expect(say(input, 'Try heights = [2, 3, 4]. What do you get?').guardNote ?? '').not.toMatch(/code/);
    expect(say(input, 'What about `[4, 3, 2, 1]`?').guardNote).toBeNull();
    expect(say(input, 'Add `best = max(best, area)` there.').guardNote).toMatch(/code/);
  });

  it('the numbers of an input it offers are not invented facts; a result it states still is checked', () => {
    const input = at('Can you give me a test case?', BRUTE);
    expect(say(input, 'Try heights = [2, 3, 4]. What do you get?')).toMatchObject({ guardNote: null, say: 'Try heights = [2, 3, 4]. What do you get?' });
    expect(say(input, 'What about [5, 1, 5]?').guardNote).toBeNull();
    expect(say(input, 'On [5, 1, 5] it returns 10.').guardNote).toMatch(/number/);
  });
});

describe('the fifth replay: the brute force by its notes name, and the interviewer\'s own earlier words', () => {
  const base = WAVE12_MOMENTS.find((x) => x.id === 'follow-up-code-wrong');
  if (!base) throw new Error('moment missing');
  const brute = base.input.notes.approaches.find((a) => a.tier === 'brute');
  const input = (recent: { who: 'you' | 'interviewer'; text: string }[]) => ({
    ...base.input, code: 'def max_area(heights: list[int]) -> int:\n    pass\n', recent,
    turn: { heard: "Okay, let's move forward. What is the next step?", draft: "Okay, let's move forward. What is the next step?", typed: false, lang: 'en' as const },
    brief: { ...base.input.brief, phase: 'coding' as const, pending: null, facts: [] },
  });
  const say = (inp: ReturnType<typeof input>, words: string) => parseBrain(JSON.stringify({ heard: inp.turn.heard, kind: 'question', also: [], answersPending: false, approachId: 'none', approachQuality: 'unclear', time: '', space: '', edgeIds: [], answerValue: '', lineRefs: [], act: 'reply', say: words, intent: 'goAhead' }), inp, 'cloud');

  it('they went through the list twice: the brute force approach may be named', () => {
    expect(brute).toBeDefined();
    const inp = input([{ who: 'you', text: 'We can go through the list of lines twice, so it is n squared.' }]);
    expect(say(inp, `Sure, the ${brute?.name.toLowerCase()} works. Go ahead.`).guardNote).toBeNull();
  });

  it('a technique the interviewer already named may be named again; one nobody named may not', () => {
    const inp = input([{ who: 'interviewer', text: 'Can we do better than checking every pair with two pointers?' }]);
    expect(say(inp, 'Think about the two pointers again. Where would they start?').guardNote).toBeNull();
    expect(say(inp, 'Could a monotonic stack help here?').guardNote).toMatch(/technique/);
  });
});
