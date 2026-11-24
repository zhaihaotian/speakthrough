// @vitest-environment happy-dom
// Wave 6 (docs/briefs/iter2/wave6.md, package ui item 2), the wave-5 ui-review minors on Setup:
// - m1: Gemini Nano is not asked for every follow-up (one candidate, or a miss), so it "can help pick".
// - m2: the Private card must not say "What you say and type stays here" right after "your code is
//   sent once to the cloud" without making the two agree; the two Gemini Nano sentences merge.
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { privateCopy } from './ModeChooser';
import { privacySummary } from './privacy';
import { renderSetup } from './renderSetup';

afterEach(cleanup);

const card = () =>
  within(screen.getByRole('group', { name: 'How the interviewer runs' }))
    .getByRole<HTMLInputElement>('radio', { name: 'Private' }).closest('label')?.textContent ?? '';
const summary = () => screen.getByRole('region', { name: 'Privacy in this mode' }).textContent ?? '';
const sentences = (text: string) => text.split(/(?<=\.)\s+/).filter(Boolean);

describe('wave 6 (ui): wave-5 ui-review m1, "can help pick"', () => {
  it('the Private card and the summary say Gemini Nano can help pick, never that it always does', async () => {
    await renderSetup({ settings: { interviewMode: 'private' } });
    for (const text of [card(), summary()]) {
      expect(text).toMatch(/can (also )?help pick/);
      expect(text).not.toMatch(/\bhelps pick\b/);
    }
    expect(summary()).toContain("One sentence from that check can start the follow-up question, and Gemini Nano on this device can help pick that question from the problem's own list.");
  });
});

describe('wave 6 (ui): wave-5 ui-review m2, the Private card agrees with itself', () => {
  it('what stays here names the code check and the report as the exceptions, right after the check', async () => {
    await renderSetup({ settings: { interviewMode: 'private' } });
    const text = card();
    expect(text).not.toContain('What you say and type stays here');
    expect(text).toContain('After that, your code is sent once to the cloud for a complexity check. One sentence from that check can start the follow-up question. '
      + 'Apart from that check and the final report, what you say and type stays here. The final report is sent only if you confirm.');
  });

  it('one sentence lists what Gemini Nano does; no two sentences in a row start with it', () => {
    for (const deviceVoice of [true, false, null] as const) {
      const parts = sentences(privateCopy('ready', deviceVoice));
      const nano = parts.filter((s) => s.startsWith('Gemini Nano on this device'));
      expect(nano).toEqual(['Gemini Nano on this device listens to each turn when this laptop supports it, helps with Chinese and coaches your English.']);
      expect(parts).toContain("It can also help pick the follow-up question from the problem's own list.");
    }
  });

  it('the voice sentence names the interviewer, not "It" right after a sentence about Gemini Nano', () => {
    expect(privateCopy('ready', true)).toContain("problem's own list. The interviewer speaks with a voice on this device.");
    expect(privateCopy('ready', null)).toContain('The interviewer speaks only with a voice on this device, or shows its lines as text if there is none.');
    expect(privateCopy('ready', false)).toContain('This browser has no voice on this device, so the interviewer is text only in this mode.');
  });

  it('online speech: what you type stays here; what you say only once the speech pack is installed', () => {
    const text = privateCopy('online', true);
    expect(text).toContain('Apart from that check and the final report, what you type stays here. '
      + "What you say stays here once the English speech pack is installed; until then the browser's online speech service turns it into text.");
    expect(text).not.toContain('what you say and type stays here');
  });

  it('every sentence of the summary still lists both uploads (rule 9)', () => {
    const text = privacySummary({ mode: 'private', speech: 'ready', voice: 'browser', deviceVoice: true }).lines.join(' ');
    expect(text).toContain('two things go to the cloud');
  });
});
