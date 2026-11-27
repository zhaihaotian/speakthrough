// @vitest-environment happy-dom
// Wave 2 outsider review: each test here was written to fail against the first version of the module.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SolutionVersion } from '@/contracts';
import { CLOUD_REPORT_A, CLOUD_REPORT_B, LINES_A, LINES_B, PAYLOAD_A, at, viewFor } from './fixtures';
import { testsLine, versionPassed } from './format';
import { reportToMarkdown } from './markdown';
import { ReportScreen } from './ReportScreen';
import { ReportView } from './ReportView';
import { Provide, fakeServices, fakeSession } from './testing';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('review: versions the hidden tests never ran on', () => {
  const [, , v3] = CLOUD_REPORT_B.solutions;
  const base = v3 as SolutionVersion;

  it('does not call a syntax error a "failing case" of 0 passed tests', () => {
    // What the session saves when the code does not load (src/session/versions.ts).
    const broken = { ...base, passed: 0, total: 13, firstFail: 'did not run: SyntaxError: invalid syntax (line 3)' };
    expect(testsLine(broken)).toBe('The code did not run, so no hidden test was tried · SyntaxError: invalid syntax (line 3)');
    expect(versionPassed(broken)).toBe(false);
  });

  it('says once that the runner failed, in plain words', () => {
    const untested = { ...base, passed: 0, total: 0, firstFail: 'not tested: Python could not be loaded' };
    expect(testsLine(untested)).toBe('The hidden tests could not run · Python could not be loaded');
    expect(testsLine({ ...untested, firstFail: null })).toBe('The hidden tests did not run on this version');
  });
});

describe('review: the report does not claim more than the session recorded', () => {
  it('does not say a follow-up was discussed when the checklist says it was not', () => {
    // End pressed right after the follow-up question: it was asked, never discussed.
    const report = {
      ...CLOUD_REPORT_A,
      checklist: CLOUD_REPORT_A.checklist.map((row) => (row.item === 'followUp' ? { ...row, state: null } : row)),
    };
    const { services } = fakeServices();
    render(<Provide services={services}><ReportView report={report} lines={LINES_A} /></Provide>);
    const solutions = screen.getByRole('region', { name: 'Your solutions' });
    expect(within(solutions).getByText('Follow-up: What if each character may appear at most twice in the window?')).toBeTruthy();
    expect(within(solutions).getByText('Asked by the interviewer')).toBeTruthy();
    expect(solutions.textContent).not.toMatch(/discussed/i);
    const md = reportToMarkdown(report, LINES_A);
    expect(md).toContain('### Follow-ups asked\n\n- What if each character may appear at most twice in the window?');
    expect(md).toContain('- [ ] Follow-up discussed: not covered');
    expect(md).not.toContain('Follow-ups discussed');
  });
});

describe('review: a busy cloud is waited for, never swapped', () => {
  it('shows the retry note and no way to a different report', () => {
    const session = fakeSession(viewFor({ state: 'generating', payload: PAYLOAD_A, note: 'The cloud model is busy. Trying again (2 of 3)…' }));
    const { services } = fakeServices();
    render(<Provide services={services}><ReportScreen session={session.store} onAgain={() => {}} onHistory={() => {}} /></Provide>);
    expect(screen.getByRole('status').textContent).toContain('Trying again (2 of 3)');
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });
});

describe('review: a report with no scores', () => {
  it('does not call "no scores at all" a pass', () => {
    const { services } = fakeServices();
    render(<Provide services={services}><ReportView report={{ ...CLOUD_REPORT_A, scores: [] }} lines={LINES_A} /></Provide>);
    const overall = screen.getByRole('region', { name: 'Overall' });
    expect(overall.textContent).not.toMatch(/pass mark/);
    expect(overall.textContent).toContain('No dimension was scored in this report.');
  });
});

describe('review: time links that land on a system note', () => {
  it('marks the line it jumped to as current, whoever the line belongs to', () => {
    const { services } = fakeServices();
    // The line nearest to 10:51 is the system note "No talking or typing for 90 seconds" (10:50).
    const report = { ...CLOUD_REPORT_B, scores: CLOUD_REPORT_B.scores.map((s) => (s.dimension === 'communicate' ? { ...s, atSec: at('10:50') } : s)) };
    render(<Provide services={services}><ReportView report={report} lines={LINES_B} /></Provide>);
    fireEvent.click(within(screen.getByRole('list', { name: 'Scores' })).getByRole('button', { name: 'Show 10:50 in the transcript' }));
    const current = document.querySelectorAll('[aria-current="true"]');
    expect(current).toHaveLength(1);
    expect(current[0]!.textContent).toContain('No talking or typing for 90 seconds');
    expect(document.activeElement).toBe(current[0]);
  });
});
