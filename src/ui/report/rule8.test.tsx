// @vitest-environment happy-dom
// CLAUDE.md rules 8 and 9 (v0.3) on the report's consent dialog: the app never sends audio, said in
// words true in every mode (the browser's online recogniser may have heard the voice); what the
// interview already sent (hybrid interviewer turns included) comes from the log.
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { PrivacyEntry, SessionView } from '@/contracts';
import { PAYLOAD_A, viewFor } from './fixtures';
import { ReportScreen } from './ReportScreen';
import { Provide, fakeServices, fakeSession } from './testing';

afterEach(cleanup);

function mount(view: SessionView): HTMLElement {
  const session = fakeSession(view);
  const fake = fakeServices({ online: true });
  render(
    <Provide services={fake.services}>
      <ReportScreen session={session.store} onAgain={() => undefined} onHistory={() => undefined} />
    </Provide>,
  );
  return screen.getByRole('dialog');
}

const confirm = (extra: Partial<SessionView> = {}): SessionView => ({ ...viewFor({ state: 'confirm', payload: PAYLOAD_A }), ...extra });

/** What a hybrid session logs: hearing on the device, the brain in the cloud, once per turn. */
const HYBRID_LOG: PrivacyEntry[] = [
  { t: 12, where: 'device', what: 'Hearing', data: 'your voice (one turn)' },
  { t: 14, where: 'cloud', what: 'Interviewer turn', data: 'your words + code + test results' },
  { t: 40, where: 'device', what: 'Hearing', data: 'your voice (one turn)' },
  { t: 42, where: 'cloud', what: 'Interviewer turn', data: 'your words + code + test results' },
  { t: 90, where: 'device', what: 'Interviewer turn', data: 'your words + code' },
];

describe('ReportScreen consent: privacy rule 8', () => {
  it.each([
    ['private', confirm()],
    ['hybrid', confirm({ privacyLog: HYBRID_LOG })],
    ['cloud mode', confirm({ cloudMode: true })],
  ])('says the upload has no audio and the app does not send microphone audio (%s)', (_mode, view) => {
    expect(mount(view).textContent).toContain('It is text and code, never audio: the app does not send your microphone audio.');
  });

  it("never claims the audio stayed on the device when the browser's online speech service did the captions", () => {
    const log: PrivacyEntry[] = [
      { t: 3, where: 'cloud', what: 'Speech → text', data: "your voice (your browser's online speech service)" },
    ];
    for (const view of [confirm({ privacyLog: log }), confirm({ privacyLog: log, cloudMode: true })]) {
      const dialog = mount(view);
      const text = dialog.textContent ?? '';
      expect(text).not.toMatch(/never leaves (this|the) device/i);
      expect(text).not.toMatch(/stays? on (this|the) device/i);
      // What the log recorded is still shown, so the dialog and the log agree.
      expect((dialog.querySelector('.rp-before') as HTMLElement).textContent)
        .toContain("Speech → text: your voice (your browser's online speech service)");
      cleanup();
    }
  });

  it('lists the hybrid interviewer turns the log recorded as already sent, once with a count, and nothing heard on the device', () => {
    const before = mount(confirm({ privacyLog: HYBRID_LOG })).querySelector('.rp-before') as HTMLElement;
    expect(within(before).getAllByRole('listitem').map((li) => li.textContent))
      .toEqual(['Interviewer turn: your words + code + test results (2 times)']);
    expect(before.textContent).not.toContain('Hearing');
    expect(before.textContent).not.toContain('voice');
  });

  it('says nothing was sent in private mode when the log has only device entries', () => {
    const dialog = mount(confirm({ privacyLog: HYBRID_LOG.filter((e) => e.where === 'device') }));
    expect(dialog.querySelector('.rp-before')).toBeNull();
  });

  it('offers to keep the report on this device, never "everything", which the interview may already have sent', () => {
    const dialog = mount(confirm({ privacyLog: HYBRID_LOG }));
    expect(within(dialog).getByRole('button', { name: 'Keep my report on this device' })).toBeTruthy();
    expect(dialog.textContent).not.toMatch(/keep everything/i);
  });
});
