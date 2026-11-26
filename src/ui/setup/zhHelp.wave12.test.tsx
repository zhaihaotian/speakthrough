// @vitest-environment happy-dom
// Wave 12 (U3): the text of a Chinese help request goes to the cloud model (howToSay is
// PREFER_IN_CLOUD), Gemini Nano on the laptop answering when the cloud does not. Every sentence
// that says what leaves the device must still be true (rule 9).
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING, PRIVATE_TASKS, SPOKEN_TEXT_TASKS } from '@/contracts';
import { privacyLine } from '@/ui/room/format';
import { hybridCopy } from './ModeChooser';
import { privacySummary, zhHelpLine } from './privacy';
import { renderSetup } from './renderSetup';

afterEach(cleanup);

const block = () => screen.getByRole('region', { name: 'How the interviewer runs' });
const WITH_NANO = 'The text of a Chinese help request goes to Gemini in the cloud too; Gemini Nano on this laptop answers it when the cloud does not.';
const NO_NANO = 'The text of a Chinese help request goes to Gemini in the cloud too.';

describe('wave 12, U3: Chinese help text goes to the cloud model', () => {
  it('the routing the copy relies on: howToSay asks the cloud first and is no longer private', () => {
    // If this fails, the sentences below must change too.
    expect(DEFAULT_ROUTING.tasks.howToSay.mode).toBe('PREFER_IN_CLOUD');
    expect(SPOKEN_TEXT_TASKS).toContain('howToSay');
    expect(PRIVATE_TASKS).not.toContain('howToSay');
  });

  it('"How the interviewer runs" says so, with the Nano fallback only when the model is usable', async () => {
    await renderSetup({ onDevice: 'available' });
    const text = block().textContent ?? '';
    expect(text).toContain(WITH_NANO);
    // The rest stays true: the turn's text, the code and test facts go; the audio does not.
    expect(text).toContain('the text of it, your code and your test results are sent to Google');
    expect(text).toContain('Your voice is never sent: it is heard on this device.');
    cleanup();
    await renderSetup({ onDevice: 'unsupported' });
    expect(block().textContent).toContain(NO_NANO);
    expect(block().textContent).not.toContain('Gemini Nano');
    expect(hybridCopy('ready')).toContain(WITH_NANO);
    expect(hybridCopy('ready', false)).not.toContain('Gemini Nano');
  });

  it('the privacy summary next to Start says so in hybrid and cloud mode, and never that Chinese help stays here', () => {
    const hybrid = privacySummary({ mode: 'hybrid', speech: 'ready', voice: 'browser' }).lines.join(' ');
    expect(hybrid).toContain(zhHelpLine(true));
    expect(hybrid).toContain('Your voice never leaves this device');
    const cloud = privacySummary({ mode: 'cloud', speech: 'ready', voice: 'browser' }).lines.join(' ');
    expect(cloud).toContain(zhHelpLine(false));
    expect(cloud).not.toContain('Gemini Nano');
    for (const all of [hybrid, cloud]) expect(all).not.toMatch(/Chinese[^.]*(stays|never leaves|on this device only)/i);
  });

  it('the room\'s start overlay says so in hybrid mode', () => {
    expect(privacyLine(false, true, 'hybrid')).toContain(WITH_NANO);
    expect(privacyLine(false, true, 'hybrid')).toContain('Your voice stays on this device');
  });

  it('the Chinese help readiness row no longer reads as if its text stayed on the device', async () => {
    await renderSetup({ onDevice: 'available' });
    expect(document.body.textContent).not.toMatch(/\((understood|translated) on this device\)/);
  });
});
