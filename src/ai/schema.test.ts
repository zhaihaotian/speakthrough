import { describe, expect, it } from 'vitest';
import { BRAIN_INTENTS, CLOUD_ONLY_TASKS, DIRECT_TASKS, LAYER1_CATEGORIES, ON_DEVICE_TASKS, PRIVATE_TASKS, SPOKEN_TEXT_TASKS, UTTERANCE_CATEGORIES } from '@/contracts';
import { BRAIN_KEYS, brainSchema } from './tasks/brainPrompt';
import { MEANING_INSTRUCTION, TRANSCRIBE_INSTRUCTION, hearingSystem } from './tasks/hearTurn';
import { interviewerTurn } from './tasks/interviewerTurn';
import { estimateTokens } from './packer';
import { arr, int, obj, oneOf, schemaProblems, str, toCloudSchema } from './schema';
import type { CloudSchema, JsonSchema } from './schema';
import { TASKS, TEXT_TASK_NAMES } from './tasks';

/** Every key used anywhere in a (cloud or JSON) schema. */
function keysOf(node: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(node)) node.forEach((item) => keysOf(item, into));
  else if (typeof node === 'object' && node !== null) {
    for (const [key, value] of Object.entries(node)) {
      // Property names are data, not schema keywords.
      if (key === 'properties') Object.values(value as Record<string, unknown>).forEach((child) => keysOf(child, into));
      else { into.add(key); keysOf(value, into); }
    }
  }
  return into;
}

describe('schema hygiene, every task', () => {
  it.each(TEXT_TASK_NAMES)('%s: every object is closed, nothing limits length', (name) => {
    const schema = TASKS[name].schema;
    expect(schemaProblems(schema)).toEqual([]);
    const keys = keysOf(schema);
    for (const banned of ['maxLength', 'minLength', 'pattern', 'format']) expect(keys.has(banned), banned).toBe(false);
    expect(schema.type).toBe('object');
  });

  it.each(TEXT_TASK_NAMES)('%s: converts to a cloud schema the API accepts', (name) => {
    const cloud = toCloudSchema(TASKS[name].schema);
    const keys = keysOf(cloud);
    expect(keys.has('additionalProperties')).toBe(false);
    const check = (node: CloudSchema): void => {
      expect(typeof node.type).toBe('string');
      if (node.properties) {
        expect(node.propertyOrdering).toEqual(Object.keys(node.properties));
        Object.values(node.properties).forEach(check);
      }
      if (node.items) check(node.items);
    };
    check(cloud);
  });

  it('every task has a spec, and every on-device task has a rule', () => {
    // The v0.3 direct tasks have their own specs (interviewerTurn.ts, hearTurn.ts) and engines (direct.ts).
    expect([...TEXT_TASK_NAMES].sort()).toEqual([
      'answerClarification', 'classifyApproach', 'classifyUtterance', 'finalReport', 'generateProblem', 'howToSay',
      'interviewerReply', 'pickFollowUp', 'pickHint', 'polishEnglish', 'reviewCode', 'coachTurns', 'interviewerAct', 'refineTurn',
    ].sort());
    // Wave 12: coachTurns is in no default-route list (private, on the device unless the call is consented).
    expect([...TEXT_TASK_NAMES, ...DIRECT_TASKS, 'speak'].sort()).toEqual([...new Set([...ON_DEVICE_TASKS, ...DIRECT_TASKS, ...CLOUD_ONLY_TASKS, ...PRIVATE_TASKS, ...SPOKEN_TEXT_TASKS])].sort());
    for (const name of [...ON_DEVICE_TASKS, ...PRIVATE_TASKS, ...SPOKEN_TEXT_TASKS]) {
      expect(typeof TASKS[name as keyof typeof TASKS].rule, name).toBe('function');
    }
  });

  it('system prompts are short, describe their JSON and (for classifiers) carry few-shot examples', () => {
    for (const name of TEXT_TASK_NAMES) {
      const { system } = TASKS[name];
      // The schema is not sent as input on-device (omitResponseConstraintInput), so the prompt must show the shape.
      expect(system, name).toMatch(/JSON/);
      expect(estimateTokens(system), name).toBeLessThanOrEqual(1000);
    }
    for (const name of ['classifyUtterance', 'classifyApproach', 'polishEnglish', 'howToSay', 'answerClarification'] as const) {
      expect((TASKS[name].system.match(/->\s*\{/g) ?? []).length, name).toBeGreaterThanOrEqual(4);
    }
  });
});

describe('the v0.3 brain schema (interviewerTurn)', () => {
  const notes = { approaches: [{ id: 'dp-table' }, { id: 'bfs' }], edgeCases: [{ id: 'zero-amount' }, { id: 'impossible' }] } as Parameters<typeof brainSchema>[0];

  it('is closed, lists every enum, and keeps the key order the prompt asks for', () => {
    for (const schema of [interviewerTurn.schema, brainSchema(notes)]) {
      expect(schemaProblems(schema)).toEqual([]);
      expect(Object.keys(schema.properties ?? {})).toEqual([...BRAIN_KEYS]);
      expect(schema.required).toEqual([...BRAIN_KEYS]);
      expect(schema.properties?.kind?.enum).toEqual(UTTERANCE_CATEGORIES);
      expect(schema.properties?.intent?.enum).toEqual([...BRAIN_INTENTS, 'none']);
      expect(schema.properties?.act?.enum).toEqual(['silent', 'reply']);
    }
    // The brain may return the layer-1 categories (the classifyUtterance MODEL schema may not).
    for (const c of LAYER1_CATEGORIES) expect(interviewerTurn.schema.properties?.kind?.enum).toContain(c);
    expect(TASKS.classifyUtterance.schema.properties?.category?.enum).not.toContain('checkIdea');
    expect(brainSchema(notes).properties?.approachId?.enum).toEqual(['dp-table', 'bfs', 'none']);
    expect(brainSchema(notes).properties?.edgeIds?.items?.enum).toEqual(['zero-amount', 'impossible']);
  });

  it('converts to a cloud schema without additionalProperties, in the same key order', () => {
    const cloud = toCloudSchema(brainSchema(notes));
    expect(keysOf(cloud).has('additionalProperties')).toBe(false);
    expect(cloud.propertyOrdering).toEqual([...BRAIN_KEYS]);
  });

  it('the system prompt is static, short (≤ 1.2k tokens), describes its JSON and every key', () => {
    // Wave 10 (lead): 1100, for the rule that a turn cut off mid-sentence gets no reply. Wave 12: 1200
    // for the supervisor's-notes rules (who is spoken to, kind done, intent close, honest follow-ups).
    // Lead, after the cloud evals of wave 12: 1300 (the unfinished-turn rule got its examples back);
    // 1330 after the retest 2 replay (code questions are judged from the code).
    expect(estimateTokens(interviewerTurn.system)).toBeLessThanOrEqual(1330);
    expect(interviewerTurn.system).toMatch(/JSON/);
    for (const key of BRAIN_KEYS) expect(interviewerTurn.system, key).toContain(key);
  });

  it('hearing prompts: plain text, the measured wording, never a word about Mandarin in the transcription prompt', () => {
    const system = hearingSystem('Coin Change. You have coins of the values listed in `coins`.', ['coins', 'amount', 'dp of i']);
    expect(system).toBe('You transcribe what a candidate says in a coding interview. The problem: Coin Change. You have coins of the values listed in `coins`. Words likely to come up: coins, amount, dp of i.');
    for (const text of [system, TRANSCRIBE_INSTRUCTION]) {
      expect(text).not.toMatch(/mandarin|chinese|accent|hesitat|lang|json/i);
    }
    expect(TRANSCRIBE_INSTRUCTION).toBe('Transcribe this audio word for word. Output only the words that are spoken in the audio, nothing else.');
    expect(MEANING_INSTRUCTION).toMatch(/^The speaker is talking in Mandarin Chinese/);
  });
});

describe('schemaProblems', () => {
  it('flags what hurts the on-device model', () => {
    expect(schemaProblems({ type: 'object', properties: { a: { type: 'string' } } })).toEqual(['$: additionalProperties is not false']);
    expect(schemaProblems(obj({ a: { type: 'string', maxLength: 10 } as unknown as JsonSchema }))).toEqual(['$.a: has maxLength']);
    expect(schemaProblems(obj({ list: arr({ type: 'object', properties: {} } as JsonSchema) }))).toEqual(['$.list[]: additionalProperties is not false']);
    expect(schemaProblems({ type: 'array' })).toEqual(['$: array without items']);
    expect(schemaProblems({ type: 'object', additionalProperties: false, properties: { a: { type: 'string' } }, required: ['b'] })).toEqual(['$: required key "b" is not a property']);
    expect(schemaProblems('nope')).toEqual(['$: not a schema object']);
  });
});

describe('toCloudSchema', () => {
  it('drops additionalProperties, keeps required and orders properties', () => {
    const schema = obj({ kind: oneOf(['x', 'y']), items: arr(obj({ n: int('a count'), note: str() }, ['note'])) });
    expect(toCloudSchema(schema)).toEqual({
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['x', 'y'] },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: { n: { type: 'integer', description: 'a count' }, note: { type: 'string' } },
            propertyOrdering: ['n', 'note'],
            required: ['n'],
          },
        },
      },
      propertyOrdering: ['kind', 'items'],
      required: ['kind', 'items'],
    });
  });

  it('turns a null union into nullable', () => {
    expect(toCloudSchema({ type: ['string', 'null'] })).toEqual({ type: 'string', nullable: true });
    expect(toCloudSchema({ type: 'integer', minimum: 1, maximum: 4 })).toEqual({ type: 'integer', minimum: 1, maximum: 4 });
  });
});
