import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
  worker: { format: 'es' },
  // Dev only: the voice lab (?lab=voice) imports these on a click; listing them here lets the dev
  // server bundle them at start, so that first import does not fail waiting for a page reload.
  optimizeDeps: { include: ['@huggingface/transformers', 'parakeet.js'] },
  // 'hidden': maps are written (for local debugging) but the bundles do not reference them, since
  // Hosting does not serve them.
  build: { target: 'es2023', sourcemap: 'hidden', chunkSizeWarningLimit: 1500 },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'tests/**/*.test.ts'],
    testTimeout: 30000,
    hookTimeout: 60000,
    restoreMocks: true,
  },
});
