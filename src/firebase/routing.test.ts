import { describe, expect, it } from 'vitest';
import { ALLOWED_MODELS, CLOUD_ONLY_TASKS, DEFAULT_ROUTING, DIRECT_TASKS, ON_DEVICE_TASKS } from '@/contracts';
import type { InferenceModeName, RoutingPolicy } from '@/contracts';
import { mergeRouting, ROUTING_GROUP_LIMITS, ROUTING_LIMITS, validateRouting } from './routing';

const MODES: InferenceModeName[] = ['PREFER_ON_DEVICE', 'ONLY_ON_DEVICE', 'ONLY_IN_CLOUD', 'PREFER_IN_CLOUD'];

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
    policy.cloudModelChain.push('x');
    policy.tasks.pickHint.mode = 'ONLY_IN_CLOUD';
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
    ['a JSON string', '"PREFER_ON_DEVICE"'],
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

  it('does not read task modes from the top level (the shape is RoutingPolicy)', () => {
    expect(merged({ polishEnglish: { mode: 'ONLY_IN_CLOUD' } })).toEqual(DEFAULT_ROUTING);
  });

  it('accepts a JSON string and an already parsed object alike', () => {
    const remote = { onDeviceTimeoutMs: 5_000, english: { enabled: false } };
    expect(merged(JSON.stringify(remote))).toEqual(merged(remote));
    expect(merged(remote).onDeviceTimeoutMs).toBe(5_000);
    expect(merged(remote).english).toEqual({ enabled: false, minShowIntervalSec: 15 });
  });

  it('is not fooled by prototype keys', () => {
    const policy = merged('{"__proto__": {"cloudTimeoutMs": 1}, "constructor": {"x": 1}, "tasks": {"__proto__": {"mode": "ONLY_IN_CLOUD"}, "toString": {"mode": "ONLY_IN_CLOUD"}}}');
    expect(policy).toEqual(DEFAULT_ROUTING);
    expect(({} as Record<string, unknown>).cloudTimeoutMs).toBeUndefined();
  });
});

describe('mergeRouting: tasks', () => {
  it.each(MODES)('lets an on-device task be set to %s', (mode) => {
    for (const task of ON_DEVICE_TASKS) {
      expect(merged({ tasks: { [task]: { mode } } }).tasks[task]).toEqual({ mode });
    }
  });

  it('changes only the tasks that are named', () => {
    const policy = merged({ tasks: { polishEnglish: { mode: 'ONLY_IN_CLOUD' } } });
    expect(policy.tasks).toEqual({ ...DEFAULT_ROUTING.tasks, polishEnglish: { mode: 'ONLY_IN_CLOUD' } });
  });

  it.each(CLOUD_ONLY_TASKS.flatMap((task) => MODES.filter((m) => m !== 'ONLY_IN_CLOUD').map((mode) => [task, mode] as const)))(
    'never moves the cloud-only task %s to %s',
    (task, mode) => {
      expectRejected({ tasks: { [task]: { mode } } }, [`tasks.${task}.mode`]);
    },
  );

  it.each(DIRECT_TASKS.flatMap((task) => MODES.filter((m) => m !== 'ONLY_ON_DEVICE').map((mode) => [task, mode] as const)))(
    'never lets the remote route the v0.3 direct task %s as %s',
    (task, mode) => {
      expectRejected({ tasks: { [task]: { mode } } }, [`tasks.${task}.mode`]);
    },
  );

  it('accepts ONLY_IN_CLOUD for a cloud-only task', () => {
    for (const task of CLOUD_ONLY_TASKS) {
      expect(merged({ tasks: { [task]: { mode: 'ONLY_IN_CLOUD' } } }).tasks[task]).toEqual({ mode: 'ONLY_IN_CLOUD' });
    }
  });

  it.each([
    ['an unknown mode', { mode: 'ON_DEVICE' }],
    ['a lower-case mode', { mode: 'only_in_cloud' }],
    ['a numeric mode', { mode: 1 }],
    ['a missing mode', {}],
    ['a bare string', 'ONLY_IN_CLOUD'],
    ['null', null],
    ['an array', ['ONLY_IN_CLOUD']],
  ])('refuses %s for a task', (_label, entry) => {
    expectRejected({ tasks: { pickHint: entry } }, ['tasks.pickHint.mode']);
  });

  it('ignores task names it does not know', () => {
    expect(merged({ tasks: { summariseEverything: { mode: 'ONLY_IN_CLOUD' } } })).toEqual(DEFAULT_ROUTING);
  });

  it.each([['a string', 'x'], ['an array', []], ['null', null], ['a number', 3]])(
    'refuses tasks given as %s', (_label, tasks) => {
      expectRejected({ tasks }, ['tasks']);
    },
  );

  it('keeps the valid tasks when another one is invalid', () => {
    const result = validateRouting(DEFAULT_ROUTING, {
      tasks: { pickHint: { mode: 'nope' }, howToSay: { mode: 'PREFER_IN_CLOUD' }, reviewCode: { mode: 'ONLY_ON_DEVICE' } },
    });
    expect(result.rejected).toEqual(['tasks.pickHint.mode', 'tasks.reviewCode.mode']);
    expect(result.policy.tasks).toEqual({ ...DEFAULT_ROUTING.tasks, howToSay: { mode: 'PREFER_IN_CLOUD' } });
  });
});

describe.each(['cloudModelChain', 'strongModelChain'] as const)('mergeRouting: %s', (key) => {
  it('accepts a chain of allowed text models, in the given order', () => {
    const chain = ['gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite'];
    expect(merged({ [key]: chain })[key]).toEqual(chain);
    expect(merged({ [key]: ['gemini-4-hydrogen'] })[key]).toEqual(['gemini-4-hydrogen']);
  });

  it('drops repeated models', () => {
    expect(merged({ [key]: ['gemini-3.8-flash', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'] })[key])
      .toEqual(['gemini-3.8-flash', 'gemini-3.5-flash-lite']);
  });

  it.each([
    ['a model that is not on the allowlist', ['gemini-3.5-flash-lite', 'gpt-oss']],
    ['an old model name', ['gemini-1.5-flash']],
    ['an empty chain', []],
    ['a chain that is too long', ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.8-flash']],
    ['a speech model in a text chain', ['gemini-3.5-flash-lite', 'gemini-3.8-flash-tts']],
    ['a non-string entry', ['gemini-3.5-flash-lite', 7]],
    ['a null entry', [null]],
    ['a single string', 'gemini-3.5-flash-lite'],
    ['an object', { 0: 'gemini-3.5-flash-lite' }],
    ['null', null],
  ])('refuses %s', (_label, chain) => {
    expectRejected({ [key]: chain }, [key]);
  });
});

describe('mergeRouting: speech model and voice', () => {
  it('accepts an allowed speech model', () => {
    expect(merged({ ttsModel: 'gemini-3.8-flash-tts' }).ttsModel).toBe('gemini-3.8-flash-tts');
  });

  it.each([
    ['a model that is not on the allowlist', 'gemini-9-tts'],
    ['a text model', 'gemini-3.8-flash'],
    ['a number', 3],
    ['an array', ['gemini-3.8-flash-tts']],
    ['null', null],
    ['an empty string', ''],
  ])('refuses %s as the speech model', (_label, ttsModel) => {
    expectRejected({ ttsModel }, ['ttsModel']);
  });

  it('every allowed model is usable somewhere: text models in chains, speech models as ttsModel', () => {
    for (const model of ALLOWED_MODELS) {
      const asChain = validateRouting(DEFAULT_ROUTING, { cloudModelChain: [model] }).rejected;
      const asSpeech = validateRouting(DEFAULT_ROUTING, { ttsModel: model }).rejected;
      expect(asChain.length + asSpeech.length).toBe(1);
    }
  });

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

const GROUP_FIELDS = (['brain', 'hearing', 'floor'] as const).flatMap((group) =>
  Object.entries(ROUTING_GROUP_LIMITS[group]).map(([key, range]) => [`${group}.${key}`, group, key, range] as const));

/** A value inside `range` that is not a limit and keeps the default floor in order. */
function within(range: readonly [number, number], fallback: number): number {
  return fallback > range[0] && fallback < range[1] ? fallback + 1 : Math.round((range[0] + range[1]) / 2);
}

describe('mergeRouting: v0.3 brain, hearing and floor', () => {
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
      brain: {
        cloudDeadlineMs: [1000, 10_000], hedgeAfterMs: [500, 10_000], attempts: [1, 4], deviceDeadlineMs: [1000, 10_000], missesBeforeSwitch: [1, 5],
        cloudRetryAfterMs: [10_000, 600_000], recentLines: [4, 20],
      },
      hearing: { deadlineMs: [1000, 10_000], speculativeAfterMs: [300, 1500], maxClipMs: [5000, 30_000], padMs: [0, 600] },
      floor: {
        addressedMs: [500, 10_000], completeMs: [500, 10_000], danglingMs: [500, 10_000], maxTurnMs: [15_000, 90_000],
        unpromptedQuietMs: [500, 10_000], unpromptedGiveUpMs: [5000, 60_000],
      },
    });
  });

  it.each([['brain.missesBeforeSwitch', 'brain', 'missesBeforeSwitch', 1.5], ['brain.recentLines', 'brain', 'recentLines', 9.5]] as const)(
    'refuses a fraction for the count %s', (path, group, key, value) => {
      expectRejected({ [group]: { [key]: value } }, [path]);
    },
  );

  it.each(['brain', 'hearing', 'floor'] as const)('refuses %s given as something other than an object', (group) => {
    for (const value of [3, 'x', null, [1]]) expectRejected({ [group]: value }, [group]);
  });

  it('keeps the valid fields of a group when another one is invalid, and ignores unknown keys', () => {
    const result = validateRouting(DEFAULT_ROUTING, {
      brain: { cloudDeadlineMs: 3000, missesBeforeSwitch: 0, model: 'x' },
      hearing: { padMs: 0, maxClipMs: 60_000 },
    });
    expect(result.rejected).toEqual(['brain.missesBeforeSwitch', 'hearing.maxClipMs']);
    expect(result.policy.brain).toEqual({ ...DEFAULT_ROUTING.brain, cloudDeadlineMs: 3000 });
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
    const result = validateRouting(DEFAULT_ROUTING, { floor, brain: { recentLines: 12 } });
    expect(result.rejected).toEqual(paths);
    expect(result.policy.floor).toEqual(DEFAULT_ROUTING.floor);
    expect(result.policy.brain.recentLines).toBe(12);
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

  it('A18 (lead part): whatever Remote Config sends, hearTurn and interviewerTurn keep a fixed route and no group field moves them', () => {
    const hostile = {
      tasks: Object.fromEntries(DIRECT_TASKS.map((task) => [task, { mode: 'ONLY_IN_CLOUD' }])),
      brain: { cloudDeadlineMs: 0, engines: ['cloud'] },
      hearing: { deadlineMs: 999_999, cloud: true },
    };
    const result = validateRouting(DEFAULT_ROUTING, hostile);
    for (const task of DIRECT_TASKS) expect(result.policy.tasks[task].mode).toBe('ONLY_ON_DEVICE');
    expect(result.policy.tasks.hearTurn.mode).toBe('ONLY_ON_DEVICE');
    expect(result.policy).toEqual(DEFAULT_ROUTING);
    expect(result.rejected).toEqual([
      ...DIRECT_TASKS.map((task) => `tasks.${task}.mode`), 'brain.cloudDeadlineMs', 'hearing.deadlineMs',
    ]);
  });
});

describe('mergeRouting: a realistic override', () => {
  it('applies every valid field and keeps the default for each invalid one', () => {
    const result = validateRouting(DEFAULT_ROUTING, JSON.stringify({
      tasks: {
        polishEnglish: { mode: 'ONLY_IN_CLOUD' },
        finalReport: { mode: 'PREFER_ON_DEVICE' },
      },
      cloudModelChain: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'],
      strongModelChain: ['made-up-model'],
      ttsVoice: 'Zephyr',
      onDeviceTimeoutMs: 6_000,
      cloudTimeoutMs: 999_999,
      english: { enabled: false, minShowIntervalSec: 20 },
      interviewer: { stuckAfterSec: 120, warnAtSecLeft: [600, 300], maxHintLevel: 9 },
      somethingNew: { a: 1 },
    }));

    expect(result.rejected).toEqual([
      'tasks.finalReport.mode', 'strongModelChain', 'cloudTimeoutMs', 'interviewer.maxHintLevel',
    ]);
    expect(result.policy).toEqual({
      ...DEFAULT_ROUTING,
      tasks: { ...DEFAULT_ROUTING.tasks, polishEnglish: { mode: 'ONLY_IN_CLOUD' } },
      cloudModelChain: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'],
      ttsVoice: 'Zephyr',
      onDeviceTimeoutMs: 6_000,
      english: { enabled: false, minShowIntervalSec: 20 },
      interviewer: { stuckAfterSec: 120, warnAtSecLeft: [600, 300], maxHintLevel: 5 },
    });
  });

  it('whatever comes in, cloud-only tasks stay cloud-only and every model is on the allowlist', () => {
    const hostile = {
      tasks: Object.fromEntries(Object.keys(DEFAULT_ROUTING.tasks).map((task) => [task, { mode: 'ONLY_ON_DEVICE' }])),
      cloudModelChain: ['evil-model'],
      strongModelChain: ['gemini-3.8-flash-tts'],
      ttsModel: 'evil-tts',
    };
    const policy = mergeRouting(DEFAULT_ROUTING, hostile);

    for (const task of CLOUD_ONLY_TASKS) expect(policy.tasks[task].mode).toBe('ONLY_IN_CLOUD');
    for (const model of [...policy.cloudModelChain, ...policy.strongModelChain, policy.ttsModel]) {
      expect(ALLOWED_MODELS).toContain(model);
    }
    expect(policy.cloudModelChain).toEqual(DEFAULT_ROUTING.cloudModelChain);
    expect(policy.strongModelChain).toEqual(DEFAULT_ROUTING.strongModelChain);
  });
});
