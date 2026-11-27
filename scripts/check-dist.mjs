#!/usr/bin/env node
// Build guard, run by `npm run build` after `vite build`: fails when the App Check debug token
// ended up anywhere in dist/ (bundles, source maps, copied assets), or when the end-to-end test
// hook (e2e/app/hook.ts, development builds only) did.
//
// The token lets a client skip App Check attestation, so it must stay on the developer's machine.
// It is read from the gitignored env files next to package.json (and from the environment, for
// CI), compared byte for byte against every file in dist/, and never printed.
//
// Usage: node scripts/check-dist.mjs [--root <project dir>] [--dist <build dir>]
// Exit codes: 0 clean, 1 token found or dist/ missing, 2 bad usage or unreadable files.

import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const TOKEN_KEY = /APPCHECK_DEBUG_TOKEN$/;
const SITE_KEY = 'VITE_RECAPTCHA_ENTERPRISE_KEY';
// Shorter values ("true", "1") are switches, not tokens, and would match half the bundle.
const MIN_TOKEN_LENGTH = 8;
const CHUNK_BYTES = 1 << 20;
// The e2e hook's page handle: a production build must not carry the scripted test models.
const DEV_ONLY_MARKERS = ['__e2eModel'];

function parseArgs(argv) {
  const options = { root: process.cwd(), dist: null };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if ((flag === '--root' || flag === '--dist') && argv[i + 1]) {
      options[flag.slice(2)] = path.resolve(argv[i + 1]);
      i += 1;
    } else {
      throw new Error(`unknown or incomplete argument: ${flag}`);
    }
  }
  options.dist ??= path.join(options.root, 'dist');
  return options;
}

/** KEY=VALUE pairs of a dotenv file; quotes and an `export ` prefix are tolerated. */
function parseEnv(text) {
  const pairs = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    const quoted = /^(["'`])(.*)\1$/.exec(value);
    if (quoted) value = quoted[2];
    else value = value.replace(/\s+#.*$/, '');
    pairs.push([match[1], value]);
  }
  return pairs;
}

/** The files a production build reads its environment from (Vite's rules), besides the shell. */
const PRODUCTION_ENV_FILES = new Set(['.env', '.env.local', '.env.production', '.env.production.local']);

/**
 * Everything the env files and the shell define, as [key, value, source] entries. Every `.env*`
 * file is read, whatever mode it belongs to: a token is a leak no matter which file named it.
 */
function readEnvironment(root) {
  const entries = [];
  for (const name of readdirSync(root)) {
    if (name !== '.env' && !name.startsWith('.env.')) continue;
    const file = path.join(root, name);
    if (!statSync(file).isFile()) continue;
    for (const [key, value] of parseEnv(readFileSync(file, 'utf8'))) entries.push([key, value, name]);
  }
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) entries.push([key, value, 'shell']);
  }
  return entries;
}

/** Every regular file under `dir`. Symbolic links are followed (a linked folder ships too), once each. */
function listFiles(dir, seen = new Set()) {
  const real = realpathSync(dir);
  if (seen.has(real)) return [];
  seen.add(real);
  const files = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    let stats;
    try {
      stats = statSync(full);
    } catch {
      continue; // a dangling link: nothing there to ship
    }
    if (stats.isDirectory()) files.push(...listFiles(full, seen));
    else if (stats.isFile()) files.push(full);
  }
  return files;
}

/** True when the file contains any of the needles. Reads in chunks, so large assets are fine. */
function fileContains(file, needles) {
  const longest = Math.max(...needles.map((needle) => needle.length));
  const buffer = Buffer.alloc(CHUNK_BYTES + longest);
  const fd = openSync(file, 'r');
  try {
    let carried = 0;
    for (;;) {
      const read = readSync(fd, buffer, carried, CHUNK_BYTES, null);
      if (read === 0) return false;
      const window = buffer.subarray(0, carried + read);
      if (needles.some((needle) => window.includes(needle))) return true;
      // Keep the tail, so a token split across two chunks is still seen.
      carried = Math.min(longest - 1, window.length);
      buffer.copyWithin(0, window.length - carried, window.length);
    }
  } finally {
    closeSync(fd);
  }
}

function main() {
  const { root, dist } = parseArgs(process.argv.slice(2));
  if (!existsSync(dist) || !statSync(dist).isDirectory()) {
    console.error(`check-dist: FAILED: no build output at ${path.relative(root, dist) || dist}. Run the build first.`);
    return 1;
  }

  const env = readEnvironment(root);
  const tokens = [...new Set(env
    .filter(([key, value]) => TOKEN_KEY.test(key) && value.length >= MIN_TOKEN_LENGTH)
    .map(([, value]) => value))];
  const files = listFiles(dist);

  const hasSiteKey = env.some(([key, value, source]) =>
    key === SITE_KEY && value.trim() !== '' && (source === 'shell' || PRODUCTION_ENV_FILES.has(source)));
  if (!hasSiteKey) {
    console.warn(`check-dist: note: ${SITE_KEY} is not set for production builds. Without it App Check cannot attest and every cloud AI call is refused; set it before deploying to Hosting.`);
  }

  const devOnly = files.filter((file) => fileContains(file, DEV_ONLY_MARKERS.map((text) => Buffer.from(text, 'utf8'))));
  if (devOnly.length > 0) {
    console.error(`check-dist: FAILED: the end-to-end test hook is in ${devOnly.length} file(s) of the build:`);
    for (const file of devOnly) console.error(`  ${path.relative(root, file)}`);
    return 1;
  }

  if (tokens.length === 0) {
    console.log(`check-dist: OK: no App Check debug token is configured on this machine, so there is nothing to look for (${files.length} files in the build).`);
    return 0;
  }

  // The raw bytes, plus the form the token takes inside a JSON string (source maps).
  const needles = [...new Set(tokens.flatMap((token) => [token, JSON.stringify(token).slice(1, -1)]))]
    .map((text) => Buffer.from(text, 'utf8'));
  const leaks = files.filter((file) => fileContains(file, needles));

  if (leaks.length > 0) {
    console.error(`check-dist: FAILED: the App Check debug token is in ${leaks.length} file(s) of the build:`);
    for (const file of leaks) console.error(`  ${path.relative(root, file)}`);
    console.error('Do not deploy this build. The token must only ever be read behind `import.meta.env.DEV`; if it was published, revoke it in the Firebase console (App Check > Manage debug tokens).');
    return 1;
  }

  console.log(`check-dist: OK: scanned ${files.length} files, the App Check debug token is not in the build.`);
  return 0;
}

try {
  process.exitCode = main();
} catch (err) {
  // Only the message: an error object could carry file contents.
  console.error(`check-dist: could not finish: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 2;
}
