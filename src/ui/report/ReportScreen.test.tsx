// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Report, SessionView } from '@/contracts';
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

describe('ReportScreen: no consent step', () => {
  it('goes straight to writing the report: no dialog, nothing to send or keep', () => {
    mount(viewFor({ state: 'generating', payload: PAYLOAD_A }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: /Send|Keep my report|on-device report/ })).toBeNull();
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
    act(() => session.set(viewFor({ state: 'generating', payload: PAYLOAD_A, note: 'The cloud model is busy. Trying again (3 of 3)…' })));
    expect(status.textContent).toContain('00:08');
    expect(status.textContent).toContain('The cloud model is busy. Trying again (3 of 3)…');
    expect(status.textContent).not.toContain(busy);

    act(() => { vi.advanceTimersByTime(30_000); });
    expect(status.textContent).toContain('The cloud model is busy. Trying again (3 of 3)…');
    expect(status.textContent).toContain('This is taking longer than usual.');
    expect(document.body.textContent).not.toMatch(/on-device report|fixed rules/);

    act(() => session.set(viewFor({ state: 'generating', payload: PAYLOAD_A, note: null })));
    expect(status.textContent).not.toContain('Trying again (3 of 3)');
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
  it('says what failed and offers Retry of the same request, nothing else', () => {
    const { actions } = mount(viewFor({ state: 'error', error: 'The cloud model timed out after 60 seconds.' }));
    const alert = screen.getByRole('alert');
    expect(within(alert).getByRole('heading', { name: 'The report could not be generated' })).toBeTruthy();
    expect(alert.textContent).toContain('The cloud model timed out after 60 seconds.');
    expect(within(alert).getAllByRole('button').map((b) => b.textContent)).toEqual(['Retry']);
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(actions.retryReport).toHaveBeenCalledTimes(1);
    expect(alert.textContent).not.toMatch(/on-device|fixed rules/);
  });

  it('has a fallback message and an offline hint', () => {
    mount(viewFor({ state: 'error', error: null }), { online: false });
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('The cloud model did not return a report.');
    expect(alert.textContent).toContain("You're offline right now, so a retry will not work until you reconnect.");
  });
});

describe('ReportScreen: ready', () => {
  it('shows the report with Practice again and History', () => {
    const { onAgain, onHistory } = mount(viewFor({ state: 'ready', report: CLOUD_REPORT_A }));
    expect(screen.getByRole('heading', { name: 'Interview report' })).toBeTruthy();
    expect(screen.getByText('A model explanation of the solution')).toBeTruthy();
    expect(screen.queryByText(/Cloud report|on-device report/)).toBeNull();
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

  it('shows a report an earlier version saved without the cloud as a plain report', () => {
    mount(viewFor({ state: 'ready', report: LOCAL_REPORT_A }));
    expect(screen.getByRole('heading', { name: 'Interview report' })).toBeTruthy();
    expect(screen.queryByText('On-device report · fixed rules')).toBeNull();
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
  it('moves through wrapping up, generating, error and ready as the state changes', () => {
    const { session } = mount(viewFor({ state: 'none' }));
    expect(screen.getByText('Longest Substring Without Repeating Characters · Medium · Python')).toBeTruthy();

    act(() => session.set(viewFor({ state: 'generating', payload: PAYLOAD_A })));
    expect(screen.getByRole('status').textContent).toContain('Usually under 30 seconds.');
    const main = screen.getByRole('main');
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
