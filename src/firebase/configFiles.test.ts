// The deployable Firebase files at the repository root, checked against the code they must match.

import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING, DIMENSIONS, REMOTE_CONFIG_KEY } from '@/contracts';
import { FIREBASE_CONFIG, PLACEHOLDER_SITE_KEY, resolveAppCheck } from './config';
import { validateRouting } from './routing';
import { SUMMARY_FIELDS, SUMMARY_LIMITS } from './summary';

const root = (file: string): URL => new URL(`../../${file}`, import.meta.url);
const text = (file: string): string => readFileSync(root(file), 'utf8');
const json = <T>(file: string): T => JSON.parse(text(file)) as T;

interface HeaderRule { source: string; headers: { key: string; value: string }[] }
interface FirebaseJson {
  firestore: { rules: string; indexes: string };
  remoteconfig: { template: string };
  hosting: {
    public: string;
    ignore: string[];
    rewrites: { source: string; destination: string }[];
    headers: HeaderRule[];
  };
}

describe('web config', () => {
  it('matches firebase-web-config.json', () => {
    const published = json<Record<string, string>>('firebase-web-config.json');
    for (const [key, value] of Object.entries(FIREBASE_CONFIG)) expect(published[key], key).toBe(value);
  });

  it('.firebaserc points the CLI at the same project', () => {
    expect(json<{ projects: { default: string } }>('.firebaserc').projects.default).toBe(FIREBASE_CONFIG.projectId);
  });
});

describe('resolveAppCheck', () => {
  it('uses the registered debug token in development', () => {
    expect(resolveAppCheck({ dev: true, debugToken: ' abc-123 ', siteKey: undefined }))
      .toEqual({ debugToken: 'abc-123', siteKey: PLACEHOLDER_SITE_KEY });
  });

  it.each([undefined, '', '   ', 42, null])('lets the SDK generate a token in development when none is set (%j)', (debugToken) => {
    expect(resolveAppCheck({ dev: true, debugToken, siteKey: undefined }).debugToken).toBe(true);
  });

  it('never enables debug mode outside development, even if a token is somehow present', () => {
    expect(resolveAppCheck({ dev: false, debugToken: 'abc-123', siteKey: '6Lkey' }))
      .toEqual({ debugToken: null, siteKey: '6Lkey' });
  });

  it('falls back to the placeholder site key', () => {
    expect(resolveAppCheck({ dev: false, debugToken: undefined, siteKey: '' }).siteKey).toBe('debug-only-placeholder');
  });
});

describe('firebase.json', () => {
  const config = json<FirebaseJson>('firebase.json');
  const { hosting } = config;
  const cacheControl = (source: string): string | undefined =>
    hosting.headers.find((rule) => rule.source === source)?.headers.find((h) => h.key === 'Cache-Control')?.value;

  it('serves the Vite build', () => {
    expect(hosting.public).toBe('dist');
  });

  it('rewrites app routes to index.html, but not missing assets', () => {
    // A missing hashed file must be a 404, not index.html served (and cached) as JavaScript.
    expect(hosting.rewrites).toEqual([{ source: '!/@(assets|pyodide)/**', destination: '/index.html' }]);
  });

  it('caches hashed assets and the Python runtime for a year, immutable', () => {
    for (const source of ['/assets/**', '/pyodide/**']) {
      expect(cacheControl(source)).toBe('public, max-age=31536000, immutable');
    }
  });

  it('never caches index.html: the catch-all rule says no-cache and comes before the long-cache rules', () => {
    expect(cacheControl('**')).toBe('no-cache');
    // Later rules win for the same header, so the specific folders must come after the catch-all.
    const order = hosting.headers.map((rule) => rule.source);
    expect(order.indexOf('**')).toBe(0);
    expect(order.indexOf('/assets/**')).toBeGreaterThan(0);
    expect(order.indexOf('/pyodide/**')).toBeGreaterThan(0);
  });

  it('does not let a "not found" answer be cached: the 404 rule comes last', () => {
    // Hosting matches the headers of a 404 response against 404.html (its documented behaviour).
    expect(cacheControl('404.html')).toBe('no-cache');
    expect(hosting.headers.at(-1)?.source).toBe('404.html');
  });

  it('sets no cross-origin isolation headers (they break App Check\'s reCAPTCHA and the sign-in popup)', () => {
    const keys = hosting.headers.flatMap((rule) => rule.headers.map((h) => h.key.toLowerCase()));
    for (const banned of ['cross-origin-opener-policy', 'cross-origin-embedder-policy', 'cross-origin-resource-policy']) {
      expect(keys).not.toContain(banned);
    }
    expect(text('firebase.json')).not.toMatch(/cross-origin/i);
  });

  it('points at rules, indexes and a Remote Config template that exist', () => {
    expect(config.firestore).toEqual({ rules: 'firestore.rules', indexes: 'firestore.indexes.json' });
    expect(config.remoteconfig.template).toBe('remoteconfig.template.json');
    for (const file of ['firestore.rules', 'firestore.indexes.json', 'remoteconfig.template.json']) {
      expect(existsSync(root(file)), file).toBe(true);
    }
    expect(json<{ indexes: unknown[] }>('firestore.indexes.json').indexes).toEqual([]);
  });

  it('does not upload env files or dependencies', () => {
    expect(hosting.ignore).toEqual(expect.arrayContaining(['**/.*', '**/node_modules/**']));
  });

  it('does not upload source maps: the build writes them next to every bundle, for local debugging only', () => {
    expect(hosting.ignore).toContain('**/*.map');
    // The pattern has to reach maps at any depth (dist/assets/x.js.map), not only at the top.
    expect(hosting.ignore.some((pattern) => pattern === '*.map')).toBe(false);
  });
});

describe('remoteconfig.template.json', () => {
  interface Template {
    parameters: Record<string, { defaultValue: { value: string }; description: string; valueType: string }>;
  }
  const parameter = json<Template>('remoteconfig.template.json').parameters[REMOTE_CONFIG_KEY];

  it('defines routing_policy as a JSON parameter', () => {
    expect(parameter?.valueType).toBe('JSON');
    // The Remote Config API refuses longer descriptions.
    expect(parameter?.description.length).toBeLessThanOrEqual(256);
  });

  it('holds exactly the bundled default policy', () => {
    expect(JSON.parse(parameter?.defaultValue.value ?? 'null')).toEqual(DEFAULT_ROUTING);
  });

  it('passes the app\'s own validation without a single refused field', () => {
    const result = validateRouting(DEFAULT_ROUTING, parameter?.defaultValue.value);
    expect(result.rejected).toEqual([]);
    expect(result.policy).toEqual(DEFAULT_ROUTING);
  });
});

describe('firestore.rules', () => {
  const rules = text('firestore.rules');
  const code = rules.split('\n').filter((line) => !line.trim().startsWith('//')).join('\n');
  /** The key lists of every hasOnly()/hasAll() in the rules. */
  const keyLists = [...code.matchAll(/has(Only|All)\(\[([^\]]*)\]\)/g)].map((match) => ({
    kind: match[1],
    keys: (match[2] ?? '').split(',').map((key) => key.trim().replace(/'/g, '')).sort(),
  }));
  const listsEqualTo = (keys: readonly string[]) =>
    keyLists.filter((list) => list.keys.join() === [...keys].sort().join()).map((list) => list.kind).sort();

  it('allows a session document exactly the SessionSummary fields: required, and nothing more', () => {
    expect(listsEqualTo(SUMMARY_FIELDS)).toEqual(['All', 'Only']);
  });

  it('requires exactly the five score dimensions', () => {
    expect(listsEqualTo(DIMENSIONS)).toEqual(['All', 'Only']);
  });

  it('closes the hybrid map and the user profile the same way', () => {
    expect(listsEqualTo(['onDevice', 'cloud', 'avgOnDeviceMs'])).toEqual(['All', 'Only']);
    expect(listsEqualTo(['anonymous', 'updatedAt'])).toEqual(['All', 'Only']);
    // Every closed list is one of the four above: there is no fifth shape.
    expect(keyLists).toHaveLength(8);
  });

  it('has no place for a transcript or code', () => {
    const documentKeys = new Set<string>(SUMMARY_FIELDS);
    for (const field of ['lines', 'transcript', 'code', 'versions', 'tips', 'reportInput', 'report', 'solutions']) {
      expect(documentKeys.has(field), field).toBe(false);
    }
    // No free-text field beyond the two short identifiers and the title. (`scores.code` is the
    // 1-4 score of the Code dimension, an int, not the candidate's code.)
    const strings = [...code.matchAll(/data\.(\w+) is string/g)].map((match) => match[1]).sort();
    expect(strings).toEqual(['id', 'problemId', 'problemTitle']);
    expect(code).toContain('isScore(scores.code)');
  });

  it('uses the same limits as the client-side check', () => {
    const L = SUMMARY_LIMITS;
    expect(code).toContain(`data.id.size() <= ${L.idLength}`);
    expect(code).toContain(`data.problemId.size() <= ${L.idLength}`);
    expect(code).toContain(`data.problemTitle.size() <= ${L.titleLength}`);
    expect(code).toContain(`data.startedAt <= ${L.maxStartedAt}`);
    expect(code).toContain(`data.durationSec <= ${L.maxDurationSec}`);
    expect(code).toContain(`isCount(data.hintsUsed, ${L.maxHints})`);
    expect(code).toContain(`isCount(hybrid.onDevice, ${L.maxCalls})`);
    expect(code).toContain(`isCount(hybrid.cloud, ${L.maxCalls})`);
    expect(code).toContain(`hybrid.avgOnDeviceMs <= ${L.maxAvgMs}`);
    expect(code).toMatch(/isScore\(value\) \{\s*return value is int && value >= 1 && value <= 4;/);
  });

  it('grants access only to the owner of the path', () => {
    const allows = [...code.matchAll(/allow [^:]+:\s*if\s+([^;]+);/g)].map((match) => (match[1] ?? '').trim());
    expect(allows.length).toBeGreaterThanOrEqual(6);
    for (const condition of allows) {
      expect(condition === 'false' || condition.startsWith('isOwner(uid)'), condition).toBe(true);
    }
    expect(code).toMatch(/function isOwner\(uid\) \{\s*return request\.auth != null && request\.auth\.uid == uid;/);
    expect(code).not.toMatch(/if\s+true/);
  });

  it('validates every write of a session and of the profile', () => {
    expect(code).toMatch(/allow create: if isOwner\(uid\) && validSummary\(request\.resource\.data, sessionId\);/);
    expect(code).toMatch(/allow update: if isOwner\(uid\)\s+&& validSummary\(request\.resource\.data, sessionId\)/);
    expect(code).toMatch(/allow create, update: if isOwner\(uid\) && validProfile\(request\.resource\.data\);/);
  });

  it('has balanced braces and brackets', () => {
    for (const [open, close] of [['{', '}'], ['(', ')'], ['[', ']']] as const) {
      expect(code.split(open).length, `${open}${close}`).toBe(code.split(close).length);
    }
  });
});
