// Checks the browser path of the code runner for real: headless system Chrome, the runner's own
// Vite server on port 5181, Pyodide in a module worker.
//
//   node e2e/runner/check.mjs          dev server (the worker as Vite serves it during development)
//   node e2e/runner/check.mjs build    production build of the test page, served with `vite preview`
//   node e2e/runner/check.mjs both
//
// Prints timings and exits non-zero when something is wrong. Takes about half a minute per mode,
// most of it waiting for real timeouts (2 x 4 s for an endless loop, 10 s for the large test).
// RUNNER_CHECK_TMP=<dir> chooses where the Vite cache and the production build are written
// (default: the system temp dir). Both are removed afterwards.

import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { build, createServer, preview } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const PORT = 5181;
const HOST = '127.0.0.1';
const scratch = process.env.RUNNER_CHECK_TMP ?? os.tmpdir();

const failures = [];
function check(condition, message) {
  if (condition) return;
  failures.push(message);
  console.log(`  FAIL  ${message}`);
}

/** Chrome reports the end of a terminated worker a moment later, so wait for the count instead of sampling it. */
async function workerCount(page, wanted) {
  const deadline = Date.now() + 5000;
  while (page.workers().length !== wanted && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
  return page.workers().length === wanted;
}

async function startDev() {
  // Its own cache directory and no dependency pre-bundling (the test page uses no npm package in
  // the browser): the dev servers of other people working in this tree share node_modules/.vite.
  const cacheDir = mkdtempSync(path.join(scratch, 'speakthrough-runner-vite-'));
  const server = await createServer({
    configFile: path.join(root, 'vite.config.ts'),
    root,
    cacheDir,
    logLevel: 'error',
    optimizeDeps: { noDiscovery: true, include: [] },
    // No file watching and no hot reload: an edit elsewhere in the tree must not reload the page mid-check.
    server: { host: HOST, port: PORT, strictPort: true, hmr: false, watch: null },
  });
  await server.listen();
  return {
    url: `http://${HOST}:${PORT}/e2e/runner/index.html`,
    close: async () => {
      await server.close();
      rmSync(cacheDir, { recursive: true, force: true });
    },
  };
}

async function startBuilt() {
  const outDir = mkdtempSync(path.join(scratch, 'speakthrough-runner-dist-'));
  const shared = {
    configFile: false,
    envFile: false,
    root: here,
    logLevel: 'error',
    publicDir: path.join(root, 'public'),
    resolve: { alias: { '@': path.join(root, 'src') } },
    worker: { format: 'es' },
    build: { outDir, emptyOutDir: true, target: 'es2023' },
  };
  await build(shared);
  const server = await preview({ ...shared, preview: { host: HOST, port: PORT, strictPort: true } });
  return {
    url: `http://${HOST}:${PORT}/index.html`,
    close: async () => {
      await new Promise((resolve) => server.httpServer.close(resolve));
      rmSync(outDir, { recursive: true, force: true });
    },
  };
}

async function exercise(mode, url) {
  console.log(`\n== ${mode}: ${url}`);
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const problems = [];
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    page.on('pageerror', (err) => problems.push(`page error: ${err.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(`console error: ${message.text()} (${message.location().url})`);
    });
    const call = (fn, ...args) => page.evaluate(([name, rest]) => window.runnerCheck[name](...rest), [fn, args]);

    await page.goto(url);
    await page.waitForFunction(() => 'runnerCheck' in window);
    check(await call('status') === 'idle', 'status is idle before preload');

    const cold = await call('preload');
    console.log(`  cold load (empty HTTP cache): ${cold.ms} ms`);
    check(await call('status') === 'ready', `status is ready after preload (was ${await call('status')}, ${await call('loadError')})`);
    const workers = page.workers();
    check(await workerCount(page, 1), `exactly one worker is running (found ${workers.length})`);
    if (workers[0]) {
      const origin = new URL(url).origin;
      check(workers[0].url().startsWith(origin), `the worker comes from the app's own origin (${workers[0].url()})`);
    }

    const first = await call('run', 'full', ['""', 's = "abcabc"', '"abc']);
    const second = await call('run', 'full', ['""']);
    console.log(`  Run, first after load: ${first.ms} ms; warm Run: ${second.ms} ms (examples + custom inputs)`);
    check(first.value.fatal === null, `Run has no fatal error (${first.value.fatal})`);
    check(JSON.stringify(first.value.cases.map((item) => item.output)) === '["5","1","0","3",null]',
      `Run outputs are 5, 1, 0, 3 and an input error (got ${JSON.stringify(first.value.cases.map((item) => item.output))})`);
    check(String(first.value.cases[4]?.error).includes('Could not read that input'), 'the malformed input is explained');

    const full = await call('judge', 'full');
    const large = full.value.tests.find((test) => test.kind === 'large');
    console.log(`  judge CODE_FULL: ${full.value.passed}/${full.value.total} in ${full.ms} ms; large test ${large?.ms} ms vs reference ${large?.refMs} ms`);
    check(full.value.allPassed && full.value.passed === 12 && !full.value.tooSlow, 'CODE_FULL passes 12/12 and is not too slow');

    const buggy = await call('judge', 'buggy');
    const fail = buggy.value.shortestFail;
    console.log(`  judge CODE_BUGGY: ${buggy.value.passed}/${buggy.value.total}; shortest failing input ${fail?.label}: expected ${fail?.expected}, got ${fail?.got}`);
    check(!buggy.value.allPassed && String(fail?.label).includes('abba') && fail?.expected === '2' && fail?.got === '3',
      'CODE_BUGGY fails on "abba": expected 2, got 3');

    const validated = await call('validate');
    check(validated.value.ok === true, 'the bank problem validates');

    await context.setOffline(true);
    const offline = await call('run', 'full', ['"offline"']);
    const offlineJudge = await call('judge', 'full');
    await context.setOffline(false);
    console.log(`  offline: Run ${offline.ms} ms, judge ${offlineJudge.ms} ms`);
    check(offline.value.cases.length === 3 && offline.value.cases.every((item) => item.error === null), 'Run works offline once Python is loaded');
    check(offlineJudge.value.allPassed, 'the judge works offline once Python is loaded');

    const hang = await call('run', 'hangs', ['"a"']);
    const restart = await call('waitFor', 'ready');
    console.log(`  endless loop: Run returned after ${hang.ms} ms; fresh worker ready ${restart} ms later`);
    check(hang.value.timedOut === true, 'an endless loop is reported as timed out');
    check(JSON.stringify(hang.value.cases.map((item) => item.error)) === JSON.stringify([
      'Timed out after 4 s', 'Timed out after 4 s', 'Not run: two cases did not finish, so the rest were skipped.',
    ]), `two timeouts, then the rest not run (got ${JSON.stringify(hang.value.cases.map((item) => item.error))})`);
    const after = await call('run', 'full', []);
    check(after.value.cases.length === 2 && after.value.cases.every((item) => item.ok), 'Run works again after the worker was replaced');
    check(await workerCount(page, 1), `one worker is left after the restarts (found ${page.workers().length})`);

    const brute = await call('judge', 'brute');
    const slow = brute.value.tests.find((test) => test.kind === 'large');
    console.log(`  judge CODE_BRUTE: ${brute.value.passed}/${brute.value.total} in ${brute.ms} ms; large test ok=${slow?.ok} tooSlow=${slow?.tooSlow} got=${slow?.got}`);
    check(brute.value.allPassed && brute.value.tooSlow && slow?.got === null, 'CODE_BRUTE passes everything else and is too slow');

    // Same browser profile, new page: Pyodide now comes from the HTTP cache.
    const again = await context.newPage();
    await again.goto(url);
    await again.waitForFunction(() => 'runnerCheck' in window);
    const warm = await again.evaluate(() => window.runnerCheck.preload());
    console.log(`  load on a second page (warm HTTP cache): ${warm.ms} ms`);
    await again.close();

    await call('dispose');
    check(await call('status') === 'idle', 'status is idle after dispose');
    check(await workerCount(page, 0), `no worker is left after dispose (found ${page.workers().length})`);
    for (const problem of problems) check(false, problem);
  } finally {
    await browser.close();
  }
}

const wanted = process.argv[2] ?? 'dev';
const modes = wanted === 'both' ? ['dev', 'build'] : [wanted];
for (const mode of modes) {
  if (mode !== 'dev' && mode !== 'build') {
    console.error(`unknown mode: ${mode} (use dev, build or both)`);
    process.exit(2);
  }
  const server = mode === 'dev' ? await startDev() : await startBuilt();
  try {
    await exercise(mode, server.url);
  } finally {
    await server.close();
  }
}

console.log(failures.length === 0 ? '\nAll browser checks passed.' : `\n${failures.length} browser check(s) failed.`);
process.exit(failures.length === 0 ? 0 : 1);
