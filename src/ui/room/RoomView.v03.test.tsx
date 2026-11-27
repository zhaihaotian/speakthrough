// @vitest-environment happy-dom
// The conversation as the owner experiences it (acceptance item 24): one bubble per turn, growing
// from the chosen engine's captions, then the turn's final text. Driven by the coin-change scenes.
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InterviewerView, SessionView, TranscriptLine } from '@/contracts';
import { EVIDENCE_SEGMENTS, turnText } from '@/session/fixtures/evidenceCoinChange';
import { fixture } from './fixtures';
import { renderRoom, visibleText } from './testkit';

vi.mock('@uiw/react-codemirror', async () => (await import('./codeMirrorMock')).codeMirrorMock());

afterEach(cleanup);

function candidateLines(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>('.line.you')];
}

function lastLine(view: SessionView): TranscriptLine {
  const line = view.lines[view.lines.length - 1];
  if (!line) throw new Error('scene has no lines');
  return line;
}

/** The view with its last line replaced. */
function withLast(view: SessionView, patch: Partial<TranscriptLine>): SessionView {
  return { ...view, lines: [...view.lines.slice(0, -1), { ...lastLine(view), ...patch }] };
}

function withInterviewer(view: SessionView, patch: Partial<InterviewerView>): SessionView {
  return { ...view, interviewer: { thinking: false, ...view.interviewer, ...patch } };
}

const BACKCHANNEL = /\b(mm-?hmm|uh-?huh|i see|got it|right,? okay)\b/i;

describe('A24: one growing bubble per turn', () => {
  it('the growing bubble updates in place: one line per turn, not one per caption', () => {
    const view = fixture('v03Growing');
    const { container, show } = renderRoom(view);
    const before = candidateLines(container);
    const bubble = before[before.length - 1];
    const total = container.querySelectorAll('.line').length;
    expect(bubble?.textContent).toContain(EVIDENCE_SEGMENTS[37]?.heard);

    // The next caption arrives: the same line, longer.
    const more = `${lastLine(view).text} and I want to check`;
    show(withLast(view, { text: more }));
    const after = candidateLines(container);
    expect(container.querySelectorAll('.line')).toHaveLength(total);
    expect(after[after.length - 1]).toBe(bubble);
    expect(bubble?.textContent).toContain(more);
  });

  it('the live caption has the lighter tone; the final text the normal tone', () => {
    const view = fixture('v03Growing');
    const { container, show } = renderRoom(view);
    const bubble = () => candidateLines(container).at(-1);
    expect(bubble()?.classList.contains('draft')).toBe(true);
    expect(bubble()?.classList.contains('open')).toBe(true);

    show(withLast(view, { open: false, stage: 'heard', text: 'I think I finished.' }));
    expect(bubble()?.classList.contains('draft')).toBe(false);
    expect(bubble()?.classList.contains('open')).toBe(false);
    expect(bubble()?.dataset.stage).toBe('heard');
  });

  it('without a stage, an open turn is a caption and a closed one is final', () => {
    const view = fixture('v03Growing');
    const { container, show } = renderRoom(withLast(view, { stage: undefined }));
    const bubble = () => candidateLines(container).at(-1);
    expect(bubble()?.dataset.stage).toBe('draft');
    show(withLast(view, { open: false, stage: undefined }));
    expect(bubble()?.dataset.stage).toBe('heard');
  });

  it('names no engine on a line: the engine is the same for the whole interview', () => {
    const { container } = renderRoom(fixture('v03Thinking'));
    expect(visibleText(container)).not.toMatch(/First heard as|Heard by|Whisper|Gemini Nano heard/);
    for (const line of candidateLines(container)) {
      expect(line.querySelector('.said')?.hasAttribute('title')).toBe(false);
      expect(line.querySelector('.badge')).toBeNull();
    }
  });

  it('debug only: the engine\'s own words of a line Gemini Nano cleaned up', () => {
    const view = withLast(fixture('v03Thinking'), { text: 'I think I finished.', heardLocal: 'i think i finish' });
    const { container, show } = renderRoom(view);
    expect(container.querySelector('.heardas')).toBeNull();
    show({ ...view, debug: { ...view.debug, enabled: true } });
    const said = candidateLines(container).at(-1)?.querySelector('.said');
    const note = container.querySelector(`[id="${said?.getAttribute('aria-describedby') ?? ''}"]`);
    expect(note?.textContent).toBe('Heard: “i think i finish”');
    expect(note?.classList.contains('heardas')).toBe(true);
  });

  it('a turn said in Chinese shows the English meaning with a "said in Chinese" tag', () => {
    const view = fixture('v03Thinking');
    const { container, show } = renderRoom(withLast(view, { lang: 'mixed' }));
    const tag = () => candidateLines(container).at(-1)?.querySelector<HTMLElement>('.tag.zh');
    expect(tag()?.textContent).toBe('said in Chinese');
    expect(tag()?.title).toBe('You said this partly in Chinese. The line shows its English meaning.');
    show(withLast(view, { lang: 'zh' }));
    expect(tag()?.title).toBe('You said this in Chinese. The line shows its English meaning.');
    show(withLast(view, { lang: 'zh', text: '你 的 line' }));
    expect(tag()?.title).toBe('You said this in Chinese. Its English shows in the “How to say it” tip.');
  });

  it('an open line is not read out while it grows; its closed text is a new node for the polite log', () => {
    const view = fixture('v03Growing');
    const { container, show } = renderRoom(view);
    const log = screen.getByRole('log');
    expect(log.getAttribute('aria-live')).toBe('polite');
    expect(log.getAttribute('aria-relevant')).toBe('additions');
    const bubble = candidateLines(container).at(-1);
    expect(bubble?.getAttribute('aria-hidden')).toBe('true');
    const openText = bubble?.querySelector('.said');

    show(withLast(view, { open: false, stage: 'heard' }));
    expect(bubble?.hasAttribute('aria-hidden')).toBe(false);
    expect(bubble?.querySelector('.said')).not.toBe(openText);
  });

  it('in the scenes every question the candidate closed has an interviewer reply after it', () => {
    for (const id of ['v03Growing', 'v03Thinking'] as const) {
      const lines = fixture(id).lines;
      lines.forEach((line, i) => {
        if (line.who !== 'you' || line.open === true || !/question/.test(line.tag ?? '')) return;
        expect(lines[i + 1]?.who, `${id}: reply after "${line.text}"`).toBe('interviewer');
      });
      expect(lines.some((l) => l.who === 'you' && l.text === turnText(25, 'heard'))).toBe(true);
    }
  });

  it('interviewer lines keep the badge of where their words came from: the cloud model, or a fixed line', () => {
    const { container } = renderRoom(fixture('v03Growing'));
    const ivw = [...container.querySelectorAll('.line.ivw .who')].map((el) => el.textContent ?? '');
    expect(ivw[0]).toContain('bank');
    expect(ivw.slice(1).every((t) => t.includes('☁ cloud'))).toBe(true);
    expect(ivw.filter((t) => t.includes('on-device'))).toHaveLength(0);
  });

  it('"Interviewer is thinking…" shows under the last line while the model runs, with no backchannel', () => {
    const view = fixture('v03Thinking');
    const { container, show, actions } = renderRoom(view);
    const rows = container.querySelectorAll('.lines > *');
    const row = rows[rows.length - 1];
    expect(row?.classList.contains('thinkingrow')).toBe(true);
    expect(row?.textContent).toBe('Interviewer is thinking…');
    expect(actions.replay).not.toHaveBeenCalled();
    expect(actions.say).not.toHaveBeenCalled();
    expect(row?.querySelector('button')).toBeNull();
    expect(visibleText(container)).not.toMatch(BACKCHANNEL);

    show(withInterviewer(view, { thinking: false }));
    expect(container.querySelector('.thinkingrow')).toBeNull();
  });
});

describe('the meter panel', () => {
  it('lists the interviewer and hearing with their real counts, and names the engine once', () => {
    const view = fixture('v03Growing');
    renderRoom(view, { speechEngine: 'whisper' });
    fireEvent.click(screen.getByRole('button', { name: /AI calls so far/ }));
    const panel = screen.getByRole('dialog', { name: 'Where the AI ran' });
    const rows = within(panel).getAllByRole('row').map((r) => r.textContent ?? '');
    const hear = view.meter.byTask.hearTurn;
    const act = view.meter.byTask.interviewerAct;
    if (!hear || !act) throw new Error('scene meter lacks the turn tasks');
    expect(rows[0]).toBe('Task⚡☁');
    expect(rows[1]).toBe(`Hearing what you said${hear.onDevice}${hear.cloud}`);
    expect(rows[2]).toBe(`Interviewer${act.onDevice}${act.cloud}`);
    expect(within(panel).getByText('Speech recognition: Whisper large-v3-turbo on your GPU')).toBeTruthy();
    expect(panel.textContent).not.toMatch(/fixed rules|Rules|your data/);
  });

  it('lists the calls of this session as ⚡ on device or ☁ cloud', () => {
    renderRoom(fixture('v03Growing'), { speechEngine: 'nano' });
    fireEvent.click(screen.getByRole('button', { name: /AI calls so far/ }));
    const panel = screen.getByRole('dialog', { name: 'Where the AI ran' });
    expect(within(panel).getByRole('heading', { name: 'Calls this session' })).toBeTruthy();
    const badges = [...panel.querySelectorAll('.aipanel-log .badge')].map((b) => b.textContent);
    expect(badges).toEqual(['☁ cloud', '⚡ on device', '☁ cloud', '⚡ on device']);
    expect(within(panel).getByText('Speech recognition: Gemini Nano in Chrome')).toBeTruthy();
  });
});

describe('mic bar', () => {
  it('reads "listening…" while a turn is open, and the plain state otherwise', () => {
    const view = fixture('v03Growing');
    const { container, show } = renderRoom(view);
    expect(container.querySelector('.micbar .pill')?.textContent).toBe('listening…');
    show({ ...view, turnOpen: false });
    expect(container.querySelector('.micbar .pill')?.textContent).toBe('Listening');
  });

  it('does not repeat the open turn\'s words in the mic bar; the held Chinese still shows there', () => {
    const view = { ...fixture('v03Growing'), liveCaption: 'I think I finished' };
    const { container, show } = renderRoom(view);
    expect(container.querySelector('.micbar .livetext')).toBeNull();
    show({ ...view, mic: 'zh', liveCaption: '你 的' });
    expect(container.querySelector('.micbar .livetext')?.textContent).toBe('“你 的”');
    show({ ...view, turnOpen: false });
    expect(container.querySelector('.micbar .livetext')?.textContent).toBe('“I think I finished”');
  });

  it('has no typed-answer box, no microphone or voice switch, and no Chinese download state', () => {
    const { container } = renderRoom(fixture('v03Growing'));
    const bar = container.querySelector('.micbar');
    expect(bar?.querySelector('input')).toBeNull();
    const buttons = [...(bar?.querySelectorAll('button') ?? [])].map((b) => b.textContent);
    expect(buttons).toEqual(['Hold to say it in Chinese Ctrl+Shift+Space', 'Ask Ctrl+Enter', 'End interview']);
    expect(bar?.textContent).not.toMatch(/downloading|unavailable|recogniser/);
  });
});
