// @vitest-environment happy-dom
// Wave 2 outsider review: each test here was written to fail against the first version of the module.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionRecord } from '@/contracts';
import { CLOUD_REPORT_A, RECORD_A, RECORD_B, SUMMARY_ELSEWHERE, summaryFor } from '@/ui/report/fixtures';
import { Provide, fakeServices } from '@/ui/report/testing';
import { HistoryScreen } from './HistoryScreen';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const settle = () => act(async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); });

describe('review: slow device storage', () => {
  it('does not call a session "Scores only" while the sessions of this browser are still loading', async () => {
    const fake = fakeServices({ records: [RECORD_A], summaries: [summaryFor(CLOUD_REPORT_A), SUMMARY_ELSEWHERE] });
    let answer: (records: SessionRecord[]) => void = () => {};
    fake.archive.listSessions.mockImplementationOnce(() => new Promise<SessionRecord[]>((resolve) => { answer = resolve; }));
    render(<Provide services={fake.services}><HistoryScreen onBack={() => {}} /></Provide>);
    await settle();

    // The synced scores are in; IndexedDB has not answered yet.
    expect(screen.getByRole('status').textContent).toBe('Loading your sessions…');
    expect(screen.queryByText('Scores only')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Delete/ })).toBeNull();

    await act(async () => { answer([RECORD_A]); await Promise.resolve(); });
    await settle();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getAllByText('Scores only')).toHaveLength(1);
  });
});

describe('review: dependencies that never answer', () => {
  const ids = () => within(screen.getByRole('list', { name: 'Past sessions' })).getAllByRole('listitem').map((li) => li.getAttribute('data-entry'));

  it('does not leave the delete dialog stuck when the synced delete never answers (offline)', async () => {
    vi.useFakeTimers();
    const fake = fakeServices({ records: [RECORD_A, RECORD_B], summaries: [summaryFor(CLOUD_REPORT_A)] });
    // A queued remote delete resolves only once the server has answered: offline, that is never.
    fake.backend.deleteSummary.mockImplementationOnce(() => new Promise<void>(() => {}));
    render(<Provide services={fake.services}><HistoryScreen onBack={() => {}} /></Provide>);
    await settle();
    fireEvent.click(within(screen.getByRole('list', { name: 'Past sessions' })).getAllByRole('button', { name: /^Delete/ })[0]!);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await settle();
    expect(fake.archive.deleteSession).toHaveBeenCalledWith('session-a');
    expect(fake.backend.deleteSummary).toHaveBeenCalledWith('session-a');
    expect(screen.getByRole('dialog')).toBeTruthy();

    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    await settle();
    // The copy in this browser is gone and the remote delete is on its way: the screen moves on.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(ids()).toEqual(['session-b']);
  });

  it('turns device storage that never answers into the error it can recover from', async () => {
    vi.useFakeTimers();
    const fake = fakeServices({ records: [RECORD_A], summaries: [summaryFor(CLOUD_REPORT_A), SUMMARY_ELSEWHERE] });
    let answer: (records: SessionRecord[]) => void = () => {};
    fake.archive.listSessions.mockImplementationOnce(() => new Promise<SessionRecord[]>((resolve) => { answer = resolve; }));
    render(<Provide services={fake.services}><HistoryScreen onBack={() => {}} /></Provide>);
    await settle();
    expect(screen.getByRole('status').textContent).toBe('Loading your sessions…');

    await act(async () => { await vi.advanceTimersByTimeAsync(8000); });
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('The sessions saved in this browser could not be read.');
    expect(ids()).toEqual(['session-a', 'session-elsewhere']);

    // The answer does come, late: it is still the truth, and replaces the error.
    await act(async () => { answer([RECORD_A]); await Promise.resolve(); });
    await settle();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getAllByText('Scores only')).toHaveLength(1);
  });

  it('leaves no timer behind when the screen goes away while loading', async () => {
    vi.useFakeTimers();
    const fake = fakeServices({ records: [RECORD_A] });
    fake.archive.listSessions.mockImplementationOnce(() => new Promise<SessionRecord[]>(() => {}));
    const { unmount } = render(<Provide services={fake.services}><HistoryScreen onBack={() => {}} /></Provide>);
    await settle();
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
