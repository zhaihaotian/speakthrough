import { defineConfig, mergeConfig } from 'vite';
import base from './vite.config';

// A second dev server for prompt tuning: no hot reload, so a long evals run is not interrupted
// when other files in the tree change. Reload the page by hand to pick up edits.
export default mergeConfig(base, defineConfig({
  server: { port: 5175, strictPort: true, hmr: false },
  cacheDir: 'node_modules/.vite-evals',
}));
