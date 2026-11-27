// @vitest-environment happy-dom
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHECK_LABELS } from '@/contracts';
import type { PublicProblem, SessionView } from '@/contracts';
import { FIXTURE_NOTES } from './fixtureData';
import { FIXTURES, fixture } from './fixtures';
import { renderRoom, visibleText } from './testkit';

vi.mock('@uiw/react-codemirror', async () => (await import('./codeMirrorMock')).codeMirrorMock());

afterEach(cleanup);

function text(container: HTMLElement): string {
  return visibleText(container).replace(/\s+/g, ' ');
}

describe('room fixtures render their key content', () => {
  it.each(FIXTURES.map((f) => [f.id, f.view] as const))('%s renders without crashing', (_id, view) => {
    const { container } = renderRoom(view);
    expect(container.querySelector('.app.room')).not.toBeNull();
    // The v0.3 scenes replay the coin-change session; the others use the walkthrough's problem.
    expect(text(container)).toContain(`${view.problem.title} · Medium · Python`);
  });

  it('thinking aloud: the line, its tag, the live caption, the timer and the meter', () => {
    const { container } = renderRoom(fixture('thinkingAloud'));
    expect(text(container)).toContain('Okay, so I need the longest stretch of the string');
    expect(text(container)).toContain('thinking aloud');
    expect(container.querySelector('.micbar .live')?.textContent).toBe('“…maybe I can keep a window and grow it to the right…”');
    expect(container.querySelector('.pill')?.textContent).toBe('Listening');
    expect(screen.getByRole('timer').textContent).toBe('00:40 / 45:00');
    const badges = Array.from(container.querySelectorAll('.meter .badge')).map((b) => b.textContent);
    expect(badges).toEqual(['⚡ 2 on-device · avg 0.6s', '☁ 0 cloud', '🔊 1 voice line']);
  });

  it('the problem card shows the statement with code spans and the examples', () => {
    const { container } = renderRoom(fixture('thinkingAloud'));
    const card = container.querySelector('.problem');
    expect(card?.querySelector('code')?.textContent).toBe('s');
    expect(card?.textContent).toContain('"abcbde" → 4');
    expect(card?.textContent).toContain('"cbde" has four different characters.');
    // The old first example gave the classic bug away on Run; it is a hidden test now.
    expect(card?.textContent).not.toContain('abcbdea');
    expect(card?.textContent).toContain('"zzzz" → 1');
  });

  it('a clarifying answer: where it ran and how long it took, with Replay and Slower', () => {
    const { container } = renderRoom(fixture('clarifying'));
    const answer = container.querySelectorAll('.line.ivw')[1];
    expect(answer?.textContent).toContain('Yes, it can be empty. Return 0 in that case.');
    expect(answer?.querySelector('.badge.cloud')?.textContent).toBe('☁ cloud · 1.4s');
    expect(within(answer as HTMLElement).getByRole('button', { name: /^Replay/ })).toBeTruthy();
    expect(within(answer as HTMLElement).getByRole('button', { name: /^Slower/ })).toBeTruthy();
    expect(container.querySelector('.pill')?.textContent).toBe('Interviewer speaking');
    expect(container.querySelector('.pill')?.classList.contains('speaking')).toBe(true);
    // The opening came from the problem bank, not from a model.
    expect(container.querySelectorAll('.line.ivw')[0]?.querySelector('.badge.plain')?.textContent).toBe('bank');
  });

  it('the chip appears under the unsure line only', () => {
    const { container } = renderRoom(fixture('askChip'));
    const chips = screen.getAllByRole('button', { name: /Ask the interviewer\?/ });
    expect(chips).toHaveLength(1);
    expect(chips[0]?.closest('.line')?.textContent).toContain('what if every character is the same?');
    expect(text(container)).toContain('not sure it was a question');
  });

  it('a tip: You said (struck through) → Try', () => {
    const { container } = renderRoom(fixture('tip'));
    const tip = container.querySelector('.tip');
    expect(tip?.querySelector('.said')?.textContent).toBe('remember the place of every char');
    expect(tip?.querySelector('.better')?.textContent).toBe('store the last index of each character');
    expect(tip?.textContent).toContain('You said');
    expect(tip?.textContent).toContain('Try');
    expect(tip?.querySelector('.badge.local')).not.toBeNull();
  });

  it('Chinese help: the pill, the Chinese caption and the how-to card with an alternative', () => {
    const { container } = renderRoom(fixture('zhHelp'));
    expect(container.querySelector('.pill')?.textContent).toBe('Listening for Chinese');
    const caption = container.querySelector('.micbar .live');
    expect(caption?.textContent).toContain('左边界只能往右移');
    expect(caption?.getAttribute('lang')).toBe('zh');
    const card = container.querySelector('.tip.howto');
    expect(card?.textContent).toContain('How to say it · you asked in Chinese');
    expect(card?.querySelector('.zh')?.textContent).toBe('左边界只能往右移，不能往回跳');
    expect(card?.querySelector('.better')?.textContent).toBe('The left edge only moves forward. It never jumps back.');
    expect(card?.textContent).toContain('Or: “Left never moves backwards.”');
    // Newest first: the card just asked for is on top.
    expect(container.querySelector('.tiplist')?.firstElementChild).toBe(card);
  });

  it('Run output: each case, the candidate\'s own input and the timing', () => {
    const { container } = renderRoom(fixture('runOutput'));
    const out = container.querySelector('.out');
    const rows = Array.from(out?.querySelectorAll('.runout .row') ?? []).map((r) => r.textContent);
    expect(rows).toEqual(['"abcbde"→ 4 ✓', '"zzzz"→ 1 ✓', '"" (your input)→ 0']);
    expect(out?.textContent).toContain('Run · examples + your input');
    expect(out?.textContent).toContain('Ran in this browser in 0.04 s.');
    expect(screen.getByRole('button', { name: 'Remove input ""' })).toBeTruthy();
    const add = screen.getByLabelText('Add your own input, as Python values');
    expect(add.getAttribute('placeholder')).toBe('"abc"  or  [1, 2, 3], 5');
  });

  it('Run with errors: printed output and the traceback', () => {
    const { container } = renderRoom(fixture('runFailing'));
    const out = container.querySelector('.out');
    expect(out?.querySelector('.stdout')?.textContent).toContain('window = cbde');
    expect(out?.querySelector('.trace')?.textContent).toContain("TypeError: 'int' object is not iterable");
    expect(out?.textContent).toContain('error ✗');
    expect(out?.textContent).toContain('"abba" (your input)→ 3');
  });

  it('a wrong answer on an example shows the expected value', () => {
    const base = fixture('runOutput');
    const first = base.runResult?.cases[0];
    if (!base.runResult || !first) throw new Error('fixture has no run result');
    const { container } = renderRoom({
      ...base,
      runResult: { ...base.runResult, cases: [{ ...first, output: '3', ok: false }], timedOut: true },
    });
    expect(container.querySelector('.out .st.bad')?.textContent).toBe('→ 3 ✗ expected 4');
    expect(text(container)).toContain('Stopped: the code took too long.');
  });

  it('a fatal error is shown as is', () => {
    const base = fixture('runOutput');
    const { container } = renderRoom({
      ...base,
      runResult: { cases: [], totalMs: 3, fatal: 'SyntaxError: invalid syntax (line 4)', timedOut: false },
    });
    expect(container.querySelector('.out .trace')?.textContent).toBe('SyntaxError: invalid syntax (line 4)');
  });

  it('says "Loading Python…" until the runner is ready', () => {
    const { container, show } = renderRoom({ ...fixture('thinkingAloud'), runner: 'loading' });
    const status = container.querySelector('.out [role="status"]');
    expect(status?.textContent).toBe('Loading Python…');
    expect((screen.getByRole('button', { name: /Run/ }) as HTMLButtonElement).disabled).toBe(true);
    show({ ...fixture('thinkingAloud'), runner: 'ready' });
    expect(status?.textContent).toBe('');
    expect((screen.getByRole('button', { name: /Run/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('the silent hidden-test run does not look like a Run', () => {
    const { container } = renderRoom({ ...fixture('abba'), judging: true, runner: 'running' });
    expect(container.querySelector('.out')?.textContent).not.toContain('Running');
  });

  it('a hint: the rung marker on the line and the Hints card', () => {
    const { container } = renderRoom(fixture('hint'));
    expect(container.querySelector('.line.ivw .tag.hint')?.textContent).toBe('Hint 1 of 5');
    const card = container.querySelector('.hintcard');
    expect(card?.querySelectorAll('.hintdots i')).toHaveLength(5);
    expect(card?.querySelectorAll('.hintdots i.used')).toHaveLength(1);
    expect(card?.textContent).toContain('1 of 5 used');
    expect(card?.querySelector('.lasthint')?.textContent).toContain('what has to happen to the window?');
    expect(container.querySelector('.line.sys')?.textContent).toContain('hidden tests ran silently');
  });

  it('the "abba" question, the version badge, and nothing about the tests', () => {
    const { container } = renderRoom(fixture('abba'));
    expect(text(container)).toContain('What does your code return for "abba"?');
    expect(container.querySelector('.editor .ver')?.textContent).toBe('v2');
    expect(text(container)).not.toMatch(/9 \/ 13|expected 2, got 3|Hidden tests|tmmzuxt/);
  });

  it('no version badge before the first "I\'m done"', () => {
    const { container } = renderRoom(fixture('thinkingAloud'));
    expect(container.querySelector('.editor .ver')?.textContent).toBe('');
  });

  it('offline: one plain sentence, with no other way to go on', () => {
    const { container, show } = renderRoom(fixture('offline'));
    expect(container.querySelector('.offline')?.textContent).toBe("You're offline. The interviewer cannot answer until the connection is back.");
    show({ ...fixture('offline'), offline: false });
    expect(container.querySelector('.offline')).toBeNull();
  });

  it('a blocked microphone: the pill and what to do, with no typing instead', () => {
    const { container } = renderRoom(fixture('micBlocked'));
    expect(container.querySelector('.pill')?.textContent).toBe('Microphone blocked');
    expect(container.querySelector('.michint')?.textContent).toBe('Allow the microphone from the icon at the left of the address bar.');
    expect(text(container)).not.toMatch(/type instead|Type instead/);
  });

  it('no microphone hint while the microphone works', () => {
    const { container } = renderRoom(fixture('thinkingAloud'));
    expect(container.querySelector('.michint')?.textContent).toBe('');
  });

  it('wrap-up: the end button says where it leads', () => {
    renderRoom(fixture('wrapUp'));
    expect(screen.getByRole('button', { name: 'Skip to report' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'End interview' })).toBeNull();
  });

  it('wrap-up comes from view.wrapUp, not from the debug data', () => {
    const base = fixture('wrapUp');
    const { show } = renderRoom({ ...base, wrapUp: false });
    // The last move alone (debug data, absent in a real interview) must not flip the button.
    expect(screen.getByRole('button', { name: 'End interview' })).toBeTruthy();
    show({ ...base, wrapUp: true, debug: { ...base.debug, lastMove: null } });
    expect(screen.getByRole('button', { name: 'Skip to report' })).toBeTruthy();
  });
});

describe('Run button', () => {
  it('is always there, with no badge: running code is not an AI call', () => {
    const { container } = renderRoom(fixture('thinkingAloud'));
    const run = screen.getByRole('button', { name: /Run/ });
    expect(run.textContent).toBe('▶ Run');
    expect(container.querySelector('.editor .tabs .badge')).toBeNull();
  });
});

describe('debug panels', () => {
  const DEBUG_ONLY = [
    'hidden notes', "Interviewer's checklist", 'Hidden tests', 'demo only', 'Hint ladder',
    FIXTURE_NOTES.hints.technique, FIXTURE_NOTES.hints.keyStep, 'sliding window with last-seen indexes',
    'at most twice', 'expected 2, got 3', '9 / 13', '"tmmzuxt"', CHECK_LABELS.clarify, CHECK_LABELS.hiddenTests,
    'last move: react',
  ];

  it('show the notes, the checklist and the hidden-test results in demo mode', () => {
    const { container } = renderRoom(fixture('debugOn'));
    const all = text(container);
    for (const phrase of DEBUG_ONLY) expect(all).toContain(phrase);

    const checks = container.querySelectorAll('.checks li');
    expect(checks).toHaveLength(7);
    expect(container.querySelectorAll('.checks li.on')).toHaveLength(5);
    expect(checks[0]?.textContent).toBe('✓Covered: Clarified the problemasked about empty input and case · unprompted · 01:05');
    expect(checks[1]?.textContent).toContain('after being asked · 11:00');
    // v2 failed hidden tests: the item has no state, so it is not ticked.
    expect(checks[5]?.textContent).toBe('Not covered: Passes hidden tests');
    expect(checks[5]?.classList.contains('on')).toBe(false);
    expect(text(container)).toContain('Hints used: 1 · quiet while stuck: 01:30 · last move: react');

    const hidden = container.querySelector('.hiddentests');
    expect(hidden?.textContent).toContain('Hidden tests · v2 · demo only');
    expect(hidden?.textContent).toContain('13 tests9 / 13 ✗');
    const failing = Array.from(hidden?.querySelectorAll('.row .st.bad') ?? []).map((el) => el.closest('.row')?.textContent);
    expect(failing).toEqual([
      '13 tests9 / 13 ✗',
      '"abba"expected 2, got 3 ✗',
      '"a b c a"expected 3, got 6 ✗',
      '"abcbdea"expected 5, got 6 ✗',
      '"tmmzuxt"expected 5, got 6 ✗',
    ]);
  });

  it('show nothing when debug is off, even when the view carries the data', () => {
    const on = fixture('debugOn');
    const off: SessionView = { ...on, debug: { ...on.debug, enabled: false } };
    const { container } = renderRoom(off);
    const all = text(container);
    for (const phrase of DEBUG_ONLY) expect(all).not.toContain(phrase);
    expect(container.querySelector('.notes')).toBeNull();
    expect(container.querySelector('.checkcard')).toBeNull();
    expect(container.querySelector('.hiddentests')).toBeNull();
  });

  it('are absent from every fixture that has debug off', () => {
    for (const f of FIXTURES.filter((x) => !x.view.debug.enabled)) {
      const { container, unmount } = renderRoom(f.view);
      expect(container.querySelector('.notes, .checkcard, .hiddentests'), f.id).toBeNull();
      unmount();
    }
  });

  it('never render problem.hidden or the topics, even if a full Problem is passed in', () => {
    const leaky = { ...fixture('thinkingAloud').problem, hidden: FIXTURE_NOTES } as PublicProblem;
    const { container } = renderRoom({ ...fixture('thinkingAloud'), lines: [], problem: leaky });
    const all = text(container);
    expect(all).not.toContain(FIXTURE_NOTES.hints.keyStep);
    expect(all).not.toContain('sliding window');
    expect(all).not.toContain('hash map');
  });
});
