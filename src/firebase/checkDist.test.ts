// scripts/check-dist.mjs, run for real on throwaway folders.

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../../scripts/check-dist.mjs', import.meta.url));
// A made-up token in the real format. The real one is never read by these tests.
const TOKEN = '0A1B2C3D-1111-4222-8333-444455556666';
const ENV_FILE = '.env.development.local';

const roots: string[] = [];

interface Project {
  root: string;
  /** Writes a file under the project root, creating folders as needed. */
  file(relative: string, content: string | Buffer): void;
  run(options?: { args?: string[]; env?: Record<string, string> }): { code: number | null; out: string; err: string; all: string };
}

function project(): Project {
  const root = mkdtempSync(path.join(tmpdir(), 'check-dist-'));
  roots.push(root);
  return {
    root,
    file(relative, content) {
      const full = path.join(root, relative);
      mkdirSync(path.dirname(full), { recursive: true });
      writeFileSync(full, content);
    },
    run({ args, env } = {}) {
      const result = spawnSync(process.execPath, [SCRIPT, ...(args ?? ['--root', root])], {
        encoding: 'utf8',
        cwd: root,
        // A bare environment: nothing from the developer's shell can leak into the check.
        env: { PATH: process.env.PATH ?? '', ...env },
      });
      return { code: result.status, out: result.stdout, err: result.stderr, all: result.stdout + result.stderr };
    },
  };
}

/** A project with a token configured and a clean little build. */
function cleanBuild(): Project {
  const p = project();
  p.file(ENV_FILE, `# local only\nVITE_APPCHECK_DEBUG_TOKEN=${TOKEN}\n`);
  p.file('dist/index.html', '<!doctype html><script type="module" src="/assets/index-abc123.js"></script>');
  p.file('dist/assets/index-abc123.js', 'const debug=self.FIREBASE_APPCHECK_DEBUG_TOKEN;console.log("app")');
  p.file('dist/assets/index-abc123.js.map', JSON.stringify({ version: 3, sources: ['../../src/main.tsx'], sourcesContent: ['render()'] }));
  return p;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('scripts/check-dist.mjs', () => {
  it('fails when the end-to-end test hook reached the build, also with no token configured', () => {
    const p = project();
    p.file('dist/assets/index-abc123.js', 'const model=window.__e2eModel;');
    const result = p.run();
    expect(result.code).toBe(1);
    expect(result.err).toContain('the end-to-end test hook is in 1 file(s) of the build');
    expect(result.err).toContain(path.join('dist', 'assets', 'index-abc123.js'));
  });

  it('passes a build that does not contain the token', () => {
    const result = cleanBuild().run();
    expect(result.code).toBe(0);
    expect(result.out).toMatch(/OK: scanned 3 files/);
  });

  it('fails when the token is in a bundle, and names the file', () => {
    const p = cleanBuild();
    p.file('dist/assets/index-abc123.js', `self.FIREBASE_APPCHECK_DEBUG_TOKEN="${TOKEN}";console.log("app")`);

    const result = p.run();

    expect(result.code).toBe(1);
    expect(result.err).toMatch(/FAILED/);
    expect(result.err).toContain(path.join('dist', 'assets', 'index-abc123.js'));
    expect(result.err).not.toContain('index-abc123.js.map');
  });

  it('fails when the token is in a source map', () => {
    const p = cleanBuild();
    p.file('dist/assets/index-abc123.js.map', JSON.stringify({ version: 3, sourcesContent: [`const token = '${TOKEN}';`] }));

    const result = p.run();

    expect(result.code).toBe(1);
    expect(result.err).toContain('index-abc123.js.map');
  });

  it('never prints the token, whether it passes or fails', () => {
    const clean = cleanBuild().run();
    const leaky = cleanBuild();
    leaky.file('dist/assets/chunk.js', `x="${TOKEN}"`);
    const failed = leaky.run();

    expect(failed.code).toBe(1);
    for (const output of [clean.all, failed.all]) {
      expect(output).not.toContain(TOKEN);
      expect(output).not.toContain(TOKEN.slice(0, 13));
    }
  });

  it('lists every file that contains the token, however deep', () => {
    const p = cleanBuild();
    p.file('dist/a.js', TOKEN);
    p.file('dist/pyodide/lib/deep/b.bin', Buffer.concat([Buffer.from([0, 255, 1, 254]), Buffer.from(TOKEN), Buffer.from([0, 0])]));

    const result = p.run();

    expect(result.code).toBe(1);
    expect(result.err).toMatch(/in 2 file\(s\)/);
    expect(result.err).toContain(path.join('dist', 'a.js'));
    expect(result.err).toContain(path.join('dist', 'pyodide', 'lib', 'deep', 'b.bin'));
  });

  it('follows a linked folder inside the build, and is not trapped by a link loop', () => {
    const p = cleanBuild();
    p.file('elsewhere/runtime.bin', TOKEN);
    symlinkSync(path.join(p.root, 'elsewhere'), path.join(p.root, 'dist', 'pyodide'), 'dir');
    symlinkSync(path.join(p.root, 'dist'), path.join(p.root, 'dist', 'assets', 'loop'), 'dir');
    symlinkSync(path.join(p.root, 'gone'), path.join(p.root, 'dist', 'dangling'));

    const result = p.run();

    expect(result.code).toBe(1);
    expect(result.err).toMatch(/in 1 file\(s\)/);
    expect(result.err).toContain(path.join('dist', 'pyodide', 'runtime.bin'));
  });

  it('finds a token that straddles a read boundary in a large file', () => {
    const p = cleanBuild();
    const megabyte = 1 << 20;
    for (const offset of [megabyte - 10, megabyte - 1, megabyte, 3 * megabyte - 20]) {
      const big = Buffer.alloc(offset + megabyte, 0x61);
      Buffer.from(TOKEN).copy(big, offset);
      p.file('dist/pyodide/big.wasm', big);
      expect(p.run().code, `token at byte ${offset}`).toBe(1);
    }
    p.file('dist/pyodide/big.wasm', Buffer.alloc(3 * megabyte, 0x61));
    expect(p.run().code).toBe(0);
  });

  it('finds a token that had to be escaped inside a JSON source map', () => {
    const awkward = 'tok"en\\with-escapes-1234';
    const p = project();
    p.file(ENV_FILE, `VITE_APPCHECK_DEBUG_TOKEN='${awkward}'\n`);
    p.file('dist/app.js.map', JSON.stringify({ sourcesContent: [`t = ${awkward}`] }));

    const result = p.run();

    expect(result.code).toBe(1);
    expect(result.all).not.toContain(awkward);
  });

  it('passes with a clear message when no token is configured on this machine', () => {
    const p = project();
    p.file('dist/index.html', `<p>${TOKEN}</p>`);

    const result = p.run();

    expect(result.code).toBe(0);
    expect(result.out).toMatch(/no App Check debug token is configured/);
  });

  it('fails when there is no build output to check', () => {
    const p = project();
    p.file(ENV_FILE, `VITE_APPCHECK_DEBUG_TOKEN=${TOKEN}\n`);

    const result = p.run();

    expect(result.code).toBe(1);
    expect(result.err).toMatch(/no build output/);
  });

  it.each([
    ['.env.local', `VITE_APPCHECK_DEBUG_TOKEN=${TOKEN}`],
    ['.env', `VITE_APPCHECK_DEBUG_TOKEN="${TOKEN}"`],
    ['.env.production.local', `export FIREBASE_APPCHECK_DEBUG_TOKEN=${TOKEN}  # do not ship`],
  ])('also reads the token from %s', (file, line) => {
    const p = project();
    p.file(file, `${line}\n`);
    p.file('dist/app.js', `t="${TOKEN}"`);
    expect(p.run().code).toBe(1);
  });

  it('reads the token from the environment, as CI would provide it', () => {
    const p = project();
    p.file('dist/app.js', `t="${TOKEN}"`);

    const result = p.run({ env: { VITE_APPCHECK_DEBUG_TOKEN: TOKEN } });

    expect(result.code).toBe(1);
    expect(result.all).not.toContain(TOKEN);
  });

  it('does not treat a switch like "true" as a token', () => {
    const p = project();
    p.file(ENV_FILE, 'VITE_APPCHECK_DEBUG_TOKEN=true\n');
    p.file('dist/app.js', 'const on=true;');

    const result = p.run();

    expect(result.code).toBe(0);
    expect(result.out).toMatch(/no App Check debug token is configured/);
  });

  it('checks the folder given with --dist', () => {
    const p = cleanBuild();
    p.file('out/app.js', `t="${TOKEN}"`);
    expect(p.run({ args: ['--root', p.root, '--dist', path.join(p.root, 'out')] }).code).toBe(1);
    expect(p.run({ args: ['--root', p.root, '--dist', path.join(p.root, 'dist')] }).code).toBe(0);
  });

  it('defaults to dist/ in the current folder, which is how `npm run build` calls it', () => {
    const p = cleanBuild();
    expect(p.run({ args: [] }).code).toBe(0);
    p.file('dist/leak.js', TOKEN);
    expect(p.run({ args: [] }).code).toBe(1);

    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { scripts: { build: string } };
    expect(pkg.scripts.build).toMatch(/vite build && node scripts\/check-dist\.mjs$/);
  });

  it('notes a missing reCAPTCHA site key without failing, and stays quiet when it is set', () => {
    const p = cleanBuild();
    const missing = p.run();
    expect(missing.code).toBe(0);
    expect(missing.err).toMatch(/VITE_RECAPTCHA_ENTERPRISE_KEY is not set/);

    // A key that only development builds would see does not count.
    p.file('.env.development', 'VITE_RECAPTCHA_ENTERPRISE_KEY=6Lxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\n');
    expect(p.run().err).toMatch(/VITE_RECAPTCHA_ENTERPRISE_KEY is not set/);

    p.file('.env.production', 'VITE_RECAPTCHA_ENTERPRISE_KEY=6Lxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\n');
    const present = p.run();
    expect(present.code).toBe(0);
    expect(present.err).toBe('');
  });

  it('exits with 2 on an argument it does not understand', () => {
    const result = cleanBuild().run({ args: ['--verbose'] });
    expect(result.code).toBe(2);
    expect(result.err).toMatch(/unknown or incomplete argument/);
  });
});
