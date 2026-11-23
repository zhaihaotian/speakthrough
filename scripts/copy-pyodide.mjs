// Copies the Pyodide runtime from node_modules into public/pyodide so the app serves it
// from its own origin (works offline once cached; no third-party CDN at run time).
import { cpSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const from = join(root, 'node_modules', 'pyodide');
const to = join(root, 'public', 'pyodide');

if (!existsSync(from)) {
  console.warn('[copy-pyodide] node_modules/pyodide not found; skipping');
  process.exit(0);
}
mkdirSync(to, { recursive: true });
const keep = (name) => /\.(wasm|zip|json|js|mjs)$/.test(name) && name !== 'package.json' && !name.endsWith('.d.ts');
let n = 0;
for (const name of readdirSync(from)) {
  const src = join(from, name);
  if (statSync(src).isFile() && keep(name)) {
    cpSync(src, join(to, name));
    n += 1;
  }
}
console.log(`[copy-pyodide] copied ${n} files to public/pyodide`);
