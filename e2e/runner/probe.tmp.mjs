// temporary probe: what does deep recursion do in a Chrome worker?
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const cacheDir = mkdtempSync(path.join(process.env.RUNNER_CHECK_TMP ?? os.tmpdir(), 'speakthrough-runner-vite-'));
const server = await createServer({
  configFile: path.join(root, 'vite.config.ts'), root, cacheDir, logLevel: 'error',
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { host: '127.0.0.1', port: 5181, strictPort: true, hmr: false, watch: null },
});
await server.listen();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:5181/e2e/runner/index.html');
  await page.waitForFunction(() => 'runnerCheck' in window);
  const call = (fn, ...args) => page.evaluate(([name, rest]) => window.runnerCheck[name](...rest), [fn, args]);
  await call('preload');
  await call('waitForSpare', 'ready', 60000);
  const probes = {};
  for (const depth of [220, 240, 260, 280, 300, 320, 340, 360, 400, 450]) {
    probes[`lru_cache depth ${depth}`] = `from functools import lru_cache\ndef length_of_longest_substring(s):\n    @lru_cache(None)\n    def f(k):\n        return 0 if k == 0 else 1 + f(k - 1)\n    return f(${depth})\n`;
  }
  for (const depth of [100, 150, 200, 250]) {
    probes[`cache+any depth ${depth}`] = `from functools import cache\ndef length_of_longest_substring(s):\n    @cache\n    def ok(i):\n        if i == 0:\n            return True\n        return any(ok(j) for j in range(i - 1, i))\n    return ok(${depth})\n`;
    probes[`sorted-key depth ${depth}`] = `def length_of_longest_substring(s):\n    def f(k):\n        return 0 if k == 0 else 1 + max(map(f, [k - 1]))\n    return f(${depth})\n`;
  }
  for (const [name, code] of Object.entries(probes)) {
    const r = await call('runSource', code, []);
    const c = r.value.cases[0];
    console.log(`${name.padEnd(22)} ${r.ms} ms -> output ${c?.output} error ${JSON.stringify(c?.error)} fatal ${r.value.fatal} | status ${await call('status')} spare ${await call('spare')}`);
    await call('waitForSpare', 'ready', 30000);
  }
} finally {
  await browser.close();
  await server.close();
  rmSync(cacheDir, { recursive: true, force: true });
}
