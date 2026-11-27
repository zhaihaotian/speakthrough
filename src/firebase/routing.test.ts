import { describe, expect, it } from 'vitest';
import { ALLOWED_MODELS, CLOUD_TASKS, DEFAULT_ROUTING } from '@/contracts';
import type { RoutingPolicy } from '@/contracts';
import { mergeRouting, ROUTING_GROUP_LIMITS, ROUTING_LIMITS, validateRouting } from './routing';

const TEXT_TASKS = CLOUD_TASKS.filter((task) => task !== 'speak');

/** Asserts that `remote` is refused at exactly `paths` and changes nothing. */
function expectRejected(remote: unknown, paths: string[]): void {
  const result = validateRouting(DEFAULT_ROUTING, remote);
  expect(result.rejected).toEqual(paths);
  expect(result.policy).toEqual(DEFAULT_ROUTING);
}

function merged(remote: unknown): RoutingPolicy {
  const result = validateRouting(DEFAULT_ROUTING, remote);
  expect(result.rejected).toEqual([]);
  return result.policy;
}

describe('mergeRouting: nothing to merge', () => {
  it.each([undefined, null, '', '   '])('returns the defaults for %j', (remote) => {
    expect(merged(remote)).toEqual(DEFAULT_ROUTING);
  });

  it('returns the defaults for an empty object', () => {
    expect(merged({})).toEqual(DEFAULT_ROUTING);
    expect(merged('{}')).toEqual(DEFAULT_ROUTING);
  });

  it('always returns a fresh object that shares nothing with the defaults', () => {
    const before = structuredClone(DEFAULT_ROUTING);
    const policy = mergeRouting(DEFAULT_ROUTING, { cloudTimeoutMs: 20_000 });

    expect(policy).not.toBe(DEFAULT_ROUTING);
    policy.models.reviewCode = 'x';
    policy.interviewer.warnAtSecLeft.length = 0;
    policy.english.enabled = false;

    expect(DEFAULT_ROUTING).toEqual(before);
  });

  it('applies the bundled defaults unchanged when they come back as the remote value', () => {
    expect(merged(JSON.stringify(DEFAULT_ROUTING))).toEqual(DEFAULT_ROUTING);
  });
});

describe('mergeRouting: the root value', () => {
  it.each([
    ['broken JSON', '{"tasks": '],
    ['a JSON array', '[1, 2]'],
    ['a JSON number', '42'],
    ['a JSON string', '"ONLY_IN_CLOUD"'],
    ['JSON null', 'null'],
    ['an array', []],
    ['a number', 7],
    ['a boolean', true],
  ])('refuses %s and keeps every default', (_label, remote) => {
    expectRejected(remote, ['(root)']);
  });

  it('ignores unknown top-level keys', () => {
    expect(merged({ experimental: true, model: 'gemini-9', cloudTimeoutMs: 15_000 }))
      .toEqual({ ...DEFAULT_ROUTING, cloudTimeoutMs: 15_000 });
  });

  it('does not read model names from the top level (the shape is RoutingPolicy)', () => {
    expect(merged({ reviewCode: 'gemini-3.5-flash-lite' })).toEqual(DEFAULT_ROUTING);
  });

  it('accepts a JSON string and an already parsed object alike', () => {
    const remote = { onDeviceTimeoutMs: 5_000, english: { enabled: false } };
    expect(merged(JSON.stringify(remote))).toEqual(merged(remote));
    expect(merged(remote).onDeviceTimeoutMs).toBe(5_000);
    expect(merged(remote).english).toEqual({ enabled: false, minShowIntervalSec: 15 });
  });

  it('is not fooled by prototype keys', () => {
    const policy = merged('{"__proto__": {"cloudTimeoutMs": 1}, "constructor": {"x": 1}, "models": {"__proto__": "gemini-3.8-flash", "toString": "gemini-3.8-flash"}}');
    expect(policy).toEqual(DEFAULT_ROUTING);
    expect(({} as Record<string, unknown>).cloudTimeoutMs).toBeUndefined();
  });
});

describe('mergeRouting: models', () => {
  it.each(TEXT_TASKS)('%s: takes any allowed text model, as its one model', (task) => {
    for (const model of ALLOWED_MODELS.text) {
      expect(merged({ models: { [task]: model } }).models).toEqual({ ...DEFAULT_ROUTING.models, [task]: model });
    }
  });

  it('speak takes an allowed voice model', () => {
    expect(merged({ models: { speak: 'gemini-3.8-flash-tts' } }).models.speak).toBe('gemini-3.8-flash-tts');
  });

  it.each([
    ['a model that is not on the allowlist', 'gpt-oss'],
    ['an old model name', 'gemini-1.5-flash'],
    ['a voice model', 'gemini-3.8-flash-tts'],
    ['a chain', ['gemini-3.8-flash', 'gemini-3.5-flash-lite']],
    ['an empty string', ''],
    ['a number', 3],
    ['null', null],
  ])('refuses %s for a text task', (_label, model) => {
    expectRejected({ models: { reviewCode: model } }, ['models.reviewCode']);
  });

  it.each([['a text model', 'gemini-3.8-flash'], ['an unknown voice model', 'gemini-9-tts'], ['a list', ['gemini-3.8-flash-tts']]])(
    'refuses %s for the voice', (_label, model) => {
      expectRejected({ models: { speak: model } }, ['models.speak']);
    },
  );

  it('every allowed model is usable somewhere: text models for text tasks, voice models for speak', () => {
    for (const model of [...ALLOWED_MODELS.text, ...ALLOWED_MODELS.voice]) {
      const asText = validateRouting(DEFAULT_ROUTING, { models: { reviewCode: model } }).rejected;
      const asVoice = validateRouting(DEFAULT_ROUTING, { models: { speak: model } }).rejected;
      expect(asText.length + asVoice.length, model).toBe(1);
    }
  });

  it('ignores task names it does not know, and a model for a Gemini Nano task', () => {
    expect(merged({ models: { summariseEverything: 'gemini-3.8-flash', polishEnglish: 'gemini-3.8-flash' } })).toEqual(DEFAULT_ROUTING);
  });

  it.each([['a string', 'x'], ['an array', []], ['null', null], ['a number', 3]])(
    'refuses models given as %s', (_label, models) => {
      expectRejected({ models }, ['models']);
    },
  );

  it('keeps the valid model when another one is invalid', () => {
    const result = validateRouting(DEFAULT_ROUTING, { models: { finalReport: 'gemini-4-hydrogen', reviewCode: 'made-up' } });
    expect(result.rejected).toEqual(['models.reviewCode']);
    expect(result.policy.models).toEqual({ ...DEFAULT_ROUTING.models, finalReport: 'gemini-4-hydrogen' });
  });

  it('an older published value cannot bring back modes, chains, the device brain or the brain limits', () => {
    const old = {
      tasks: { polishEnglish: { mode: 'PREFER_ON_DEVICE' }, finalReport: { mode: 'PREFER_ON_DEVICE' } },
      cloudModelChain: ['gemini-3.5-flash-lite', 'gemini-3.8-flash'],
      strongModelChain: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
      ttsModel: 'gemini-3.8-flash-tts',
      deviceBrain: true,
      brain: { attempts: 3, missesBeforeSwitch: 1 },
    };
    expect(merged(old)).toEqual(DEFAULT_ROUTING);
  });
});

describe('mergeRouting: voice', () => {
  it('accepts a plain voice name', () => {
    expect(merged({ ttsVoice: 'Puck' }).ttsVoice).toBe('Puck');
  });

  it.each([
    ['an empty string', ''],
    ['a name with spaces', 'Kore two'],
    ['markup', '<b>Kore</b>'],
    ['a very long name', 'K'.repeat(41)],
    ['a number', 4],
    ['null', null],
  ])('refuses %s as the voice', (_label, ttsVoice) => {
    expectRejected({ ttsVoice }, ['ttsVoice']);
  });
});

describe.each(['onDeviceTimeoutMs', 'cloudTimeoutMs', 'strongTimeoutMs'] as const)('mergeRouting: %s', (key) => {
  const [min, max] = ROUTING_LIMITS[key];

  it('accepts the limits and values between them', () => {
    expect(merged({ [key]: min })[key]).toBe(min);
    expect(merged({ [key]: max })[key]).toBe(max);
    expect(merged({ [key]: min + 1 })[key]).toBe(min + 1);
  });

  it.each([
    ['below the minimum', min - 1],
    ['above the maximum', max + 1],
    ['zero', 0],
    ['negative', -8000],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['a numeric string', String(min)],
    ['null', null],
    ['a boolean', true],
    ['an object', { ms: min }],
  ])('refuses a value that is %s', (_label, value) => {
    expectRejected({ [key]: value }, [key]);
  });
});

describe('mergeRouting: english', () => {
  it('applies each field on its own', () => {
    expect(merged({ english: { enabled: false } }).english).toEqual({ enabled: false, minShowIntervalSec: 15 });
    expect(merged({ english: { minShowIntervalSec: 0 } }).english).toEqual({ enabled: true, minShowIntervalSec: 0 });
    expect(merged({ english: { minShowIntervalSec: 600 } }).english.minShowIntervalSec).toBe(600);
  });

  it.each([['a boolean', true], ['null', null], ['an array', []], ['a string', 'on']])(
    'refuses english given as %s', (_label, english) => {
      expectRejected({ english }, ['english']);
    },
  );

  it.each([['a string', 'false'], ['a number', 0], ['null', null]])(
    'refuses enabled given as %s', (_label, enabled) => {
      expectRejected({ english: { enabled } }, ['english.enabled']);
    },
  );

  it.each([['negative', -1], ['too large', 601], ['a string', '15'], ['NaN', Number.NaN]])(
    'refuses a show interval that is %s', (_label, minShowIntervalSec) => {
      expectRejected({ english: { minShowIntervalSec } }, ['english.minShowIntervalSec']);
    },
  );

  it('keeps the valid field when the other is invalid', () => {
    const result = validateRouting(DEFAULT_ROUTING, { english: { enabled: 'yes', minShowIntervalSec: 30 } });
    expect(result.rejected).toEqual(['english.enabled']);
    expect(result.policy.english).toEqual({ enabled: true, minShowIntervalSec: 30 });
  });
});

describe('mergeRouting: interviewer', () => {
  it('applies each field on its own', () => {
    expect(merged({ interviewer: { stuckAfterSec: 60 } }).interviewer)
      .toEqual({ ...DEFAULT_ROUTING.interviewer, stuckAfterSec: 60 });
    expect(merged({ interviewer: { maxHintLevel: 3 } }).interviewer)
      .toEqual({ ...DEFAULT_ROUTING.interviewer, maxHintLevel: 3 });
  });

  it.each([['a number', 90], ['null', null], ['an array', [90]]])(
    'refuses interviewer given as %s', (_label, interviewer) => {
      expectRejected({ interviewer }, ['interviewer']);
    },
  );

  it.each([['too short', 14], ['too long', 901], ['a string', '90'], ['null', null]])(
    'refuses a stuck threshold that is %s', (_label, stuckAfterSec) => {
      expectRejected({ interviewer: { stuckAfterSec } }, ['interviewer.stuckAfterSec']);
    },
  );

  it('sorts the time warnings from most time left to least and drops repeats', () => {
    expect(merged({ interviewer: { warnAtSecLeft: [300, 1200, 300, 600] } }).interviewer.warnAtSecLeft)
      .toEqual([1200, 600, 300]);
  });

  it('accepts an empty list of time warnings (no warnings)', () => {
    expect(merged({ interviewer: { warnAtSecLeft: [] } }).interviewer.warnAtSecLeft).toEqual([]);
  });

  it.each([
    ['a single number', 900],
    ['an entry that is too small', [900, 5]],
    ['an entry that is too large', [7200]],
    ['a non-number entry', [900, '600']],
    ['a null entry', [null]],
    ['too many entries', [100, 200, 300, 400, 500, 600]],
    ['null', null],
  ])('refuses time warnings given as %s', (_label, warnAtSecLeft) => {
    expectRejected({ interviewer: { warnAtSecLeft } }, ['interviewer.warnAtSecLeft']);
  });

  it.each([1, 2, 3, 4, 5])('accepts hint level %i', (maxHintLevel) => {
    expect(merged({ interviewer: { maxHintLevel } }).interviewer.maxHintLevel).toBe(maxHintLevel);
  });

  it.each([['zero', 0], ['six', 6], ['a fraction', 2.5], ['a string', '3'], ['negative', -1], ['null', null]])(
    'refuses a hint level that is %s', (_label, maxHintLevel) => {
      expectRejected({ interviewer: { maxHintLevel } }, ['interviewer.maxHintLevel']);
    },
  );
});

const GROUP_FIELDS = (['hearing', 'floor'] as const).flatMap((group) =>
  Object.entries(ROUTING_GROUP_LIMITS[group]).map(([key, range]) => [`${group}.${key}`, group, key, range] as const));

/** A value inside `range` that is not a limit and keeps the default floor in order. */
function within(range: readonly [number, number], current: number): number {
  return current > range[0] && current < range[1] ? current + 1 : Math.round((range[0] + range[1]) / 2);
}

describe('mergeRouting: hearing and floor', () => {
  it.each(GROUP_FIELDS)('%s: accepts a value inside its range on its own', (_path, group, key, range) => {
    const value = within(range, (DEFAULT_ROUTING[group] as Record<string, number>)[key]!);
    const policy = merged({ [group]: { [key]: value } });
    expect(policy[group]).toEqual({ ...DEFAULT_ROUTING[group], [key]: value });
  });

  it.each(GROUP_FIELDS)('%s: refuses values outside its range or not a finite number', (path, group, key, [min, max]) => {
    for (const value of [min - 1, max + 1, Number.NaN, Number.POSITIVE_INFINITY, String(min), null, true]) {
      expectRejected({ [group]: { [key]: value } }, [path]);
    }
  });

  it('every bundled default is inside its range', () => {
    for (const [, group, key, [min, max]] of GROUP_FIELDS) {
      const value = (DEFAULT_ROUTING[group] as Record<string, number>)[key]!;
      expect(value, `${group}.${key}`).toBeGreaterThanOrEqual(min);
      expect(value, `${group}.${key}`).toBeLessThanOrEqual(max);
    }
  });

  it('the ranges are the ones the lead brief names', () => {
    expect(ROUTING_GROUP_LIMITS).toEqual({
      hearing: { deadlineMs: [1000, 10_000], maxClipMs: [5000, 30_000], padMs: [0, 600] },
      floor: {
        addressedMs: [500, 10_000], completeMs: [500, 10_000], danglingMs: [500, 10_000], maxTurnMs: [15_000, 90_000],
        unpromptedQuietMs: [500, 10_000], unpromptedGiveUpMs: [5000, 60_000],
      },
    });
  });

  it.each(['hearing', 'floor'] as const)('refuses %s given as something other than an object', (group) => {
    for (const value of [3, 'x', null, [1]]) expectRejected({ [group]: value }, [group]);
  });

  it('keeps the valid fields of a group when another one is invalid, and ignores unknown keys', () => {
    const result = validateRouting(DEFAULT_ROUTING, {
      hearing: { padMs: 0, maxClipMs: 60_000, model: 'x' },
    });
    expect(result.rejected).toEqual(['hearing.maxClipMs']);
    expect(result.policy.hearing).toEqual({ ...DEFAULT_ROUTING.hearing, padMs: 0 });
  });

  it('accepts a whole floor that is in order (addressed <= complete <= dangling <= cap; quiet <= give-up)', () => {
    const floor = { addressedMs: 900, completeMs: 900, danglingMs: 6000, maxTurnMs: 30_000, unpromptedQuietMs: 3000, unpromptedGiveUpMs: 9000 };
    expect(merged({ floor }).floor).toEqual(floor);
  });

  it.each([
    ['addressed longer than complete', { addressedMs: 3000 }, ['floor.addressedMs']],
    ['dangling shorter than complete', { completeMs: 4000, danglingMs: 3000 }, ['floor.completeMs', 'floor.danglingMs']],
    ['quiet longer than the give-up', { unpromptedQuietMs: 9000, unpromptedGiveUpMs: 6000 },
      ['floor.unpromptedQuietMs', 'floor.unpromptedGiveUpMs']],
  ])('refuses the remote values of the out-of-order chain: %s', (_label, floor, paths) => {
    const result = validateRouting(DEFAULT_ROUTING, { floor, hearing: { padMs: 200 } });
    expect(result.rejected).toEqual(paths);
    expect(result.policy.floor).toEqual(DEFAULT_ROUTING.floor);
    expect(result.policy.hearing.padMs).toBe(200);
  });

  it('keeps valid floor values outside the broken chain (an inverted addressed/complete leaves maxTurnMs and the unprompted pair)', () => {
    const result = validateRouting(DEFAULT_ROUTING, {
      floor: { addressedMs: 3000, maxTurnMs: 60_000, unpromptedQuietMs: 3000, unpromptedGiveUpMs: 9000 },
    });
    expect(result.rejected).toEqual(['floor.addressedMs']);
    expect(result.policy.floor).toEqual({
      ...DEFAULT_ROUTING.floor, maxTurnMs: 60_000, unpromptedQuietMs: 3000, unpromptedGiveUpMs: 9000,
    });
  });

  it('refuses only the unprompted pair when only that pair is inverted', () => {
    const result = validateRouting(DEFAULT_ROUTING, {
      floor: { completeMs: 2000, unpromptedQuietMs: 9000, unpromptedGiveUpMs: 6000 },
    });
    expect(result.rejected).toEqual(['floor.unpromptedQuietMs', 'floor.unpromptedGiveUpMs']);
    expect(result.policy.floor).toEqual({ ...DEFAULT_ROUTING.floor, completeMs: 2000 });
  });

  it('A18 (lead part): no group field can name an engine or a mode for hearing', () => {
    const result = validateRouting(DEFAULT_ROUTING, { hearing: { deadlineMs: 999_999, cloud: true, engine: 'cloud' } });
    expect(result.policy).toEqual(DEFAULT_ROUTING);
    expect(result.rejected).toEqual(['hearing.deadlineMs']);
  });
});

describe('mergeRouting: a realistic override', () => {
  it('applies every valid field and keeps the default for each invalid one', () => {
    const result = validateRouting(DEFAULT_ROUTING, JSON.stringify({
      models: { finalReport: 'gemini-4-hydrogen', interviewerAct: 'made-up-model' },
      ttsVoice: 'Zephyr',
      onDeviceTimeoutMs: 6_000,
      cloudTimeoutMs: 999_999,
      english: { enabled: false, minShowIntervalSec: 20 },
      interviewer: { stuckAfterSec: 120, warnAtSecLeft: [600, 300], maxHintLevel: 9 },
      somethingNew: { a: 1 },
    }));

    expect(result.rejected).toEqual(['models.interviewerAct', 'cloudTimeoutMs', 'interviewer.maxHintLevel']);
    expect(result.policy).toEqual({
      ...DEFAULT_ROUTING,
      models: { ...DEFAULT_ROUTING.models, finalReport: 'gemini-4-hydrogen' },
      ttsVoice: 'Zephyr',
      onDeviceTimeoutMs: 6_000,
      english: { enabled: false, minShowIntervalSec: 20 },
      interviewer: { stuckAfterSec: 120, warnAtSecLeft: [600, 300], maxHintLevel: 5 },
    });
  });

  it('whatever comes in, every task keeps exactly one model, from the allowlist', () => {
    const hostile = {
      models: Object.fromEntries(CLOUD_TASKS.map((task) => [task, ['evil-model', 'gemini-3.8-flash']])),
      tasks: Object.fromEntries(CLOUD_TASKS.map((task) => [task, { mode: 'ONLY_ON_DEVICE' }])),
    };
    const policy = mergeRouting(DEFAULT_ROUTING, hostile);
    expect(policy.models).toEqual(DEFAULT_ROUTING.models);
    for (const task of CLOUD_TASKS) {
      expect(typeof policy.models[task]).toBe('string');
      expect([...ALLOWED_MODELS.text, ...ALLOWED_MODELS.voice]).toContain(policy.models[task]);
    }
  });
});
