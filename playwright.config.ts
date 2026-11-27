import { existsSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, defineConfig } from '@playwright/test';

// End-to-end tests drive the real app (Vite dev server) with the test hook `?e2e=1`: the
// interviewer model and the other models are scripted by the test (e2e/model.ts), Setup's
// requirements are ready, and Chrome's fake microphone hears silence. The session, the lead
// policy, the Python runner and the report are the real ones.

/** A browser Playwright downloaded for an earlier version, used when this version's is missing (no download here). */
const CACHED_CHROME = join(homedir(), '.cache/ms-playwright/chromium-1228/chrome-linux64/chrome');

function bundledChrome(): string | null {
  try {
    const path = chromium.executablePath();
    return existsSync(path) ? path : null;
  } catch {
    return null;
  }
}

const executablePath = bundledChrome() === null && existsSync(CACHED_CHROME) ? CACHED_CHROME : undefined;

/** One second of silence (16 kHz mono 16-bit WAV), looped by Chrome as the microphone. */
function silentWav(): Buffer {
  const rate = 16_000;
  const data = rate * 2;
  const wav = Buffer.alloc(44 + data);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + data, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(data, 40);
  return wav;
}

const SILENCE = join(tmpdir(), 'speakthrough-e2e-silence.wav');
writeFileSync(SILENCE, silentWav());

const E2E_PORT = 5199;

export default defineConfig({
  testDir: './e2e',
  testMatch: /.*\.spec\.ts/,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${E2E_PORT}`,
    headless: true,
    viewport: { width: 1280, height: 720 },
    permissions: ['microphone'],
    trace: 'retain-on-failure',
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        `--use-file-for-fake-audio-capture=${SILENCE}`,
        '--autoplay-policy=no-user-gesture-required',
      ],
    },
  },
  webServer: {
    command: `npx vite --port ${E2E_PORT} --strictPort`,
    url: `http://127.0.0.1:${E2E_PORT}`,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
