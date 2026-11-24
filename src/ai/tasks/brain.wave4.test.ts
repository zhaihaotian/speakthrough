// Wave 4 (docs/briefs/iter2/wave4.md, package ai): the lean device leg the lead tuned on the device
// (parse, schema, per-turn prompt) and two guards seen on real models (a `say` that swallowed JSON,
// a question tacked onto a plain answer).

import { describe, expect, it } from 'vitest';
import { BRAIN_INTENTS } from '@/contracts';
import type { BrainVerdict, TaskIO } from '@/contracts';
import { moment } from '../evidence/brainMoments';
import { json } from '../testing';
import { dropTrailingQuestion, swallowsJson } from './brainGuard';
import { DEVICE_KEYS, NO_INTENT, deviceSchema, deviceTurnPrompt, turnPrompt } from './brainPrompt';
import { interviewerTurn } from './interviewerTurn';

type In = TaskIO['interviewerTurn']['in'];

const parse = (raw: string, input: In): BrainVerdict => interviewerTurn.parse(raw, input);

/** A lean device output: six keys, no act, no heard. */
function lean(patch: Record<string, unknown> = {}): string {
  return json({ answers: false, approach: 'none', time: '', space: '', say: '', intent: 'none', ...patch });
}

describe('the lean device output through parseBrain', () => {
  it('a reply: act from `say`, heard is the given turn, answers/approach/time/space read, kind from layer 1', () => {
    const m = moment('dp-explained');
    expect(m.input.brief.pending).not.toBeNull();
    const v = parse(lean({
      answers: true, approach: 'dp-table', time: 'O(n*k)', space: 'O(n)',
      say: 'That makes sense. What would the time and space complexity be?', intent: 'askComplexity',
    }), m.input);
    expect(v).toMatchObject({
      heard: m.input.turn.heard, act: 'reply', say: 'That makes sense. What would the time and space complexity be?', intent: 'askComplexity',
      answersPending: true, approach: { id: 'dp-table', quality: 'optimal' }, time: 'O(k*n)', space: 'O(n)', guardNote: null,
    });
    // No `kind` key in the lean output: layer 1's label for the turn stands.
    expect(v.kind).toBeTruthy();
  });

  it('an empty `say` is silence with no intent', () => {
    const m = moment('mid-explanation');
    expect(parse(lean({ say: '', intent: 'ack' }), m.input)).toMatchObject({ act: 'silent', say: null, intent: null, heard: m.input.turn.heard });
  });

  it('`answers` counts only when a question is open', () => {
    const m = moment('coins-consent');
    expect(m.input.brief.pending).toBeNull();
    expect(parse(lean({ answers: true, say: 'There are at most twelve coin values.', intent: 'answer' }), m.input).answersPending).toBe(false);
  });

  it('an unknown approach id is no match', () => {
    const m = moment('coins-consent');
    expect(parse(lean({ approach: 'made-up', say: 'There are at most twelve coin values.', intent: 'answer' }), m.input).approach).toBeNull();
  });
});

describe('the device schema', () => {
  it('has the lean keys in the order the model writes them, with closed approach ids and intents', () => {
    const notes = moment('dp-explained').input.notes;
    const schema = deviceSchema(notes);
    expect(Object.keys(schema.properties ?? {})).toEqual([...DEVICE_KEYS]);
    expect([...DEVICE_KEYS]).toEqual(['answers', 'approach', 'time', 'space', 'say', 'intent']);
    expect(schema.properties?.approach?.enum).toEqual([...notes.approaches.map((a) => a.id), 'none']);
    expect(schema.properties?.intent?.enum).toEqual([...BRAIN_INTENTS, NO_INTENT]);
    expect(schema.properties?.answers?.type).toBe('boolean');
    // Without notes (the hygiene check) the approach is free text.
    expect(deviceSchema(null).properties?.approach?.enum).toBeUndefined();
  });

  it('is the schema the BrainSpec hands the device leg', () => {
    expect(interviewerTurn.deviceSchemaFor).toBe(deviceSchema);
  });
});

describe('deviceTurnPrompt', () => {
  it('with a prepared line: the turn prompt, then YOUR LINE quoting it', () => {
    const m = moment('run-first');
    const text = deviceTurnPrompt(m.input);
    expect(text.startsWith(turnPrompt(m.input))).toBe(true);
    expect(text.endsWith('YOUR LINE\nThe supervisor\'s line for this turn: "Sure, go ahead and run it."')).toBe(true);
    expect(interviewerTurn.turnPrompt(m.input)).toBe(text);
  });

  it('no prepared line and a reply is due: reply in one or two short sentences', () => {
    const m = moment('run-first');
    const input: In = { ...m.input, brief: { ...m.input.brief, mustReply: true, fallback: { move: 'silent', say: null } } };
    expect(deviceTurnPrompt(input)).toMatch(/YOUR LINE\nNo line is prepared: reply in one or two short sentences\.$/);
  });

  it('no prepared line and no reply due: say "" unless spoken to', () => {
    const m = moment('mid-explanation');
    expect(m.input.brief.mustReply).toBe(false);
    expect(deviceTurnPrompt(m.input)).toMatch(/YOUR LINE\nNo line is prepared: say "" unless the candidate spoke to you\.$/);
  });
});

describe('guard: a `say` that swallowed JSON is bad output', () => {
  const m = moment('line-11-parses');
  it.each([
    ['the closing keys', 'Line 11 is `if dp[amount] == 999999 :`. Python parses it.","intent":"answerCode"}'],
    ['a key without its opening quote', 'Python parses line 11. intent":"answerCode'],
    ['a key-value separator', 'Line 11 parses","'],
    ['a brace', 'Line 11 parses. }'],
    ['spaced keys', 'Line 11 parses.", "intent": "answerCode"'],
    ['an opening brace and key', 'Sure. {"say": "go on"'],
  ])('%s', (_name, say) => {
    const v = parse(lean({ say, intent: 'answerCode' }), m.input);
    expect(v).toMatchObject({ say: null, act: 'reply', guardNote: expect.stringMatching(/JSON/) as unknown });
  });

  it.each([
    'Line 11 is `if dp[amount] == 999999 :`. Python parses it.',
    'On s = "abba", line 7 raises a KeyError.',
    'Line 3 is `seen = {}`. What goes in it?',
    'You said "minus one". What does line 10 return?',
    // Review m2: plain quoting and a set literal are speech.
    'You said "fast", "slow". Which one is it?',
    'Call it "memo": a table of answers.',
    'The coins are {1, 2, 5}.',
    'You said "time": what do you mean by it?',
  ])('lets through %j', (say) => {
    expect(swallowsJson(say)).toBe(false);
  });
});

describe('guard: a plain answer does not end in a question', () => {
  const m = moment('max-amount');
  it('the safety-net move is `answer`: the trailing question is dropped', () => {
    expect(m.input.brief.fallback.move).toBe('answer');
    const v = parse(lean({ say: 'The amount is at most 20,000. How would you approach solving this?', intent: 'answer' }), m.input);
    expect(v).toMatchObject({ act: 'reply', say: 'The amount is at most 20,000.', guardNote: null });
  });

  it('a `say` that is only a question stays', () => {
    const v = parse(lean({ say: 'Do you mean the amount or the number of coins?', intent: 'answer' }), m.input);
    expect(v).toMatchObject({ say: 'Do you mean the amount or the number of coins?', guardNote: null });
  });

  it('another safety-net move keeps the question', () => {
    const r = moment('run-first');
    expect(r.input.brief.fallback.move).not.toBe('answer');
    const say = 'Sure, go ahead. What do you expect it to print?';
    expect(parse(lean({ say, intent: 'ack' }), r.input).say).toBe(say);
  });

  it('dots inside backticks and numbers do not split a sentence', () => {
    expect(dropTrailingQuestion('Line 3 is `x = a.b(1.5)`. Is that what you meant?')).toBe('Line 3 is `x = a.b(1.5)`.');
    expect(dropTrailingQuestion('It is 2.5 at most. Okay?')).toBe('It is 2.5 at most.');
    expect(dropTrailingQuestion('Yes. It can be empty.')).toBe('Yes. It can be empty.');
    expect(dropTrailingQuestion('Is it empty?')).toBe('Is it empty?');
  });
});
