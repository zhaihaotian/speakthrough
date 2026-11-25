// v0.3 session, wave 10 (decision 3, the review's clip minors): a long turn's clip is cut in a short
// gap between words when there is no pause in its second half (minor 6). Minor 8 (End with a long
// turn open leaves its clips running) did not reproduce: End stops the turn path (v3.stop disposes
// the turns, which drops the open turn's clips) right after closing(); the guard below keeps it so.

import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING } from '@/contracts';
import { answered } from './testkit/fakes';
import type { Harness } from './testkit/harness';
import { goTo, setupV3 } from './testkit/v3';

const WORDS = ['first we make a table', 'of the fewest coins', 'for every amount', 'up to the target', 'starting from zero',
  'then for each coin', 'we look one coin back', 'and keep the smaller count'];
const START = 10;
const GAP_AT = 34;

/** Resolves after `ms` on the session's own clock. */
function after(h: Harness, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const id = h.clock.setInterval(() => {
      h.clock.clearInterval(id);
      resolve();
    }, ms);
  });
}

function session(hearMs: number) {
  const h = setupV3('S');
  h.policy.briefPatch = {};
  const calls: { from: number; to: number; signal: AbortSignal | undefined }[] = [];
  h.ai.on('hearTurn', async (input, opts) => {
    const [from = 0, to = 0] = (await input.audio.text()).split('-').map(Number);
    calls.push({ from, to, signal: opts?.signal });
    await after(h, hearMs);
    return answered({ text: 'heard words', lang: 'en', original: null }, { source: 'on_device', latencyMs: hearMs });
  });
  return { h, calls };
}

/** Voice from START on, a segment every 4 s; `gap`: 150 ms without voice at GAP_AT (no 250 ms pause anywhere). */
async function talk(h: Harness, until: number, gap: boolean): Promise<void> {
  await goTo(h, START);
  h.speech.voiceOn();
  h.speech.interim('first');
  let i = 0;
  for (let t = START + 4; t <= until; t += 4) {
    if (gap && t > GAP_AT && t - 4 <= GAP_AT) {
      await goTo(h, GAP_AT);
      h.speech.voiceOff();
      await goTo(h, GAP_AT + 0.15);
      h.speech.voiceOn();
    }
    await goTo(h, t);
    h.speech.segment(WORDS[i % WORDS.length] ?? 'and so on');
    i += 1;
  }
}

describe('wave 10, review minor 6: no pause in the clip\'s second half: it is cut in a gap between words', () => {
  const { maxClipMs, padMs } = DEFAULT_ROUTING.hearing;

  it('a 150 ms gap at 34 s: the first clip ends in that gap, not at the cap in the middle of a word', async () => {
    const { h, calls } = session(500);
    await h.start();
    await talk(h, 42, true);
    const first = calls[0];
    expect(first).toBeDefined();
    expect(first?.from).toBe(START * 1000 - padMs);
    expect(first?.to).toBeGreaterThanOrEqual(GAP_AT * 1000);
    expect(first?.to).toBeLessThanOrEqual(GAP_AT * 1000 + 150);
    expect((first?.to ?? 0) - (first?.from ?? 0)).toBeLessThanOrEqual(maxClipMs);
  });
});

describe('wave 10, review minor 8 (guard): End with a long turn open stops its clips', () => {
  it('the clip being heard is aborted at End, not left running until dispose', async () => {
    const { h, calls } = session(10_000);
    await h.start();
    await talk(h, 42, false);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.signal?.aborted).toBe(false);
    // End twice: straight to the report, the turn still open.
    h.actions.end();
    h.actions.end();
    await h.settle();
    expect(calls[0]?.signal?.aborted).toBe(true);
  });
});
