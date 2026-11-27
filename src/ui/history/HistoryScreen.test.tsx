// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BackendUser, SessionRecord, SessionSummary } from '@/contracts';
import {
  CLOUD_REPORT_A, CLOUD_REPORT_B, RECORD_A, RECORD_A_LOCAL, RECORD_B, SUMMARY_ELSEWHERE, summaryFor,
} from '@/ui/report/fixtures';
import { formatDateTime } from '@/ui/report/format';
import { Provide, fakeServices } from '@/ui/report/testing';
import type { FakeServicesOptions } from '@/ui/report/testing';
import { HistoryScreen } from './HistoryScreen';

afterEach(cleanup);

async function mount(options: FakeServicesOptions = {}) {
  const fake = fakeServices(options);
  const onBack = vi.fn();
  render(<Provide services={fake.services}><HistoryScreen onBack={onBack} /></Provide>);
  await settle();
  return { fake, onBack };
}

/** Lets the archive and backend promises resolve inside act. */
const settle = () => act(async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); });

const rows = () => within(screen.getByRole('list', { name: 'Past sessions' })).getAllByRole('listitem');
const row = (id: string) => rows().find((li) => li.getAttribute('data-entry') === id)!;
const openButton = (id: string) => row(id).querySelector('button.hs-open') as HTMLButtonElement;

const ALL = {
  records: [RECORD_A, RECORD_B, RECORD_A_LOCAL],
  summaries: [summaryFor(CLOUD_REPORT_A), summaryFor(CLOUD_REPORT_B), SUMMARY_ELSEWHERE],
};

describe('HistoryScreen: empty and loading', () => {
  it('says so clearly when there are no sessions, and leads back to practice', async () => {
    const { onBack } = await mount();
    expect(screen.getByRole('heading', { name: 'No sessions yet' })).toBeTruthy();
    expect(screen.getByText(/Finish an interview and its report shows up here/)).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Past sessions' })).toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Start practicing' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('shows a loading line until the device has answered', async () => {
    const fake = fakeServices({ records: [RECORD_A] });
    render(<Provide services={fake.services}><HistoryScreen onBack={() => {}} /></Provide>);
    expect(screen.getByRole('status').textContent).toBe('Loading your sessions…');
    expect(screen.queryByText('No sessions yet')).toBeNull();
    await settle();
    expect(screen.queryByRole('status')).toBeNull();
    expect(rows()).toHaveLength(1);
  });

  it('goes back from the app bar', async () => {
    const { onBack } = await mount(ALL);
    fireEvent.click(screen.getByRole('button', { name: '← Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe('HistoryScreen: the list', () => {
  it('merges local sessions with synced summaries, one row per session, newest first', async () => {
    const { fake } = await mount(ALL);
    expect(fake.archive.listSessions).toHaveBeenCalledTimes(1);
    expect(fake.backend.listSummaries).toHaveBeenCalledTimes(1);
    expect(rows().map((li) => li.getAttribute('data-entry'))).toEqual([
      'session-a-local', 'session-a', 'session-b', 'session-elsewhere',
    ]);
    expect(screen.getByText('4 sessions')).toBeTruthy();
  });

  it('shows date, problem, the five scores, hints and the on-device share on each row', async () => {
    await mount(ALL);
    const b = row('session-b');
    expect(within(b).getByText('Longest Substring Without Repeating Characters')).toBeTruthy();
    expect(b.textContent).toContain(`${formatDateTime(CLOUD_REPORT_B.startedAt)} · 22:00`);
    expect(Array.from(b.querySelectorAll('.hs-dim')).map((dim) => dim.querySelectorAll('i.on').length)).toEqual([4, 3, 3, 3, 3]);
    expect(b.textContent).toContain('Clarify 4 of 4.');
    expect(b.textContent).toContain('Communicate 3 of 4.');
    expect(within(b).getByText('1 hint')).toBeTruthy();
    expect(b.querySelector('.hs-avg')!.textContent).toBe('3.2 avg');
    expect(within(b).getByText('⚡ 58% on-device')).toBeTruthy();
    expect(within(b).queryByText('Scores only')).toBeNull();

    const elsewhere = row('session-elsewhere');
    expect(within(elsewhere).getByText('Two Sum')).toBeTruthy();
    expect(within(elsewhere).getByText('2 hints')).toBeTruthy();
    expect(within(elsewhere).getByText('☁ 0% on-device')).toBeTruthy();
    expect(within(elsewhere).getByText('Scores only')).toBeTruthy();
    // Its synced scores can be deleted; the button says that this is all there is to delete here.
    expect(within(elsewhere).getByRole('button', { name: /^Delete the synced scores of Two Sum/ })).toBeTruthy();
    expect(within(b).getByRole('button', { name: /^Delete Longest Substring/ })).toBeTruthy();

    // A report an earlier version made without the cloud opens as a plain one.
    expect(within(row('session-a-local')).queryByText('Short report')).toBeNull();
    expect(within(row('session-a-local')).getByText('⚡ 94% on-device')).toBeTruthy();
  });

  it('draws the trend of the average score, oldest to newest', async () => {
    await mount(ALL);
    const chart = screen.getByRole('img');
    expect(chart.getAttribute('aria-label')).toBe('Average score per session, oldest to newest: 2.4, 3.2, 3.8, 3.8. The pass mark is 2.');
    expect(chart.querySelectorAll('circle.hs-dot')).toHaveLength(4);
    expect(chart.querySelector('polyline')!.getAttribute('points')!.split(' ')).toHaveLength(4);
    expect(screen.getByRole('heading', { name: 'Average score over time' })).toBeTruthy();
    const readout = document.querySelector('.hs-readout')!;
    expect(readout.textContent).toContain('3.8 / 4');
    expect(readout.textContent).toContain('latest of 4 scored sessions');
    fireEvent.pointerEnter(chart.querySelectorAll('.hs-hit')[0]!);
    expect(readout.textContent).toContain('2.4 / 4');
    expect(readout.textContent).toContain('Two Sum');
  });

  it('explains what is stored where, for the account that is signed in', async () => {
    await mount({ ...ALL, user: { uid: 'u', anonymous: false, name: 'Ada' } });
    expect(screen.getByText(/saved in this browser only\. Scores and timings are synced to your account/)).toBeTruthy();
    cleanup();
    await mount({ records: [RECORD_A], user: null });
    expect(screen.getByText(/You are not signed in, so no scores are synced\./)).toBeTruthy();
  });

  it('picks up synced scores when sign-in finishes after the screen opened', async () => {
    const { fake } = await mount({ records: [RECORD_A], user: null });
    expect(rows()).toHaveLength(1);
    const user: BackendUser = { uid: 'guest-2', anonymous: true, name: null };
    act(() => fake.signIn(user, [SUMMARY_ELSEWHERE]));
    await settle();
    expect(rows().map((li) => li.getAttribute('data-entry'))).toEqual(['session-a', 'session-elsewhere']);
    // Honest about where a guest's scores go: they are stored online, not only in this browser.
    expect(screen.getByText(/Scores and timings are also saved online, under this browser's guest account\./)).toBeTruthy();
  });
});

describe('HistoryScreen: opening a session', () => {
  it('shows the full report of a session saved on this device, and comes back', async () => {
    await mount(ALL);
    fireEvent.click(openButton('session-b'));
    expect(screen.getByRole('heading', { name: 'Interview report' })).toBeTruthy();
    expect(screen.getByText(/Started with brute force, reached O\(n\) after one hint\./)).toBeTruthy();
    expect(screen.getByText('Full transcript · 35 lines')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Practice again' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Past sessions' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('main'));

    fireEvent.click(screen.getByRole('button', { name: '← All sessions' }));
    expect(rows()).toHaveLength(4);
    expect(document.activeElement).toBe(openButton('session-b'));
  });

  it('opens a session from the trend chart too', async () => {
    await mount(ALL);
    fireEvent.click(screen.getByRole('img').querySelectorAll('.hs-hit')[1]!);
    expect(screen.getByText(/Started with brute force, reached O\(n\) after one hint\./)).toBeTruthy();
  });

  it('shows only the scores for a session that exists as a synced summary', async () => {
    await mount(ALL);
    fireEvent.click(openButton('session-elsewhere'));
    expect(screen.getByRole('heading', { name: 'Two Sum' })).toBeTruthy();
    const cards = within(screen.getByRole('list', { name: 'Scores' })).getAllByRole('listitem');
    expect(cards.map((c) => c.querySelector('.val')?.textContent)).toEqual(['2 / 4', '3 / 4', '3 / 4', '2 / 4', '2 / 4']);
    expect(screen.getByText(/Only the scores of this session were synced\. Its transcript, code and report are not saved in this\s+browser: they stay on the device where you practiced/)).toBeTruthy();
    expect(screen.getByText(/2 hints used/).textContent).toContain('⚡ 0 on-device and ☁ 31 cloud AI calls (0% on this device)');
    expect(screen.queryByText(/Full transcript/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete these scores' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete this session' })).toBeNull();
  });

  it('wave 11: lists and opens a record saved before Private mode was removed (interviewMode "private")', async () => {
    // Archived records keep whatever was saved: the type says 'hybrid' only, the stored data may not.
    const old = { ...RECORD_B, interviewMode: 'private' } as unknown as SessionRecord;
    await mount({ records: [old, RECORD_A] });
    expect(rows()).toHaveLength(2);
    fireEvent.click(openButton('session-b'));
    expect(screen.getByRole('heading', { name: 'Interview report' })).toBeTruthy();
    expect(screen.getByText(/Started with brute force, reached O\(n\) after one hint\./)).toBeTruthy();
    expect(screen.getByText('Full transcript · 35 lines')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Private mode|could not be read/);
    fireEvent.click(screen.getByRole('button', { name: '← All sessions' }));
    expect(rows()).toHaveLength(2);
  });

  it('shows the transcript of a session that was saved without a report', async () => {
    await mount({ records: [{ ...RECORD_A, report: null }] });
    expect(within(row('session-a')).getByText('No scores')).toBeTruthy();
    fireEvent.click(openButton('session-a'));
    expect(screen.getByText('This session was saved without a report, so only its transcript is here.')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: /Full transcript/ })).getAllByRole('listitem')).toHaveLength(RECORD_A.lines.length);
  });
});

describe('HistoryScreen: a record this build cannot read', () => {
  // Saved by some other build: the report lost the shape the contract promises.
  const broken = { ...RECORD_B, report: { ...CLOUD_REPORT_B, scores: null, solutions: undefined } } as unknown as SessionRecord;

  it('keeps the list working and the broken session deletable', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { fake } = await mount({ records: [RECORD_A, broken] });
    expect(rows().map((li) => li.getAttribute('data-entry'))).toEqual(['session-a', 'session-b']);
    expect(within(row('session-b')).getByText('No scores')).toBeTruthy();

    fireEvent.click(openButton('session-b'));
    expect(screen.getByRole('alert').textContent).toContain('This session could not be displayed.');
    expect(logged).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete this session' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await settle();
    expect(fake.archive.deleteSession).toHaveBeenCalledWith('session-b');
    expect(rows().map((li) => li.getAttribute('data-entry'))).toEqual(['session-a']);

    // The next session opens normally: the failure did not stick.
    fireEvent.click(openButton('session-a'));
    expect(screen.getByRole('heading', { name: 'Interview report' })).toBeTruthy();
  });
});

describe('HistoryScreen: delete', () => {
  const deleteButton = (id: string) => within(row(id)).getByRole('button', { name: /^Delete/ });
  const confirmButton = () => within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' });
  const ids = () => rows().map((li) => li.getAttribute('data-entry'));

  it('asks first, and does nothing on Cancel or Escape', async () => {
    const { fake } = await mount(ALL);
    fireEvent.click(deleteButton('session-a-local'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Delete this session?' })).toBeTruthy();
    expect(dialog.textContent).toContain('removed from this browser and cannot be recovered');
    expect(document.activeElement).toBe(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(deleteButton('session-a-local'));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await settle();
    expect(fake.archive.deleteSession).not.toHaveBeenCalled();
    expect(fake.backend.deleteSummary).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(4);
  });

  it('removes the local record and its synced scores after the confirm', async () => {
    const { fake } = await mount(ALL);
    fireEvent.click(deleteButton('session-b'));
    expect(screen.getByRole('dialog').textContent).toContain('Any scores synced for it are deleted too.');
    fireEvent.click(confirmButton());
    await settle();
    expect(fake.archive.deleteSession.mock.calls).toEqual([['session-b']]);
    expect(fake.backend.deleteSummary.mock.calls).toEqual([['session-b']]);
    // This browser's copy goes first: if that fails, nothing else is touched.
    expect(fake.archive.deleteSession.mock.invocationCallOrder[0]!).toBeLessThan(fake.backend.deleteSummary.mock.invocationCallOrder[0]!);
    expect(screen.queryByRole('dialog')).toBeNull();
    // The row is gone for good: it does not come back as "Scores only".
    expect(ids()).toEqual(['session-a-local', 'session-a', 'session-elsewhere']);
    expect(document.activeElement).toBe(screen.getByRole('main'));
    expect(await fake.services.backend.listSummaries()).toHaveLength(2);
  });

  it('deletes the synced scores of a session that is not saved in this browser', async () => {
    const { fake } = await mount(ALL);
    fireEvent.click(deleteButton('session-elsewhere'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Delete these synced scores?' })).toBeTruthy();
    expect(dialog.textContent).toContain('Only its scores are in your synced history');
    expect(dialog.textContent).toContain('A full copy of the session on another device is not touched.');
    expect(dialog.textContent).not.toContain('removed from this browser');
    fireEvent.click(confirmButton());
    await settle();
    expect(fake.backend.deleteSummary.mock.calls).toEqual([['session-elsewhere']]);
    expect(fake.archive.deleteSession).not.toHaveBeenCalled();
    expect(ids()).toEqual(['session-a-local', 'session-a', 'session-b']);
  });

  it('asks the backend even when no synced copy is listed yet, and promises nothing when signed out', async () => {
    // Never synced as far as this screen knows: the delete is still passed on (it does nothing without a user).
    const { fake } = await mount({ records: [RECORD_A, RECORD_A_LOCAL], user: null });
    fireEvent.click(deleteButton('session-a'));
    expect(screen.getByRole('dialog').textContent).not.toMatch(/synced/);
    fireEvent.click(confirmButton());
    await settle();
    expect(fake.archive.deleteSession).toHaveBeenCalledWith('session-a');
    expect(fake.backend.deleteSummary).toHaveBeenCalledWith('session-a');
    expect(ids()).toEqual(['session-a-local']);
  });

  it('can delete from the opened session and returns to the list', async () => {
    const { fake } = await mount({ records: [RECORD_A, RECORD_A_LOCAL] });
    fireEvent.click(openButton('session-a'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete this session' }));
    fireEvent.click(confirmButton());
    await settle();
    expect(fake.archive.deleteSession).toHaveBeenCalledWith('session-a');
    expect(ids()).toEqual(['session-a-local']);
  });

  it('can delete an opened scores-only session and returns to the list', async () => {
    const { fake } = await mount(ALL);
    fireEvent.click(openButton('session-elsewhere'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete these scores' }));
    fireEvent.click(confirmButton());
    await settle();
    expect(fake.backend.deleteSummary).toHaveBeenCalledWith('session-elsewhere');
    expect(ids()).toEqual(['session-a-local', 'session-a', 'session-b']);
  });

  it('keeps the session and its synced scores, and says so, when the delete fails', async () => {
    const { fake } = await mount(ALL);
    fake.archive.deleteSession.mockRejectedValueOnce(new Error('blocked'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    fireEvent.click(deleteButton('session-a'));
    const confirm = confirmButton();
    fireEvent.click(confirm);
    fireEvent.click(confirm); // a double click must not delete twice
    await settle();
    expect(fake.archive.deleteSession).toHaveBeenCalledTimes(1);
    expect(fake.backend.deleteSummary).not.toHaveBeenCalled();
    expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toBe('The session could not be deleted. Try again.');
    expect(logged).toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(rows()).toHaveLength(4);
    expect(within(row('session-a')).queryByText('Scores only')).toBeNull();
  });

  it('says what is left when only the synced scores could not be deleted, and can try those again', async () => {
    const { fake } = await mount(ALL);
    // Against the contract (it never rejects), but a half-finished delete must not look finished.
    fake.backend.deleteSummary.mockRejectedValueOnce(new Error('permission-denied'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fireEvent.click(deleteButton('session-b'));
    fireEvent.click(confirmButton());
    await settle();
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('alert').textContent).toBe('The session was removed from this browser, but its synced scores could not be deleted. Try again.');
    expect(within(dialog).getByRole('heading', { name: 'Delete these synced scores?' })).toBeTruthy();
    expect(within(row('session-b')).getByText('Scores only')).toBeTruthy();

    fireEvent.click(confirmButton());
    await settle();
    expect(fake.archive.deleteSession).toHaveBeenCalledTimes(1);
    expect(fake.backend.deleteSummary).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(ids()).toEqual(['session-a-local', 'session-a', 'session-elsewhere']);
  });

  it('does not report a failure for synced scores that were never known to exist', async () => {
    const { fake } = await mount({ records: [RECORD_A_LOCAL], summaries: [] });
    fake.backend.deleteSummary.mockRejectedValueOnce(new Error('Firebase did not start'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fireEvent.click(deleteButton('session-a-local'));
    fireEvent.click(confirmButton());
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { name: 'No sessions yet' })).toBeTruthy();
  });

  it('does not bring a deleted session back when an older answer arrives late', async () => {
    const { fake } = await mount(ALL);
    // A list requested before the delete (sign-in finishing) answers after it, still holding the row.
    let answer: (list: SessionSummary[]) => void = () => {};
    fake.backend.listSummaries.mockImplementationOnce(() => new Promise<SessionSummary[]>((resolve) => { answer = resolve; }));
    act(() => fake.signIn({ uid: 'guest-1', anonymous: true, name: null }, ALL.summaries));
    fireEvent.click(deleteButton('session-b'));
    fireEvent.click(confirmButton());
    await settle();
    expect(ids()).toEqual(['session-a-local', 'session-a', 'session-elsewhere']);
    await act(async () => { answer(ALL.summaries); await Promise.resolve(); });
    await settle();
    expect(ids()).toEqual(['session-a-local', 'session-a', 'session-elsewhere']);
  });

  it('ignores a delete that finishes after the screen is gone', async () => {
    const fake = fakeServices(ALL);
    let finish: () => void = () => {};
    fake.archive.deleteSession.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { unmount } = render(<Provide services={fake.services}><HistoryScreen onBack={() => {}} /></Provide>);
    await settle();
    fireEvent.click(deleteButton('session-a'));
    fireEvent.click(confirmButton());
    await settle();
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Deleting…' }).getAttribute('aria-disabled')).toBe('true');
    // Escape and Cancel wait for the answer: the dialog does not vanish over a running delete.
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    unmount();
    await act(async () => { finish(); await Promise.resolve(); });
    await settle();
    // The delete it started is still carried through to the synced copy.
    expect(fake.backend.deleteSummary).toHaveBeenCalledWith('session-a');
    expect(logged).not.toHaveBeenCalled();
  });
});

describe('HistoryScreen: failures', () => {
  it('still shows synced scores when the device storage cannot be read, and can retry', async () => {
    const fake = fakeServices(ALL);
    fake.archive.listSessions.mockRejectedValueOnce(new Error('IndexedDB is not available'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<Provide services={fake.services}><HistoryScreen onBack={() => {}} /></Provide>);
    await settle();
    expect(screen.getByRole('alert').textContent).toContain('The sessions saved in this browser could not be read.');
    expect(logged).toHaveBeenCalled();
    expect(rows()).toHaveLength(3);
    expect(rows().every((li) => li.textContent?.includes('Scores only'))).toBe(true);
    // Nobody knows what these sessions still have in this browser: nothing can be deleted blind.
    expect(screen.queryByRole('button', { name: /^Delete/ })).toBeNull();

    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Try again' }));
    await settle();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(rows()).toHaveLength(4);
  });

  it('shows the device sessions even if the synced scores cannot be read', async () => {
    const fake = fakeServices({ records: [RECORD_A] });
    fake.backend.listSummaries.mockRejectedValueOnce(new Error('permission-denied'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<Provide services={fake.services}><HistoryScreen onBack={() => {}} /></Provide>);
    await settle();
    expect(rows()).toHaveLength(1);
  });

  it('ignores answers that arrive after the screen is gone', async () => {
    const fake = fakeServices(ALL);
    const { unmount } = render(<Provide services={fake.services}><HistoryScreen onBack={() => {}} /></Provide>);
    unmount();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    await settle();
    expect(logged).not.toHaveBeenCalled();
    expect(fake.backend.onUser).toHaveBeenCalledTimes(1);
  });
});
