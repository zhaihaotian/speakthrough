import { describe, expect, it } from 'vitest';
import { CLOUD_TASKS, DEVICE_TASKS } from '@/contracts';
import { TRANSCRIBE_INSTRUCTION, hearingSystem } from './tasks/hearTurn';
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

  it('every text task has a spec; with hearTurn and the voice they are exactly the cloud and device tasks', () => {
    expect([...TEXT_TASK_NAMES].sort()).toEqual([
      'coachTurns', 'finalReport', 'generateProblem', 'howToSay', 'interviewerAct', 'polishEnglish', 'refineTurn', 'reviewCode',
    ]);
    expect([...TEXT_TASK_NAMES, 'speak'].sort()).toEqual([...CLOUD_TASKS, ...DEVICE_TASKS].sort());
    for (const spec of Object.values(TASKS)) expect(Object.keys(spec).sort()).toEqual(['buildPrompt', 'name', 'parse', 'schema', 'system']);
  });

  it('system prompts are short, describe their JSON and (for the phrasing tasks) carry few-shot examples', () => {
    for (const name of TEXT_TASK_NAMES) {
      const { system } = TASKS[name];
      // The schema is not sent as input on-device (omitResponseConstraintInput), so the prompt must show the shape.
      expect(system, name).toMatch(/JSON/);
      expect(estimateTokens(system), name).toBeLessThanOrEqual(1000);
    }
    for (const name of ['polishEnglish', 'howToSay'] as const) {
      expect((TASKS[name].system.match(/->\s*\{/g) ?? []).length, name).toBeGreaterThanOrEqual(4);
    }
  });
});

describe('hearing prompts', () => {
  it('hearing prompts: plain text, the measured wording, never a word about Mandarin in the transcription prompt', () => {
    const system = hearingSystem('Coin Change. You have coins of the values listed in `coins`.', ['coins', 'amount', 'dp of i']);
    expect(system).toBe('You transcribe what a candidate says in a coding interview. The problem: Coin Change. You have coins of the values listed in `coins`. Words likely to come up: coins, amount, dp of i.');
    for (const text of [system, TRANSCRIBE_INSTRUCTION]) {
      expect(text).not.toMatch(/mandarin|chinese|accent|hesitat|lang|json/i);
    }
    expect(TRANSCRIBE_INSTRUCTION).toBe('Transcribe this audio word for word. Output only the words that are spoken in the audio, nothing else.');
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
