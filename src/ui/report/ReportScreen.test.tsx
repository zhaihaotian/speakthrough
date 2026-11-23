// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PrivacyEntry, Report, SessionView } from '@/contracts';
import { CLOUD_REPORT_A, LINES_A, LOCAL_REPORT_A, PAYLOAD_A, viewFor } from './fixtures';
import { ReportScreen } from './ReportScreen';
import { Provide, fakeServices, fakeSession } from './testing';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function mount(view: SessionView, options: { online?: boolean } = {}) {
  const session = fakeSession(view);
  const fake = fakeServices({ online: options.online ?? true });
  const onAgain = vi.fn();
  const onHistory = vi.fn();
  render(
    <Provide services={fake.services}>
      <ReportScreen session={session.store} onAgain={onAgain} onHistory={onHistory} />
    </Provide>,
  );
  return { session, fake, onAgain, onHistory, actions: session.actions };
}

const dialog = () => screen.getByRole('dialog');
const send = () => within(dialog()).getByRole('button', { name: 'Send and generate my report' });
const keep = () => within(dialog()).getByRole('button', { name: 'Keep everything on this device' });

describe('ReportScreen: confirm', () => {
  const confirm = () => viewFor({ state: 'confirm', payload: PAYLOAD_A });

  it('shows a readable summary of exactly what would be uploaded', () => {
    mount(confirm());
    const box = dialog();
    expect(box.getAttribute('aria-modal')).toBe('true');
    expect(within(box).getByRole('heading', { name: 'Send this session to write your report?' })).toBeTruthy();
    const spoken = LINES_A.filter((l) => l.who !== 'system');
    const yours = spoken.filter((l) => l.who === 'you').length;
    expect(box.textContent).toContain(`${spoken.length} transcript lines: ${yours} of yours and ${spoken.length - yours} of the interviewer's, as text (no audio)`);
    expect(box.textContent).toContain('1 code version: 10 lines of code with the hidden-test results');
    expect(box.textContent).toContain('“Longest Substring Without Repeating Characters” and its statement');
    expect(box.textContent).toContain('1 English tip from the coach panel');
    expect(box.textContent).toContain('Your self-assessment, as you said it');
    expect(box.textContent).toContain('The length of the interview (11:00)');
    const checks = within(box.querySelector('.rp-sentchecks') as HTMLElement).getAllByRole('listitem');
    expect(checks.map((li) => li.querySelector('span:not(.box)')?.textContent)).toEqual([
      'Clarified the problem', 'Approach agreed', 'Time & space complexity', 'Edge cases covered',
      'Traced or tested by hand', 'Passes hidden tests', 'Follow-up discussed',
    ]);
    expect(checks[0]!.textContent).toContain('unprompted · empty input and case, before coding · 01:05');
    expect(box.textContent).toContain('you get a shorter report made by fixed rules');
  });

  it('shows the full payload, unchanged, in an expandable block', () => {
    mount(confirm());
    expect(dialog().querySelector('pre')).toBeNull();
    const toggle = within(dialog()).getByRole('button', { name: /Show the full payload/ });
    expect(toggle.textContent).toMatch(/about \d+(\.\d)? KB of text/);
    fireEvent.click(toggle);
    const pre = dialog().querySelector('pre')!;
    expect(pre.textContent).toBe(JSON.stringify(PAYLOAD_A, null, 2));
    expect(JSON.parse(pre.textContent!)).toEqual(PAYLOAD_A);
    expect(pre.getAttribute('tabindex')).toBe('0');
  });

  it('wires "Send and generate my report" to confirmReport', () => {
    const { actions } = mount(confirm());
    fireEvent.click(send());
    expect(actions.confirmReport).toHaveBeenCalledTimes(1);
    expect(actions.declineReport).not.toHaveBeenCalled();
    expect(actions.retryReport).not.toHaveBeenCalled();
  });

  it('wires "Keep everything on this device" to declineReport', () => {
    const { actions } = mount(confirm());
    fireEvent.click(keep());
    expect(actions.declineReport).toHaveBeenCalledTimes(1);
    expect(actions.confirmReport).not.toHaveBeenCalled();
  });

  it('ignores a second click while the first is being handled, then recovers', () => {
    vi.useFakeTimers();
    const { actions } = mount(confirm());
    fireEvent.click(send());
    fireEvent.click(send());
    fireEvent.click(keep());
    expect(actions.confirmReport).toHaveBeenCalledTimes(1);
    expect(actions.declineReport).not.toHaveBeenCalled();
    expect(send().getAttribute('aria-disabled')).toBe('true');
    // The session did not move on: the choice comes back rather than leaving a dead dialog.
    act(() => { vi.advanceTimersByTime(4000); });
    expect(send().getAttribute('aria-disabled')).toBe('false');
    fireEvent.click(keep());
    expect(actions.declineReport).toHaveBeenCalledTimes(1);
  });

  it('does not send on Escape or Enter', () => {
    const { actions } = mount(confirm());
    fireEvent.keyDown(dialog(), { key: 'Escape' });
    fireEvent.keyDown(document.activeElement ?? dialog(), { key: 'Escape' });
    fireEvent.keyDown(dialog(), { key: 'Enter' });
    expect(actions.confirmReport).not.toHaveBeenCalled();
    expect(actions.declineReport).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('takes focus without resting on a button, and keeps Tab inside', () => {
    mount(confirm());
    const box = dialog();
    expect(document.activeElement).toBe(box);
    const stops = within(box).getAllByRole('button');
    const first = stops[0]!;
    const last = stops[stops.length - 1]!;
    expect(last).toBe(keep());

    fireEvent.keyDown(box, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);

    // The page behind is inert, and focus that lands outside is pulled back.
    expect(screen.getByRole('main', { hidden: true }).hasAttribute('inert')).toBe(true);
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    outside.focus();
    expect(document.activeElement).toBe(box);
    outside.remove();
  });

  it('cannot send when there is no payload to show', () => {
    const { actions } = mount(viewFor({ state: 'confirm', payload: null }));
    expect(within(dialog()).queryByRole('button', { name: 'Send and generate my report' })).toBeNull();
    expect(within(dialog()).getByRole('alert').textContent).toMatch(/preview of the upload is missing, so nothing can be sent/);
    fireEvent.click(keep());
    expect(actions.declineReport).toHaveBeenCalledTimes(1);
  });

  it('warns when the connection is gone, and says the truth in cloud mode', () => {
    const { fake } = mount({ ...confirm(), cloudMode: true });
    expect(dialog().textContent).not.toContain('offline');
    expect(dialog().textContent).toContain('already processed by Gemini in the cloud');
    act(() => fake.setOnline(false));
    expect(dialog().textContent).toContain("You're offline right now, so sending will not work until you reconnect.");
  });

  it('says what the interview already sent, so "keep everything" promises nothing it cannot keep', () => {
    const privacyLog: PrivacyEntry[] = [
      { t: 3, where: 'device', what: 'Speech → text', data: 'your voice (recognised on this computer)' },
      { t: 460, where: 'device', what: 'Hidden tests', data: 'your code' },
      { t: 461, where: 'cloud', what: 'Complexity check', data: 'your code + the problem' },
    ];
    mount({ ...confirm(), privacyLog });
    const before = dialog().querySelector('.rp-before') as HTMLElement;
    expect(before.textContent).toContain('Already sent to the cloud in this session, whatever you choose here:');
    expect(within(before).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Complexity check: your code + the problem']);
    // What stayed on the device is not listed as sent.
    expect(before.textContent).not.toContain('Speech');
    expect(before.textContent).not.toContain('Hidden tests');
  });

  it('lists nothing as already sent when the log has no cloud entry', () => {
    mount({ ...confirm(), privacyLog: [{ t: 3, where: 'device', what: 'Run', data: 'your code' }] });
    expect(dialog().querySelector('.rp-before')).toBeNull();
    expect(dialog().textContent).not.toContain('Already sent');
  });
});

describe('ReportScreen: generating', () => {
  it('shows progress with the truthful promise, and admits when it runs late', () => {
    vi.useFakeTimers();
    mount(viewFor({ state: 'generating', payload: PAYLOAD_A }));
    const status = screen.getByRole('status');
    expect(within(status).getByRole('heading', { name: 'Writing your report in the cloud…' })).toBeTruthy();
    expect(status.textContent).toContain('Usually under 30 seconds.');
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => { vi.advanceTimersByTime(12_000); });
    expect(status.textContent).toContain('00:12');
    expect(status.textContent).toContain('Usually under 30 seconds.');
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(status.textContent).not.toContain('Usually under 30 seconds.');
    expect(status.textContent).toContain('This is taking longer than usual.');
  });

  it('stops its timer when the screen goes away', () => {
    vi.useFakeTimers();
    mount(viewFor({ state: 'generating' }));
    expect(vi.getTimerCount()).toBe(1);
    cleanup();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('shows what the session reports while the cloud takes several attempts', () => {
    vi.useFakeTimers();
    const busy = 'The cloud model is busy. Trying again (2 of 3)…';
    const { session } = mount(viewFor({ state: 'generating', payload: PAYLOAD_A }));
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('Usually under 30 seconds.');

    act(() => session.set(viewFor({ state: 'generating', payload: PAYLOAD_A, note: busy })));
    expect(within(status).getByText(busy)).toBeTruthy();
    // A retry is under way: the usual time is no longer a promise worth making.
    expect(status.textContent).not.toContain('Usually under 30 seconds.');
    // The same wait goes on: the clock is not reset by a new note.
    act(() => { vi.advanceTimersByTime(8000); });
    act(() => session.set(viewFor({ state: 'generating', payload: PAYLOAD_A, note: 'Trying another cloud model (3 of 3)…' })));
    expect(status.textContent).toContain('00:08');
    expect(status.textContent).toContain('Trying another cloud model (3 of 3)…');
    expect(status.textContent).not.toContain(busy);

    act(() => { vi.advanceTimersByTime(30_000); });
    expect(status.textContent).toContain('Trying another cloud model (3 of 3)…');
    expect(status.textContent).toContain('This is taking longer than usual. If the cloud model does not answer, you can retry or use the on-device report instead.');

    act(() => session.set(viewFor({ state: 'generating', payload: PAYLOAD_A, note: null })));
    expect(status.textContent).not.toContain('Trying another cloud model');
  });

  it('ignores an empty note, and shows a note only while generating', () => {
    const { session } = mount(viewFor({ state: 'generating', payload: PAYLOAD_A, note: '   ' }));
    expect(screen.getByRole('status').textContent).toContain('Usually under 30 seconds.');
    expect(document.querySelector('.rp-gennote')).toBeNull();
    const stale = 'The cloud model is busy. Trying again (2 of 3)…';
    act(() => session.set(viewFor({ state: 'error', error: 'The cloud model is not available right now.', note: stale })));
    expect(screen.queryByText(stale)).toBeNull();
    act(() => session.set(viewFor({ state: 'ready', report: CLOUD_REPORT_A, note: stale })));
    expect(screen.queryByText(stale)).toBeNull();
  });

  it('starts the clock at zero for each wait', () => {
    vi.useFakeTimers();
    const { session } = mount(viewFor({ state: 'none' }));
    act(() => { vi.advanceTimersByTime(25_000); });
    expect(screen.getByRole('status').textContent).toContain('00:25');
    act(() => session.set(viewFor({ state: 'generating', payload: PAYLOAD_A })));
    expect(screen.getByRole('status').textContent).toContain('00:00');
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(screen.getByRole('status').textContent).toContain('Usually under 30 seconds.');
  });
});

describe('ReportScreen: error', () => {
  it('says what failed and offers a retry or the on-device report', () => {
    const { actions } = mount(viewFor({ state: 'error', error: 'The cloud model timed out after 60 seconds.' }));
    const alert = screen.getByRole('alert');
    expect(within(alert).getByRole('heading', { name: 'The report could not be generated' })).toBeTruthy();
    expect(alert.textContent).toContain('The cloud model timed out after 60 seconds.');
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(actions.retryReport).toHaveBeenCalledTimes(1);
    fireEvent.click(within(alert).getByRole('button', { name: 'Use the on-device report' }));
    expect(actions.declineReport).toHaveBeenCalledTimes(1);
    expect(actions.confirmReport).not.toHaveBeenCalled();
  });

  it('has a fallback message and an offline hint', () => {
    mount(viewFor({ state: 'error', error: null }), { online: false });
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('The cloud model did not return a report.');
    expect(alert.textContent).toContain("You're offline right now, so a retry will not work until you reconnect.");
  });
});

describe('ReportScreen: deferred', () => {
  const deferred = (payload: SessionView['report']['payload'] = PAYLOAD_A) =>
    viewFor({ state: 'deferred', report: LOCAL_REPORT_A, payload, offline: true });
  const generate = () => screen.queryByRole('button', { name: 'Generate the full report' });

  it('shows the local report under the offline banner, without a generate button', () => {
    mount(deferred(), { online: false });
    expect(screen.getByText("You're offline. This is the short on-device report. Generate the full report when you're back online.")).toBeTruthy();
    expect(generate()).toBeNull();
    expect(screen.getByRole('heading', { name: 'Interview report' })).toBeTruthy();
    expect(screen.getByText('On-device report · fixed rules')).toBeTruthy();
    expect(screen.queryByText('How a fluent speaker would explain it')).toBeNull();
  });

  it('offers the full report once online, and asks for consent before anything is sent', () => {
    const { fake, actions } = mount(deferred(), { online: false });
    act(() => fake.setOnline(true));
    expect(screen.getByText(/You're back online\./)).toBeTruthy();
    expect(screen.queryByText(/^You're offline\./)).toBeNull();

    fireEvent.click(generate()!);
    expect(actions.retryReport).not.toHaveBeenCalled();
    fireEvent.click(within(dialog()).getByRole('button', { name: /Show the full payload/ }));
    expect(dialog().querySelector('pre')!.textContent).toBe(JSON.stringify(PAYLOAD_A, null, 2));
    expect(dialog().textContent).toContain('you keep the short report you already have');

    fireEvent.click(send());
    expect(actions.retryReport).toHaveBeenCalledTimes(1);
    expect(actions.confirmReport).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the short report when the user backs out, with focus back on the button', () => {
    const { actions } = mount(deferred());
    generate()!.focus();
    fireEvent.click(generate()!);
    fireEvent.keyDown(dialog(), { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(keep());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(actions.retryReport).not.toHaveBeenCalled();
    expect(actions.declineReport).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(generate());
  });

  it('passes the consent on when the session asks to confirm the very same payload', () => {
    vi.useFakeTimers();
    const { session, actions } = mount(deferred());
    fireEvent.click(generate()!);
    fireEvent.click(send());
    act(() => session.set(viewFor({ state: 'confirm', payload: structuredClone(PAYLOAD_A) })));
    expect(actions.confirmReport).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Writing your report in the cloud…' })).toBeTruthy();
    act(() => session.set(viewFor({ state: 'generating', payload: PAYLOAD_A })));
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(actions.confirmReport).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks directly if the session does not act on the passed-on consent', () => {
    vi.useFakeTimers();
    const { session, actions } = mount(deferred());
    fireEvent.click(generate()!);
    fireEvent.click(send());
    act(() => session.set(viewFor({ state: 'confirm', payload: PAYLOAD_A })));
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => { vi.advanceTimersByTime(4000); });
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(actions.confirmReport).toHaveBeenCalledTimes(1);
    fireEvent.click(keep());
    expect(actions.declineReport).toHaveBeenCalledTimes(1);
  });

  it('asks again when the payload to confirm is not what was approved', () => {
    const { session, actions } = mount(deferred());
    fireEvent.click(generate()!);
    fireEvent.click(send());
    const changed = { ...PAYLOAD_A, selfAssessment: 'Something the user never saw in the first dialog.' };
    act(() => session.set(viewFor({ state: 'confirm', payload: changed })));
    expect(actions.confirmReport).not.toHaveBeenCalled();
    fireEvent.click(within(dialog()).getByRole('button', { name: /Show the full payload/ }));
    expect(dialog().querySelector('pre')!.textContent).toContain('Something the user never saw in the first dialog.');
    fireEvent.click(send());
    expect(actions.confirmReport).toHaveBeenCalledTimes(1);
  });

  it('never reuses an old approval for a later confirm', () => {
    const { session, actions } = mount(deferred());
    fireEvent.click(generate()!);
    fireEvent.click(send());
    act(() => session.set(viewFor({ state: 'error', error: 'offline again' })));
    act(() => session.set(viewFor({ state: 'confirm', payload: PAYLOAD_A })));
    expect(actions.confirmReport).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('leaves the consent to the session when there is no payload to preview here', () => {
    const { actions } = mount(deferred(null));
    fireEvent.click(generate()!);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(actions.retryReport).toHaveBeenCalledTimes(1);
  });
});

describe('ReportScreen: ready', () => {
  it('shows the report with Practice again and History', () => {
    const { onAgain, onHistory } = mount(viewFor({ state: 'ready', report: CLOUD_REPORT_A }));
    expect(screen.getByRole('heading', { name: 'Interview report' })).toBeTruthy();
    expect(screen.getByText('☁ Cloud report')).toBeTruthy();
    expect(screen.getByText('How a fluent speaker would explain it')).toBeTruthy();
    expect(screen.queryByText(/short on-device report/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Practice again' }));
    expect(onAgain).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    expect(onHistory).toHaveBeenCalledTimes(1);
  });

  it('uses the session transcript for the time links', () => {
    mount(viewFor({ state: 'ready', report: CLOUD_REPORT_A, lines: LINES_A }));
    fireEvent.click(within(screen.getByRole('list', { name: 'Scores' })).getByRole('button', { name: 'Show 07:00 in the transcript' }));
    expect(document.querySelector('[aria-current="true"]')!.textContent).toContain('Let me trace "abba".');
  });

  it('shows a declined report as local, with no offline banner', () => {
    mount(viewFor({ state: 'ready', report: LOCAL_REPORT_A }));
    expect(screen.getByText('On-device report · fixed rules')).toBeTruthy();
    expect(screen.queryByText(/offline/i)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Generate the full report' })).toBeNull();
  });

  it('contains a report it cannot render and still lets the user leave', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = { ...CLOUD_REPORT_A, checklist: null } as unknown as Report;
    const { onAgain, onHistory } = mount(viewFor({ state: 'ready', report: broken }));
    expect(screen.getByRole('alert').textContent).toContain('This report could not be displayed');
    expect(logged).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Practice again' }));
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    expect(onAgain).toHaveBeenCalledTimes(1);
    expect(onHistory).toHaveBeenCalledTimes(1);
  });

  it('does not crash when the session says ready without a report', () => {
    const { onAgain, onHistory } = mount(viewFor({ state: 'ready', report: null }));
    expect(screen.getByRole('alert').textContent).toContain('The report is missing');
    fireEvent.click(screen.getByRole('button', { name: 'Practice again' }));
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    expect(onAgain).toHaveBeenCalledTimes(1);
    expect(onHistory).toHaveBeenCalledTimes(1);
  });
});

describe('ReportScreen: follows the session', () => {
  it('moves through confirm, generating, error and ready as the state changes', () => {
    const { session } = mount(viewFor({ state: 'confirm', payload: PAYLOAD_A }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByText('Longest Substring Without Repeating Characters · Medium · Python')).toBeTruthy();

    act(() => session.set(viewFor({ state: 'generating', payload: PAYLOAD_A })));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('Usually under 30 seconds.');
    const main = screen.getByRole('main');
    expect(main.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(main);

    act(() => session.set(viewFor({ state: 'error', error: 'quota exceeded' })));
    expect(screen.getByRole('alert').textContent).toContain('quota exceeded');

    act(() => session.set(viewFor({ state: 'ready', report: CLOUD_REPORT_A })));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Interview report' })).toBeTruthy();
  });

  it('shows a holding screen if it is rendered before the report flow starts', () => {
    mount(viewFor({ state: 'none' }));
    expect(screen.getByRole('status').textContent).toContain('Wrapping up the interview…');
    expect(screen.getByRole('status').textContent).not.toContain('30 seconds');
  });
});
