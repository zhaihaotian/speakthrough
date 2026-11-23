// Checks the browser path of the code runner for real: headless system Chrome, the runner's own
// Vite server on port 5181, Pyodide in a module worker.
//
//   node e2e/runner/check.mjs          dev server (the worker as Vite serves it during development)
//   node e2e/runner/check.mjs build    production build of the test page, served with `vite preview`
//   node e2e/runner/check.mjs both
//
// Prints timings and exits non-zero when something is wrong. Takes under a minute per mode, most
// of it waiting for real timeouts (3 x 4 s for endless loops, 10 s for the large test).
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

// Pyodide reports an interpreter that died under the code (here: on purpose, by deep recursion)
// with these console lines. They are expected only while that case runs.
const PYODIDE_FATAL = /Pyodide has suffered a fatal error|The cause of the fatal error was|Maximum call stack size exceeded/;
const expected = { fatal: false, seen: 0 };

function watch(page, problems) {
  page.on('pageerror', (err) => problems.push(`page error: ${err.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (expected.fatal && PYODIDE_FATAL.test(message.text())) {
      expected.seen += 1;
      return;
    }
    problems.push(`console error: ${message.text()} (${message.location().url})`);
  });
}

const DEEP_LRU = [
  'from functools import lru_cache',
  'def length_of_longest_substring(s):',
  '    @lru_cache(None)',
  '    def depth(k):',
  '        return 0 if k == 0 else 1 + depth(k - 1)',
  '    return depth(5000) if s == "zzzz" else 4',
].join('\n');
const READS_INPUT = 'def length_of_longest_substring(s):\n    return len(input())\n';

async function open(context, url, problems) {
  const page = await context.newPage();
  if (problems) watch(page, problems);
  await page.goto(url);
  await page.waitForFunction(() => 'runnerCheck' in window);
  const call = (fn, ...args) => page.evaluate(([name, rest]) => window.runnerCheck[name](...rest), [fn, args]);
  return { page, call };
}

async function exercise(mode, url) {
  console.log(`\n== ${mode}: ${url}`);
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const problems = [];
  try {
    const context = await browser.newContext();
    const { page, call } = await open(context, url, problems);
    const origin = new URL(url).origin;
    check(await call('status') === 'idle', 'status is idle before preload');
    check(await call('lastError') === null, 'lastError is null before preload');

    const cold = await call('preload');
    console.log(`  cold load (empty HTTP cache): ${cold.ms} ms`);
    check(await call('status') === 'ready', `status is ready after preload (was ${await call('status')}, ${await call('lastError')})`);
    const spareMs = await call('waitForSpare', 'ready', 60000);
    console.log(`  spare worker ready ${spareMs} ms after the active one`);
    check(spareMs >= 0, `a spare worker loads after the active one (spare is ${await call('spare')})`);
    check(await workerCount(page, 2), `exactly two workers are running: active and spare (found ${page.workers().length})`);
    for (const worker of page.workers()) {
      check(worker.url().startsWith(origin), `the worker comes from the app's own origin (${worker.url()})`);
    }
    check(await call('status') === 'ready', 'loading the spare does not change the status');

    const first = await call('run', 'full', ['""', 's = "abcabc"', '"abc']);
    const second = await call('run', 'full', ['""']);
    console.log(`  Run, first after load: ${first.ms} ms; warm Run: ${second.ms} ms (examples + custom inputs)`);
    check(first.value.fatal === null, `Run has no fatal error (${first.value.fatal})`);
    check(JSON.stringify(first.value.cases.map((item) => item.output)) === '["4","1","0","3",null]',
      `Run outputs are 4, 1, 0, 3 and an input error (got ${JSON.stringify(first.value.cases.map((item) => item.output))})`);
    check(first.value.cases[0]?.input === '"abcbde"' && first.value.cases[0]?.ok === true, 'the first example is "abcbde" and passes');
    check(String(first.value.cases[4]?.error).includes('Could not read that input'), 'the malformed input is explained');

    const full = await call('judge', 'full');
    const large = full.value.tests.find((test) => test.kind === 'large');
    console.log(`  judge CODE_FULL: ${full.value.passed}/${full.value.total} in ${full.ms} ms; large test ${large?.ms} ms vs reference ${large?.refMs} ms`);
    check(full.value.allPassed && full.value.passed === 13 && !full.value.tooSlow, 'CODE_FULL passes 13/13 and is not too slow');

    const buggyRun = await call('run', 'buggy', []);
    check(buggyRun.value.cases.length === 2 && buggyRun.value.cases.every((item) => item.ok), 'CODE_BUGGY passes both visible examples (Run does not give the bug away)');
    const buggy = await call('judge', 'buggy');
    const fail = buggy.value.shortestFail;
    const failing = buggy.value.tests.filter((test) => !test.ok).map((test) => test.label);
    console.log(`  judge CODE_BUGGY: ${buggy.value.passed}/${buggy.value.total}; failing ${failing.join(' ')}; shortest ${fail?.label}: expected ${fail?.expected}, got ${fail?.got}`);
    check(!buggy.value.allPassed && buggy.value.passed === 9 && buggy.value.total === 13, 'CODE_BUGGY passes 9 of 13');
    check(JSON.stringify(failing) === JSON.stringify(['"abba"', '"a b c a"', '"abcbdea"', '"tmmzuxt"']), `the failing labels are in double quotes (${failing.join(' ')})`);
    check(fail?.label === '"abba"' && fail?.expected === '2' && fail?.got === '3', 'CODE_BUGGY fails on "abba": expected 2, got 3');

    const validated = await call('validate');
    check(validated.value.ok === true, 'the bank problem validates');

    const reads = await call('runSource', READS_INPUT, []);
    console.log(`  input(): ${reads.ms} ms; ${JSON.stringify(reads.value.cases[0]?.error?.split('\n')[0])}`);
    check(!reads.value.timedOut && String(reads.value.cases[0]?.error).startsWith('EOFError'), 'input() ends at once with an EOFError');

    // Recursion through @lru_cache overflows the browser stack long before Python's own limit and
    // takes the interpreter down: the case must say why, and the spare must carry on at once.
    expected.seen = 0;
    expected.fatal = true;
    const deep = await call('runSource', DEEP_LRU, ['"x"']);
    const deepErrors = deep.value.cases.map((item) => item.error?.split('.')[0] ?? null);
    console.log(`  deep @lru_cache recursion: Run returned after ${deep.ms} ms; errors ${JSON.stringify(deepErrors)}; status ${await call('status')}`);
    check(String(deep.value.cases[1]?.error).startsWith('RecursionError: the recursion is too deep for Python in the browser'),
      `a stack overflow is explained as too deep recursion (got ${JSON.stringify(deep.value.cases[1]?.error)})`);
    check(deep.value.cases[0]?.output === '4' && deep.value.cases[2]?.output === '4', 'the cases before and after the crash gave their answers');
    check(deep.ms < 1000, `the spare took over after the crash without a reload (${deep.ms} ms)`);
    check(await call('status') === 'ready', 'the runner is ready after the crash');
    check(await call('waitForSpare', 'ready', 30000) >= 0, 'a spare is ready again after the crash');
    // Console messages from the worker arrive on their own schedule; by now they are in.
    expected.fatal = false;
    console.log(`  (Pyodide's fatal-error console lines during that case: ${expected.seen})`);

    await context.setOffline(true);
    const offline = await call('run', 'full', ['"offline"']);
    const offlineJudge = await call('judge', 'full');
    console.log(`  offline: Run ${offline.ms} ms, judge ${offlineJudge.ms} ms`);
    check(offline.value.cases.length === 3 && offline.value.cases.every((item) => item.error === null), 'Run works offline once Python is loaded');
    check(offlineJudge.value.allPassed, 'the judge works offline once Python is loaded');

    // One kill with no network: the spare must take over, with nothing to download.
    check(await call('spare') === 'ready', `a spare is ready before the offline kill (spare is ${await call('spare')})`);
    const killed = await call('run', 'hangsOnAbba', ['"abba"', '"xyz"']);
    const statusAfterKill = await call('status');
    const afterKill = await call('run', 'full', ['"abba"']);
    console.log(`  offline, one endless loop: Run returned after ${killed.ms} ms (4000 of it the timeout); status then ${statusAfterKill}; next Run ${afterKill.ms} ms`);
    check(JSON.stringify(killed.value.cases.map((item) => item.error)) === JSON.stringify([null, null, 'Timed out after 4 s', null]),
      `offline: the case after the timeout still ran, on the spare (got ${JSON.stringify(killed.value.cases.map((item) => item.error))})`);
    check(killed.value.cases[3]?.output === '3', 'offline: the input after the endless loop gave its answer');
    check(killed.ms < 4000 + 1000, `offline: taking over cost less than a second on top of the 4 s timeout (${killed.ms - 4000} ms)`);
    check(statusAfterKill === 'ready', `offline: the runner is ready right after the kill (was ${statusAfterKill}: ${await call('lastError')})`);
    check(afterKill.value.cases.length === 3 && afterKill.value.cases.every((item) => item.error === null), 'offline: Run works after the kill');
    // Whether a replacement spare can load offline depends on the HTTP cache (the hosted app caches
    // Pyodide for good; this test server does not), so its state here is reported, not checked.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    console.log(`  offline: replacement spare is "${await call('spare')}", workers alive: ${page.workers().length}`);

    await context.setOffline(false);
    const spareBack = await call('waitForSpare', 'ready', 30000);
    console.log(`  back online: a spare was ready again after ${spareBack} ms`);
    check(spareBack >= 0, 'a spare is loaded again once the network is back');
    check(await workerCount(page, 2), `two workers again after the spare came back (found ${page.workers().length})`);

    const hang = await call('run', 'hangs', ['"a"']);
    const restart = await call('waitFor', 'ready');
    console.log(`  endless loop on every input: Run returned after ${hang.ms} ms (8000 of it timeouts); ready ${restart} ms later`);
    check(hang.value.timedOut === true, 'an endless loop is reported as timed out');
    check(JSON.stringify(hang.value.cases.map((item) => item.error)) === JSON.stringify([
      'Timed out after 4 s', 'Timed out after 4 s', 'Not run: two cases did not finish, so the rest were skipped.',
    ]), `two timeouts, then the rest not run (got ${JSON.stringify(hang.value.cases.map((item) => item.error))})`);
    const after = await call('run', 'full', []);
    console.log(`  Run after two kills in a row: ${after.ms} ms`);
    check(after.value.cases.length === 2 && after.value.cases.every((item) => item.ok), 'Run works again after the workers were replaced');
    check(await call('waitForSpare', 'ready', 30000) >= 0, 'a spare is ready again after two kills');
    check(await workerCount(page, 2), `two workers are left after the restarts: active and spare (found ${page.workers().length})`);

    const brute = await call('judge', 'brute');
    const slow = brute.value.tests.find((test) => test.kind === 'large');
    console.log(`  judge CODE_BRUTE: ${brute.value.passed}/${brute.value.total} in ${brute.ms} ms; large test ok=${slow?.ok} tooSlow=${slow?.tooSlow} got=${slow?.got}`);
    check(brute.value.allPassed && brute.value.tooSlow && slow?.got === null, 'CODE_BRUTE passes everything else and is too slow');
    const afterBrute = await call('run', 'full', []);
    console.log(`  Run right after the large test was killed: ${afterBrute.ms} ms`);
    check(afterBrute.value.cases.every((item) => item.ok), 'Run works right after the large test was killed');

    // Same browser profile, new page: Pyodide now comes from the HTTP cache.
    const again = await open(context, url, null);
    const warm = await again.call('preload');
    console.log(`  load on a second page (warm HTTP cache): ${warm.ms} ms`);
    await again.page.close();

    await call('dispose');
    check(await call('status') === 'idle', 'status is idle after dispose');
    check(await workerCount(page, 0), `no worker is left after dispose (found ${page.workers().length})`);
    for (const problem of problems) check(false, problem);

    // A first visit with no network for Pyodide: the reason must be there for the UI, and a retry must work.
    const fresh = await browser.newContext();
    const blocked = await open(fresh, url, null);
    await fresh.setOffline(true);
    const failed = await blocked.page.evaluate(() => window.runnerCheck.preload().then(() => null, (err) => String(err?.message ?? err)));
    const reason = await blocked.call('lastError');
    console.log(`  first load offline: status ${await blocked.call('status')}; lastError: ${reason}`);
    check(failed !== null, 'preload rejects when Python cannot be downloaded');
    check(await blocked.call('status') === 'error', 'status is error when Python cannot be downloaded');
    check(typeof reason === 'string' && reason.startsWith('Python could not load while this device is offline. Connect to the internet'), 'lastError says first that the device is offline and what to do');
    check(await workerCount(blocked.page, 0), `no worker is left behind after a failed load (found ${blocked.page.workers().length})`);
    await fresh.setOffline(false);
    const retried = await blocked.call('preload');
    console.log(`  retry once online: ${retried.ms} ms`);
    check(await blocked.call('status') === 'ready' && await blocked.call('lastError') === null, 'a retry loads Python and clears lastError');
    await fresh.close();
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
