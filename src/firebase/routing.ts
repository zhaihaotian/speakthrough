// Validates the Remote Config parameter `routing_policy` against the bundled defaults.
// No Firebase import here: this is plain data in, plain data out.
//
// The remote value has the shape of RoutingPolicy (any subset of it). Each field is checked on
// its own; a field that fails keeps its default and the rest still applies. Remote Config can set a
// cloud task's one model (from ALLOWED_MODELS), timeouts and thresholds. Where a task runs is code:
// keys this app does not read (an older value's `tasks`, model chains, `deviceBrain`, `brain`) are
// ignored, so a value published earlier cannot bring a second engine or model back.

import { ALLOWED_MODELS } from '@/contracts';
import type { CloudTaskName, RoutingPolicy } from '@/contracts';

/** Inclusive [min, max] for every number Remote Config may set. */
export const ROUTING_LIMITS = {
  onDeviceTimeoutMs: [1_000, 60_000],
  cloudTimeoutMs: [2_000, 120_000],
  strongTimeoutMs: [5_000, 300_000],
  minShowIntervalSec: [0, 600],
  stuckAfterSec: [15, 900],
  warnAtSecLeft: [30, 3_600],
  maxHintLevel: [1, 5],
} as const;

/** Inclusive [min, max] for the hearing and floor groups. The floor keeps an order rule on top (see FLOOR_ORDER). */
export const ROUTING_GROUP_LIMITS = {
  hearing: {
    deadlineMs: [1_000, 10_000],
    maxClipMs: [5_000, 30_000],
    padMs: [0, 600],
  },
  floor: {
    addressedMs: [500, 10_000],
    completeMs: [500, 10_000],
    danglingMs: [500, 10_000],
    maxTurnMs: [15_000, 90_000],
    unpromptedQuietMs: [500, 10_000],
    unpromptedGiveUpMs: [5_000, 60_000],
  },
} as const satisfies { [G in 'hearing' | 'floor']: Record<keyof RoutingPolicy[G], readonly [number, number]> };

/**
 * Floor values that must not decrease from left to right once merged: a turn addressed to the
 * interviewer never waits longer than a complete sentence, which never waits longer than a
 * dangling one; an unprompted line gives up only after the quiet it waits for.
 * `maxTurnMs` is left out: its range (15 s and up) already puts it after every pause (10 s at most).
 */
const FLOOR_ORDER: readonly (readonly (keyof RoutingPolicy['floor'])[])[] = [
  ['addressedMs', 'completeMs', 'danglingMs'],
  ['unpromptedQuietMs', 'unpromptedGiveUpMs'],
];

const MAX_WARNINGS = 5;
const VOICE_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;

export interface RoutingValidation {
  policy: RoutingPolicy;
  /** Paths of remote fields that were present but not accepted, e.g. 'models.reviewCode'. */
  rejected: string[];
}

type Dict = Record<string, unknown>;

function isDict(value: unknown): value is Dict {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function has(obj: Dict, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function inRange(value: unknown, [min, max]: readonly [number, number]): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

/** The voice task takes a voice model; every other cloud task a text model. One name, never a list. */
function isAllowedModel(task: CloudTaskName, value: unknown): value is string {
  const allowed = task === 'speak' ? ALLOWED_MODELS.voice : ALLOWED_MODELS.text;
  return typeof value === 'string' && allowed.includes(value);
}

function validWarnings(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length > MAX_WARNINGS) return null;
  const marks: number[] = [];
  for (const mark of value) {
    if (!inRange(mark, ROUTING_LIMITS.warnAtSecLeft)) return null;
    if (!marks.includes(mark)) marks.push(mark);
  }
  // The policy walks the checkpoints from the earliest (most time left) to the latest.
  return marks.sort((a, b) => b - a);
}

function parseRemote(remote: unknown): { value: Dict | null; bad: boolean } {
  if (remote === undefined || remote === null) return { value: null, bad: false };
  let value: unknown = remote;
  if (typeof remote === 'string') {
    // Remote Config returns '' for a parameter that has no value: nothing to merge.
    if (remote.trim() === '') return { value: null, bad: false };
    try {
      value = JSON.parse(remote);
    } catch {
      return { value: null, bad: true };
    }
  }
  return isDict(value) ? { value, bad: false } : { value: null, bad: true };
}

/**
 * Merges the remote value into a copy of `defaults`, field by field, and reports what it refused.
 * `remote` is the raw Remote Config string (JSON) or an already parsed object.
 */
export function validateRouting(defaults: RoutingPolicy, remote: unknown): RoutingValidation {
  const policy = structuredClone(defaults);
  const rejected: string[] = [];
  const parsed = parseRemote(remote);
  if (parsed.bad) rejected.push('(root)');
  const root = parsed.value;
  if (!root) return { policy, rejected };

  /** Runs `apply` when `key` is present; a false return marks the field as rejected. */
  const field = (obj: Dict, key: string, path: string, apply: (value: unknown) => boolean): void => {
    if (has(obj, key) && !apply(obj[key])) rejected.push(path);
  };
  const number = (
    obj: Dict, key: string, path: string, range: readonly [number, number], set: (value: number) => void,
  ): void => field(obj, key, path, (value) => {
    if (!inRange(value, range)) return false;
    set(value);
    return true;
  });

  field(root, 'models', 'models', (models) => {
    if (!isDict(models)) return false;
    // Only the cloud tasks the app knows; anything else in the remote object is ignored.
    for (const task of Object.keys(defaults.models) as CloudTaskName[]) {
      field(models, task, `models.${task}`, (value) => {
        if (!isAllowedModel(task, value)) return false;
        policy.models[task] = value;
        return true;
      });
    }
    return true;
  });

  field(root, 'ttsVoice', 'ttsVoice', (value) => {
    if (typeof value !== 'string' || !VOICE_NAME.test(value)) return false;
    policy.ttsVoice = value;
    return true;
  });

  for (const key of ['onDeviceTimeoutMs', 'cloudTimeoutMs', 'strongTimeoutMs'] as const) {
    number(root, key, key, ROUTING_LIMITS[key], (value) => { policy[key] = value; });
  }

  field(root, 'english', 'english', (english) => {
    if (!isDict(english)) return false;
    field(english, 'enabled', 'english.enabled', (value) => {
      if (typeof value !== 'boolean') return false;
      policy.english.enabled = value;
      return true;
    });
    number(english, 'minShowIntervalSec', 'english.minShowIntervalSec', ROUTING_LIMITS.minShowIntervalSec,
      (value) => { policy.english.minShowIntervalSec = value; });
    return true;
  });

  field(root, 'interviewer', 'interviewer', (interviewer) => {
    if (!isDict(interviewer)) return false;
    number(interviewer, 'stuckAfterSec', 'interviewer.stuckAfterSec', ROUTING_LIMITS.stuckAfterSec,
      (value) => { policy.interviewer.stuckAfterSec = value; });
    field(interviewer, 'warnAtSecLeft', 'interviewer.warnAtSecLeft', (value) => {
      const marks = validWarnings(value);
      if (!marks) return false;
      policy.interviewer.warnAtSecLeft = marks;
      return true;
    });
    field(interviewer, 'maxHintLevel', 'interviewer.maxHintLevel', (value) => {
      if (!inRange(value, ROUTING_LIMITS.maxHintLevel) || !Number.isInteger(value)) return false;
      policy.interviewer.maxHintLevel = value;
      return true;
    });
    return true;
  });

  validateGroups(root, policy, defaults, rejected, field, number);

  return { policy, rejected };
}

type FieldFn = (obj: Dict, key: string, path: string, apply: (value: unknown) => boolean) => void;
type NumberFn = (
  obj: Dict, key: string, path: string, range: readonly [number, number], set: (value: number) => void,
) => void;

/** The hearing and floor groups: each field on its own, then the floor's order rule over the merged values. */
function validateGroups(
  root: Dict, policy: RoutingPolicy, defaults: RoutingPolicy, rejected: string[], field: FieldFn, number: NumberFn,
): void {
  const applied: string[] = [];
  for (const group of ['hearing', 'floor'] as const) {
    const limits: Record<string, readonly [number, number]> = ROUTING_GROUP_LIMITS[group];
    const target = policy[group] as unknown as Record<string, number>;
    field(root, group, group, (value) => {
      if (!isDict(value)) return false;
      for (const [key, range] of Object.entries(limits)) {
        const path = `${group}.${key}`;
        number(value, key, path, range, (n) => { target[key] = n; applied.push(path); });
      }
      return true;
    });
  }

  const floor = policy.floor;
  for (const chain of FLOOR_ORDER) {
    const broken = chain.some((key, i) => i > 0 && floor[chain[i - 1]!] > floor[key]);
    if (!broken) continue;
    // An out-of-order chain would close turns in the wrong order: refuse the remote values of that
    // chain only and keep its bundled values, which are in order. Other floor values still apply.
    for (const key of chain) {
      const path = `floor.${key}`;
      if (!applied.includes(path)) continue;
      floor[key] = defaults.floor[key];
      rejected.push(path);
    }
  }
}

/** The effective policy: `defaults` with every valid remote field applied. Always a fresh object. */
export function mergeRouting(defaults: RoutingPolicy, remoteJson: unknown): RoutingPolicy {
  return validateRouting(defaults, remoteJson).policy;
}
