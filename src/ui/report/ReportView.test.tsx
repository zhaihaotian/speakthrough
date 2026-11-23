// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_METER } from '@/contracts';
import type { MeterSnapshot, Report, TranscriptLine } from '@/contracts';
import { CLOUD_REPORT_A, CLOUD_REPORT_B, LINES_A, LINES_B, LOCAL_REPORT_A, at } from './fixtures';
import { reportToMarkdown } from './markdown';
import { ReportView } from './ReportView';
import { ScoreCards } from './sections/ScoreCards';
import { Provide, fakeServices, fakeSpeaker } from './testing';
import type { FakeSpeaker } from './testing';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function show(report: Report, lines: TranscriptLine[], options: { onAgain?: () => void; speaker?: FakeSpeaker } = {}) {
  const speaker = options.speaker ?? fakeSpeaker();
  const { services } = fakeServices({ speaker: speaker.speaker });
  const view = render(<Provide services={services}><ReportView report={report} lines={lines} onAgain={options.onAgain} /></Provide>);
  return { ...view, speaker };
}

const headings = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
const card = (title: string | RegExp) => screen.getByRole('region', { name: title });

/** Flushes promise chains (clipboard, speaker) inside act. */
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe('ReportView: cloud report', () => {
  it('shows the header with title, duration, pass mark and the cloud tag', () => {
    show(CLOUD_REPORT_B, LINES_B);
    expect(screen.getByRole('heading', { level: 2, name: 'Interview report' })).toBeTruthy();
    expect(screen.getByText('Longest Substring Without Repeating Characters · 22:00 · pass mark is 2 on every dimension')).toBeTruthy();
    expect(screen.getByText('☁ Cloud report').getAttribute('data-source')).toBe('cloud');
    expect(screen.getByText(/strict interviewer · one problem in 45 minutes/)).toBeTruthy();
  });

  it('shows the five score cards in order with value, pips and evidence', () => {
    show(CLOUD_REPORT_B, LINES_B);
    const cards = within(screen.getByRole('list', { name: 'Scores' })).getAllByRole('listitem');
    expect(cards.map((c) => c.querySelector('.name')?.textContent)).toEqual(['Clarify', 'Solve', 'Code', 'Verify', 'Communicate']);
    expect(cards.map((c) => c.querySelector('.val')?.textContent)).toEqual(['4 / 4', '3 / 4', '3 / 4', '3 / 4', '3 / 4']);
    expect(cards.map((c) => c.querySelectorAll('.pips i.on').length)).toEqual([4, 3, 3, 3, 3]);
    expect(within(cards[1]!).getByText(/Started with brute force, reached O\(n\) after one hint\./)).toBeTruthy();
    expect(screen.getByText('At or above the pass mark on all five dimensions.')).toBeTruthy();
    expect(screen.getByText(CLOUD_REPORT_B.summary)).toBeTruthy();
  });

  it('renders every section of the walkthrough report', () => {
    show(CLOUD_REPORT_B, LINES_B);
    expect(headings()).toEqual([
      'Overall', 'Your solutions', 'Say it better · English coaching (not scored)',
      'How a fluent speaker would explain it', 'Phrases you asked for', 'Checklist · who covered it',
      'Where the AI ran', 'Next time', 'Your self-assessment', `Full transcript · ${LINES_B.length} lines`,
    ]);
    expect(within(card('Next time')).getByText(CLOUD_REPORT_B.nextTime)).toBeTruthy();
    expect(within(card('Your self-assessment')).getByText(CLOUD_REPORT_B.selfAssessment!)).toBeTruthy();
  });

  it('lists each version with its tests, and the code on request', () => {
    show(CLOUD_REPORT_B, LINES_B);
    const solutions = card('Your solutions');
    expect(within(solutions).getByText('Brute force · O(n²) time')).toBeTruthy();
    expect(within(solutions).getByText(/13 \/ 13 hidden tests passed · too slow on the large input/)).toBeTruthy();
    expect(within(solutions).getByText('Version 2')).toBeTruthy();
    expect(within(solutions).getByText(/9 \/ 13 hidden tests passed · first failing case: "abba": expected 2, got 3/)).toBeTruthy();
    // Only the version that passed everything in time gets the tick.
    const results = Array.from(solutions.querySelectorAll('.solrow .meta')).slice(0, 3);
    expect(results.map((el) => el.className.includes('rp-pass'))).toEqual([false, false, true]);
    expect(results[2]!.textContent).toBe('✓ 13 / 13 hidden tests passed');
    expect(within(solutions).getByText('Follow-up: What if the string came in as a stream, too large to keep in memory?')).toBeTruthy();

    expect(within(solutions).queryByRole('region', { name: 'Code of version 2' })).toBeNull();
    const toggle = within(solutions).getByRole('button', { name: /Show the code of v2/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    const code = within(solutions).getByRole('region', { name: 'Code of version 2' });
    expect(code.textContent).toContain('left = last_seen[ch] + 1');
    expect(code.querySelectorAll('.ln')).toHaveLength(10);
    fireEvent.click(within(solutions).getByRole('button', { name: /Hide the code of v2/ }));
    expect(within(solutions).queryByRole('region', { name: 'Code of version 2' })).toBeNull();
  });

  it('shows the coaching and the phrases asked for in Chinese', () => {
    show(CLOUD_REPORT_B, LINES_B);
    const coaching = card(/Say it better/);
    expect(within(coaching).getByText('because we only go one time')).toBeTruthy();
    expect(within(coaching).getByText('because we scan the string once')).toBeTruthy();
    expect(within(coaching).getByText('more natural')).toBeTruthy();
    const phrases = card('Phrases you asked for');
    expect(within(phrases).getByText('一旦遇到重复的字符，就停止往右扩展').getAttribute('lang')).toBe('zh-CN');
    expect(within(phrases).getByText('Or: I stop expanding once I see a duplicate.')).toBeTruthy();
  });

  it('says who covered each checklist item, with the time', () => {
    show(CLOUD_REPORT_B, LINES_B);
    const rows = within(card(/Checklist/)).getAllByRole('listitem');
    expect(rows).toHaveLength(7);
    expect(rows[0]!.textContent).toContain('Clarified the problem');
    expect(within(rows[0]!).getByText('unprompted')).toBeTruthy();
    expect(within(rows[0]!).getByRole('button', { name: 'Show 01:05 in the transcript' })).toBeTruthy();
    expect(within(rows[2]!).getByText('after being asked')).toBeTruthy();
    // The hidden tests and the follow-up are not "prompted" or "unprompted".
    expect(within(rows[5]!).queryByText(/unprompted|after being asked/)).toBeNull();
    expect(within(card(/Checklist/)).getByText('2 unprompted · 3 after being asked · 0 not covered · 1 hint used')).toBeTruthy();
  });

  it('marks uncovered checklist items', () => {
    const report = { ...CLOUD_REPORT_A, checklist: CLOUD_REPORT_A.checklist.filter((r) => r.item !== 'followUp') };
    show(report, LINES_A);
    const rows = within(card(/Checklist/)).getAllByRole('listitem');
    expect(rows).toHaveLength(7);
    expect(rows[6]!.textContent).toContain('Follow-up discussed');
    expect(rows[6]!.textContent).toContain('not covered');
    expect(rows[6]!.className).not.toContain('on');
  });

  it('shows where the AI ran from the recorded numbers only', () => {
    show(CLOUD_REPORT_B, LINES_B);
    const hybrid = card('Where the AI ran');
    expect(within(hybrid).getByText('⚡ 23 on-device · avg 0.6s')).toBeTruthy();
    expect(within(hybrid).getByText('☁ 2 cloud · avg 3.2s')).toBeTruthy();
    expect(within(hybrid).getByText('3 rule decisions')).toBeTruthy();
    expect(hybrid.textContent).toContain('92% of the AI model calls ran on this device.');
    expect(hybrid.textContent).toContain(CLOUD_REPORT_B.cloudNote);
    fireEvent.click(within(hybrid).getByRole('button', { name: /Show the count per task/ }));
    const row = within(hybrid).getByRole('row', { name: /Understanding what you said/ });
    expect(within(row).getAllByRole('cell').map((c) => c.textContent)).toEqual(['13', '0', '2']);
  });

  it('lists the voice apart, and computes the share over on-device and cloud inference only', () => {
    show(CLOUD_REPORT_B, LINES_B);
    const hybrid = card('Where the AI ran');
    expect(within(hybrid).getByText('🔊 14 voice lines · avg 0.8s to first audio')).toBeTruthy();
    // 23 of 25 inference calls. Counting the 14 spoken lines as cloud calls would make it 59%.
    expect(hybrid.textContent).toContain('92% of the AI model calls ran on this device.');
    expect(hybrid.textContent).toContain("A cloud voice read 14 of the interviewer's lines aloud; that is counted on its own, not as cloud inference.");
    fireEvent.click(within(hybrid).getByRole('button', { name: /Show the count per task/ }));
    // The cloud column is inference: the spoken lines are not a row in it.
    expect(within(hybrid).queryByRole('row', { name: /Interviewer voice/ })).toBeNull();
    const cloudColumn = within(hybrid).getAllByRole('row').slice(1).map((r) => Number(within(r).getAllByRole('cell')[1]!.textContent));
    expect(cloudColumn.reduce((a, b) => a + b, 0)).toBe(2);
  });

  it('shows no voice badge when no line was spoken by the cloud voice', () => {
    const hybrid: MeterSnapshot = { ...CLOUD_REPORT_A.hybrid, voice: 0, avgVoiceMs: null, byTask: { ...CLOUD_REPORT_A.hybrid.byTask, speak: undefined } };
    show({ ...CLOUD_REPORT_A, hybrid }, LINES_A);
    expect(card('Where the AI ran').textContent).not.toMatch(/🔊|voice line|cloud voice/);
    expect(card('Where the AI ran').textContent).toContain('88% of the AI model calls ran on this device.');
  });

  it('reads a session saved before the voice was counted apart', () => {
    const saved = {
      onDevice: 21, cloud: 11, rule: 0, avgOnDeviceMs: 1600, avgCloudMs: 1400,
      byTask: {
        classifyUtterance: { onDevice: 21, cloud: 0, rule: 0 },
        reviewCode: { onDevice: 0, cloud: 1, rule: 0 },
        finalReport: { onDevice: 0, cloud: 1, rule: 0 },
        speak: { onDevice: 0, cloud: 9, rule: 0 },
      },
    } as unknown as MeterSnapshot;
    show({ ...CLOUD_REPORT_A, hybrid: saved }, LINES_A);
    const hybrid = card('Where the AI ran');
    expect(within(hybrid).getByText('⚡ 21 on-device · avg 1.6s')).toBeTruthy();
    expect(within(hybrid).getByText('☁ 2 cloud')).toBeTruthy();
    expect(within(hybrid).getByText('🔊 9 voice lines')).toBeTruthy();
    expect(hybrid.textContent).toContain('91% of the AI model calls ran on this device.');
    expect(hybrid.textContent).not.toMatch(/undefined|NaN/);
  });

  it('follows whatever the meter recorded, including nothing at all', () => {
    const report: Report = { ...CLOUD_REPORT_A, hybrid: EMPTY_METER };
    show(report, LINES_A);
    const hybrid = card('Where the AI ran');
    expect(within(hybrid).getByText('⚡ 0 on-device')).toBeTruthy();
    expect(within(hybrid).getByText('☁ 0 cloud')).toBeTruthy();
    expect(hybrid.textContent).toContain('No AI model calls were recorded for this session.');
    expect(hybrid.textContent).not.toMatch(/🔊|voice line|cloud voice/);
    expect(within(hybrid).queryByRole('button')).toBeNull();
  });

  it('flags a dimension under the pass mark', () => {
    const report: Report = { ...CLOUD_REPORT_A, scores: CLOUD_REPORT_A.scores.map((s) => (s.dimension === 'verify' ? { ...s, score: 1 } : s)) };
    show(report, LINES_A);
    const cards = within(screen.getByRole('list', { name: 'Scores' })).getAllByRole('listitem');
    expect(within(cards[3]!).getByText('Below the pass mark')).toBeTruthy();
    expect(within(cards[0]!).queryByText('Below the pass mark')).toBeNull();
    expect(screen.getByText('Below the pass mark on Verify.')).toBeTruthy();
  });

  it('offers Practice again only when the caller can do it', () => {
    const onAgain = vi.fn();
    show(CLOUD_REPORT_A, LINES_A, { onAgain });
    fireEvent.click(screen.getByRole('button', { name: 'Practice again' }));
    expect(onAgain).toHaveBeenCalledTimes(1);
    cleanup();
    show(CLOUD_REPORT_A, LINES_A);
    expect(screen.queryByRole('button', { name: 'Practice again' })).toBeNull();
  });
});

describe('ReportView: short on-device report', () => {
  it('hides the sections only the cloud writes instead of showing empty boxes', () => {
    show(LOCAL_REPORT_A, LINES_A);
    // "Next time" stays: the on-device report takes it from a fixed rule.
    expect(headings()).toEqual([
      'Overall', 'Your solutions', 'Say it better · English coaching (not scored)', 'Phrases you asked for',
      'Checklist · who covered it', 'Where the AI ran', 'Next time', 'Your self-assessment', `Full transcript · ${LINES_A.length} lines`,
    ]);
    expect(screen.queryByText('How a fluent speaker would explain it')).toBeNull();
    expect(screen.queryByRole('button', { name: /Listen/ })).toBeNull();
    expect(within(card('Next time')).getByText(LOCAL_REPORT_A.nextTime)).toBeTruthy();
  });

  it('shows no empty "Next time" box when there is no advice', () => {
    show({ ...LOCAL_REPORT_A, nextTime: '  ' }, LINES_A);
    expect(screen.queryByText('Next time')).toBeNull();
  });

  it('says it is the on-device report and how it was scored', () => {
    show(LOCAL_REPORT_A, LINES_A);
    expect(screen.getByText('On-device report · fixed rules').getAttribute('data-source')).toBe('local');
    expect(screen.queryByText('☁ Cloud report')).toBeNull();
    expect(screen.getByText(/Scored on this device by fixed rules, not by an AI model\./)).toBeTruthy();
    expect(within(card('Where the AI ran')).getByText('☁ 1 cloud · avg 3.0s')).toBeTruthy();
  });

  it('drops the coaching card too when no tip was collected', () => {
    show({ ...LOCAL_REPORT_A, sayItBetter: [], howToSay: [], selfAssessment: null, nextTime: '' }, LINES_A);
    expect(headings()).toEqual([
      'Overall', 'Your solutions', 'Checklist · who covered it', 'Where the AI ran', `Full transcript · ${LINES_A.length} lines`,
    ]);
  });

  it('tells a cloud report with no rewrites apart from a missing section', () => {
    show({ ...CLOUD_REPORT_A, sayItBetter: [] }, LINES_A);
    expect(within(card(/Say it better/)).getByText('No rewrites were suggested for this session.')).toBeTruthy();
  });
});

describe('ReportView: time links and transcript', () => {
  it('calls back with the second the evidence points at', () => {
    const onJump = vi.fn();
    render(<ScoreCards scores={CLOUD_REPORT_A.scores} onJump={onJump} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show 02:40 in the transcript' }));
    expect(onJump).toHaveBeenLastCalledWith(160);
    fireEvent.click(screen.getByRole('button', { name: 'Show 07:00 in the transcript' }));
    expect(onJump).toHaveBeenLastCalledWith(420);
    expect(onJump).toHaveBeenCalledTimes(2);
  });

  it('keeps the transcript closed until asked, then shows tags, sources and time stamps', () => {
    show(CLOUD_REPORT_B, LINES_B);
    const transcript = card(/Full transcript/);
    expect(within(transcript).queryByRole('list')).toBeNull();
    fireEvent.click(within(transcript).getByRole('button', { name: /Show the transcript/ }));
    const lines = within(transcript).getAllByRole('listitem');
    expect(lines).toHaveLength(LINES_B.length);
    expect(lines[2]!.textContent).toContain('01:05');
    expect(within(lines[2]!).getByText('question')).toBeTruthy();
    expect(lines[3]!.textContent).toContain('⚡ on-device · 0.7s');
    const hint = lines.find((l) => l.textContent?.includes('Think about it this way'))!;
    expect(within(hint).getByText('Hint 1')).toBeTruthy();
    const typed = lines.find((l) => l.textContent?.includes('could you say that more slowly'))!;
    expect(within(typed).getByText('typed')).toBeTruthy();
    const system = lines.find((l) => l.textContent?.includes('No talking or typing for 90 seconds'))!;
    expect(system.className).toContain('sys');
    fireEvent.click(within(transcript).getByRole('button', { name: /Hide the transcript/ }));
    expect(within(transcript).queryByRole('list')).toBeNull();
  });

  it('opens the transcript at the nearest line when a time link is pressed', () => {
    show(CLOUD_REPORT_B, LINES_B);
    const scrolled: Element[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) { scrolled.push(this); };
    try {
      // Verify's evidence is at 15:50: the candidate tracing "abba".
      const verify = within(screen.getByRole('list', { name: 'Scores' })).getAllByRole('listitem')[3]!;
      fireEvent.click(within(verify).getByRole('button', { name: 'Show 15:50 in the transcript' }));
      const target = card(/Full transcript/).querySelector('[aria-current="true"]')!;
      expect(target.textContent).toContain('At the second b, left jumps to 2.');
      expect(target.getAttribute('data-line-id')).toBe(LINES_B.find((l) => l.t === at('15:50'))!.id);
      expect(scrolled).toEqual([target]);
      expect(document.activeElement).toBe(target);

      // A second jump moves the mark; 08:10 is the "I'm done" of version 1.
      fireEvent.click(within(card('Your solutions')).getByRole('button', { name: 'Show 08:10 in the transcript' }));
      const marked = card(/Full transcript/).querySelectorAll('[aria-current="true"]');
      expect(marked).toHaveLength(1);
      expect(marked[0]!.textContent).toContain("I think I'm done.");
      expect(scrolled).toHaveLength(2);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('shows plain time stamps when there is no transcript to jump to', () => {
    show(CLOUD_REPORT_A, []);
    expect(screen.queryByRole('button', { name: /in the transcript/ })).toBeNull();
    expect(within(screen.getByRole('list', { name: 'Scores' })).getByText('01:05')).toBeTruthy();
    expect(within(card(/Full transcript/)).getByText('No transcript was saved for this session.')).toBeTruthy();
  });
});

describe('ReportView: Copy as Markdown', () => {
  function clipboard(writeText: (text: string) => Promise<void>) {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  }

  it('copies the report as Markdown and confirms it', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn(async (_text: string) => {});
    clipboard(writeText);
    show(CLOUD_REPORT_B, LINES_B);
    fireEvent.click(screen.getByRole('button', { name: 'Copy as Markdown' }));
    await settle();
    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = writeText.mock.calls[0]![0];
    expect(copied).toBe(reportToMarkdown(CLOUD_REPORT_B, LINES_B));
    expect(copied).toContain('# Interview report: Longest Substring Without Repeating Characters');
    expect(copied).toContain('| Verify | 3 / 4 | Traced "abba" when asked and fixed the bug yourself. | 15:50 |');
    const status = within(screen.getByRole('button', { name: 'Copy as Markdown' }).parentElement!).getByRole('status');
    expect(status.textContent).toBe('Copied to the clipboard');
    act(() => { vi.advanceTimersByTime(3000); });
    expect(status.textContent).toBe('');
  });

  it('offers the text for a manual copy when the clipboard is blocked', async () => {
    clipboard(vi.fn(async () => { throw new Error('NotAllowedError'); }));
    show(LOCAL_REPORT_A, LINES_A);
    fireEvent.click(screen.getByRole('button', { name: 'Copy as Markdown' }));
    await settle();
    const box = screen.getByRole('textbox', { name: 'Report as Markdown' }) as HTMLTextAreaElement;
    expect(box.value).toBe(reportToMarkdown(LOCAL_REPORT_A, LINES_A));
    expect(screen.getByText(/did not allow access to the clipboard/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('textbox', { name: 'Report as Markdown' })).toBeNull();
  });
});

describe('ReportView: Listen', () => {
  const fluent = () => card('How a fluent speaker would explain it');

  it('reads the fluent walkthrough with the speaker service and can be stopped', async () => {
    const { speaker } = show(CLOUD_REPORT_A, LINES_A);
    expect(within(fluent()).getByText(CLOUD_REPORT_A.nativeWalkthrough)).toBeTruthy();
    fireEvent.click(within(fluent()).getByRole('button', { name: /^Listen/ }));
    expect(speaker.speaker.speak).toHaveBeenCalledWith(CLOUD_REPORT_A.nativeWalkthrough, { rate: 1 });
    await settle();
    expect(within(fluent()).getByRole('status').textContent).toBe('Playing');
    fireEvent.click(within(fluent()).getByRole('button', { name: /Stop/ }));
    expect(speaker.speaker.stop).toHaveBeenCalledTimes(1);
    await settle();
    expect(within(fluent()).getByRole('button', { name: /^Listen/ })).toBeTruthy();
  });

  it('plays more slowly on request and returns to idle when playback ends', async () => {
    const { speaker } = show(CLOUD_REPORT_A, LINES_A);
    fireEvent.click(within(fluent()).getByRole('button', { name: /Slower/ }));
    expect(speaker.speaker.speak).toHaveBeenCalledWith(CLOUD_REPORT_A.nativeWalkthrough, { rate: 0.8 });
    await settle();
    expect(within(fluent()).getByRole('status').textContent).toBe('Playing at 0.8× speed');
    act(() => speaker.setState('loading'));
    expect(within(fluent()).getByRole('status').textContent).toBe('Getting the voice ready…');
    await act(async () => { speaker.finish(); await Promise.resolve(); });
    await settle();
    expect(within(fluent()).getByRole('button', { name: /Slower/ })).toBeTruthy();
    expect(speaker.speaker.setMuted).not.toHaveBeenCalled();
  });

  it('never switches a muted voice on by itself: it says why nothing played and offers to', async () => {
    const speaker = fakeSpeaker({ muted: true });
    const { services } = fakeServices({ speaker: speaker.speaker });
    services.updateSettings({ voiceMuted: true });
    render(<Provide services={services}><ReportView report={CLOUD_REPORT_A} lines={LINES_A} /></Provide>);
    fireEvent.click(within(fluent()).getByRole('button', { name: /^Listen/ }));
    await settle();
    expect(speaker.speaker.speak).toHaveBeenCalledTimes(1);
    expect(speaker.speaker.setMuted).not.toHaveBeenCalled();
    expect(within(fluent()).getByRole('status').textContent).toMatch(/Nothing was played/);

    fireEvent.click(within(fluent()).getByRole('button', { name: 'Switch the voice on and listen' }));
    expect(services.settings().voiceMuted).toBe(false);
    expect(speaker.speaker.setMuted.mock.calls).toEqual([[false]]);
    expect(speaker.speaker.speak).toHaveBeenCalledTimes(2);
    await settle();
    expect(within(fluent()).getByRole('status').textContent).toBe('Playing');
    await act(async () => { speaker.finish(); await Promise.resolve(); });
    await settle();
    // Still on: the user chose that, and nothing mutes it again behind their back.
    expect(speaker.muted()).toBe(false);
    expect(within(fluent()).queryByRole('button', { name: 'Switch the voice on and listen' })).toBeNull();
  });

  it('says so when the device has no voice or playback fails', async () => {
    const silent = fakeSpeaker({ voice: 'none' });
    show(CLOUD_REPORT_A, LINES_A, { speaker: silent });
    fireEvent.click(within(fluent()).getByRole('button', { name: /^Listen/ }));
    await settle();
    fireEvent.click(within(fluent()).getByRole('button', { name: 'Switch the voice on and listen' }));
    await settle();
    expect(within(fluent()).getByRole('status').textContent).toBe('No voice is available on this device right now.');
    expect(within(fluent()).queryByRole('button', { name: 'Switch the voice on and listen' })).toBeNull();

    cleanup();
    show(CLOUD_REPORT_A, LINES_A, { speaker: fakeSpeaker({ fail: true }) });
    fireEvent.click(within(fluent()).getByRole('button', { name: /^Listen/ }));
    await settle();
    expect(within(fluent()).getByRole('status').textContent).toBe('The audio could not be played. Try again.');
  });

  it('stops the voice when the report is closed mid-playback, and only then', async () => {
    const speaker = fakeSpeaker();
    const { unmount } = show(CLOUD_REPORT_A, LINES_A, { speaker });
    fireEvent.click(within(fluent()).getByRole('button', { name: /^Listen/ }));
    await settle();
    unmount();
    await settle();
    expect(speaker.speaker.stop).toHaveBeenCalledTimes(1);

    const idle = fakeSpeaker();
    show(CLOUD_REPORT_A, LINES_A, { speaker: idle }).unmount();
    expect(idle.speaker.stop).not.toHaveBeenCalled();
  });
});
