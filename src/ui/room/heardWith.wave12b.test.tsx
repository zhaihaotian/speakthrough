// @vitest-environment happy-dom
// Wave 12b, H5 (room part): a line's hover and accessible description name the on-device engine that
// heard it; a line the local server wrote in Chinese does not claim to show its English.
import { cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionView, TranscriptLine } from '@/contracts';
import { fixture } from './fixtures';
import { heardNote, saidInChineseTitle } from './format';
import { renderRoom } from './testkit';

vi.mock('@uiw/react-codemirror', async () => (await import('./codeMirrorMock')).codeMirrorMock());

afterEach(cleanup);

function withLast(view: SessionView, patch: Partial<TranscriptLine>): SessionView {
  const last = view.lines[view.lines.length - 1];
  if (!last) throw new Error('scene has no lines');
  return { ...view, lines: [...view.lines.slice(0, -1), { ...last, ...patch }] };
}

function lastSaid(container: HTMLElement): HTMLElement {
  const said = [...container.querySelectorAll<HTMLElement>('.line.you .said')].at(-1);
  if (!said) throw new Error('no candidate line');
  return said;
}

describe('H5: the engine that heard a line', () => {
  it('names Whisper on this computer or Gemini Nano; none when the draft stands', () => {
    expect(heardNote({ heardWith: 'whisper' })).toBe('Heard by Whisper on this computer (local speech server).');
    expect(heardNote({ heardWith: 'nano' })).toBe('Heard by Gemini Nano in Chrome.');
    expect(heardNote({ heardWith: null })).toBeNull();
    expect(heardNote({})).toBeNull();
    // The interviewer's model read it differently: the engine's own words are quoted.
    expect(heardNote({ heardWith: 'whisper', heardLocal: 'can the lest be empty' }))
      .toBe('Whisper on this computer (local speech server) heard: “can the lest be empty”.');
  });

  it('the hover and the description of a heard line say it, before "First heard as"', () => {
    const view = withLast(fixture('v03Growing'), {
      open: false, stage: 'heard', text: 'Can the list be empty?', heardAs: 'can the lest be MT', heardWith: 'whisper',
    });
    const { container } = renderRoom(view);
    const said = lastSaid(container);
    const note = 'Heard by Whisper on this computer (local speech server). First heard as: “can the lest be MT”';
    expect(said.title).toBe(note);
    expect(container.querySelector(`[id="${said.getAttribute('aria-describedby') ?? ''}"]`)?.textContent).toBe(note);
  });

  it('the engine alone when the heard text equals the draft; nothing while the turn is open', () => {
    const base = fixture('v03Growing');
    const same = withLast(base, { open: false, stage: 'heard', text: 'I think so.', heardAs: null, heardWith: 'nano' });
    const { container, show } = renderRoom(same);
    expect(lastSaid(container).title).toBe('Heard by Gemini Nano in Chrome.');
    show(withLast(base, { open: true, stage: 'draft', text: 'I think', heardAs: null, heardWith: null }));
    expect(lastSaid(container).title).toBe('');
  });

  it('"said in Chinese": a line still in Chinese points to the tip instead of claiming its English', () => {
    expect(saidInChineseTitle({ text: '这一行的语法是不是有问题', lang: 'zh' })).toBe('You said this in Chinese. Its English shows in the “How to say it” tip.');
    expect(saidInChineseTitle({ text: 'Is there a syntax problem here?', lang: 'zh' })).toBe('You said this in Chinese. The line shows its English meaning.');
    expect(saidInChineseTitle({ text: 'Use a hash map here.', lang: 'mixed' })).toBe('You said this partly in Chinese. The line shows its English meaning.');
  });
});
