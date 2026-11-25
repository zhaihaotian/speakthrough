// @vitest-environment happy-dom
// v0.3 room: acceptance items 24 (the conversation as the owner experiences it) and 20 (the UI part:
// the engine switch banner). Driven by the coin-change replay scenes in fixturesV03.ts.
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InterviewerView, SessionView, TranscriptLine } from '@/contracts';
import { EVIDENCE_SEGMENTS, turnText } from '@/session/fixtures/evidenceCoinChange';
import { ENGINE_BANNER_MS } from './format';
import { fixture } from './fixtures';
import { EVIDENCE_SWITCH } from './fixturesV03';
import { renderRoom, visibleText } from './testkit';

vi.mock('@uiw/react-codemirror', async () => (await import('./codeMirrorMock')).codeMirrorMock());

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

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
  const base: InterviewerView = view.interviewer ?? { mode: null, thinking: false, engine: 'rules', lastSwitch: null };
  return { ...view, interviewer: { ...base, ...patch } };
}

const BACKCHANNEL = /\b(mm-?hmm|uh-?huh|i see|got it|right,? okay)\b/i;

describe('A24: one growing bubble per turn', () => {
  it('A24: the growing bubble updates in place: one line per turn, not one per segment', () => {
    const view = fixture('v03Growing');
    const { container, show } = renderRoom(view);
    const before = candidateLines(container);
    const bubble = before[before.length - 1];
    const total = container.querySelectorAll('.line').length;
    expect(bubble?.textContent).toContain(EVIDENCE_SEGMENTS[37]?.draft);

    // The next interim words arrive: the same line, longer.
    const more = `${lastLine(view).text} and I want to check`;
    show(withLast(view, { text: more }));
    const after = candidateLines(container);
    expect(container.querySelectorAll('.line')).toHaveLength(total);
    expect(after[after.length - 1]).toBe(bubble);
    expect(bubble?.textContent).toContain(more);
  });

  it('A24: draft text has the lighter tone class and switches to the normal tone once heard', () => {
    const view = fixture('v03Growing');
    const { container, show } = renderRoom(view);
    const bubble = () => candidateLines(container).at(-1);
    expect(bubble()?.classList.contains('draft')).toBe(true);
    expect(bubble()?.classList.contains('open')).toBe(true);

    // Closed, still the draft (hearing has not answered yet): still the lighter tone.
    show(withLast(view, { open: false }));
    expect(bubble()?.classList.contains('draft')).toBe(true);
    expect(bubble()?.classList.contains('open')).toBe(false);

    // Hearing replaced it.
    show(withLast(view, { open: false, stage: 'heard', text: 'I think I finished.', heardAs: 'I think I finished' }));
    expect(bubble()?.classList.contains('draft')).toBe(false);
    expect(bubble()?.classList.contains('heard')).toBe(true);
    expect(bubble()?.dataset.stage).toBe('heard');
  });

  it('A24: heardAs is on hover (title) and is the accessible description; inline only in debug', () => {
    const view = fixture('v03Growing');
    const heard = turnText(34, 'heard');
    const draft = turnText(34, 'draft');
    const { container, show } = renderRoom(view);
    const said = [...container.querySelectorAll<HTMLElement>('.line.you .said')].find((el) => el.textContent === heard);
    if (!said) throw new Error('heard line not rendered');
    expect(said.title).toBe(`First heard as: “${draft}”`);
    const described = container.querySelector(`[id="${said.getAttribute('aria-describedby') ?? ''}"]`);
    expect(described?.textContent).toBe(`First heard as: “${draft}”`);
    expect(described?.classList.contains('sr-only')).toBe(true);

    show({ ...view, debug: { ...view.debug, enabled: true } });
    const inline = container.querySelector(`[id="${said.getAttribute('aria-describedby') ?? ''}"]`);
    expect(inline?.classList.contains('heardas')).toBe(true);
    expect(inline?.classList.contains('sr-only')).toBe(false);
  });

  it('A24: a heard line identical to its draft has no tooltip', () => {
    const view = fixture('v03Growing');
    const { container } = renderRoom(withLast(view, { open: false, stage: 'heard', heardAs: lastLine(view).text }));
    const said = candidateLines(container).at(-1)?.querySelector<HTMLElement>('.said');
    expect(said?.hasAttribute('title')).toBe(false);
    expect(said?.hasAttribute('aria-describedby')).toBe(false);
  });

  it('A24: a turn said in Chinese shows the English meaning with a "said in Chinese" tag', () => {
    const view = fixture('v03Growing');
    const { container } = renderRoom(view);
    const tagged = candidateLines(container).filter((el) => el.querySelector('.tag.zh'));
    expect(tagged).toHaveLength(1);
    expect(tagged[0]?.querySelector('.tag.zh')?.textContent).toBe('said in Chinese');
    expect(tagged[0]?.querySelector('.said')?.textContent).toBe(turnText(36, 'heard'));
  });

  it('A24: an open line is not read out while it grows; its closed text is a new node for the polite log', () => {
    const view = fixture('v03Growing');
    const { container, show } = renderRoom(view);
    const log = screen.getByRole('log');
    expect(log.getAttribute('aria-live')).toBe('polite');
    expect(log.getAttribute('aria-relevant')).toBe('additions');
    const bubble = candidateLines(container).at(-1);
    expect(bubble?.getAttribute('aria-hidden')).toBe('true');
    const openText = bubble?.querySelector('.said');

    show(withLast(view, { open: false }));
    expect(bubble?.hasAttribute('aria-hidden')).toBe(false);
    expect(bubble?.querySelector('.said')).not.toBe(openText);
  });

  it('A24: in a v0.3 view a spoken line without stage is a draft (the contract default); a typed one is heard', () => {
    const view = fixture('v03Thinking');
    expect(view.interviewer).toBeDefined();
    const { container, show } = renderRoom(withLast(view, { open: false, stage: undefined }));
    const bubble = () => candidateLines(container).at(-1);
    expect(bubble()?.classList.contains('draft')).toBe(true);
    expect(bubble()?.dataset.stage).toBe('draft');
    show(withLast(view, { open: false, stage: undefined, typed: true }));
    expect(bubble()?.classList.contains('draft')).toBe(false);
    expect(bubble()?.dataset.stage).toBe('heard');
  });

  it('A24: when hearing replaces a closed draft, the text is a new node, so the polite log announces it', () => {
    const view = fixture('v03Thinking');
    const { container, show } = renderRoom(view);
    const said = () => candidateLines(container).at(-1)?.querySelector('.said');
    const draftNode = said();
    expect(lastLine(view).stage).toBe('draft');
    show(withLast(view, { stage: 'heard', text: 'Yeah, I think I finished.', heardAs: lastLine(view).text }));
    expect(said()).not.toBe(draftNode);
    expect(said()?.textContent).toBe('Yeah, I think I finished.');
  });

  it('A24: a turn said partly in Chinese says so in its tooltip', () => {
    const view = fixture('v03Growing');
    const { container, show } = renderRoom(withLast(view, { open: false, stage: 'heard', lang: 'mixed' }));
    const tag = () => candidateLines(container).at(-1)?.querySelector<HTMLElement>('.tag.zh');
    expect(tag()?.title).toBe('You said this partly in Chinese. The line shows its English meaning.');
    show(withLast(view, { open: false, stage: 'heard', lang: 'zh' }));
    expect(tag()?.title).toBe('You said this in Chinese. The line shows its English meaning.');
  });

  it('A24: in the demo scenes every addressed turn the candidate closed has an interviewer reply after it', () => {
    for (const id of ['v03Growing', 'v03Thinking'] as const) {
      const lines = fixture(id).lines;
      lines.forEach((line, i) => {
        if (line.who !== 'you' || line.open === true || !/question|code/.test(line.tag ?? '')) return;
        expect(lines[i + 1]?.who, `${id}: reply after "${line.text}"`).toBe('interviewer');
      });
    }
  });

  it('A24: interviewer lines keep the badge of where their words came from (cloud, device, bank)', () => {
    const { container } = renderRoom(fixture('v03Growing'));
    const ivw = [...container.querySelectorAll('.line.ivw .who')].map((el) => el.textContent ?? '');
    expect(ivw[0]).toContain('bank');
    expect(ivw.filter((t) => t.includes('☁ cloud'))).toHaveLength(3);
    expect(ivw.filter((t) => t.includes('⚡ on-device'))).toHaveLength(2);
    // Nothing on a candidate line claims which model heard it.
    for (const line of candidateLines(container)) expect(line.querySelector('.badge')).toBeNull();
  });

  it('A24: "Interviewer is thinking…" shows under the last line while the brain runs, with no backchannel', () => {
    const view = fixture('v03Thinking');
    const { container, show, actions } = renderRoom(view);
    const rows = container.querySelectorAll('.lines > *');
    const row = rows[rows.length - 1];
    expect(row?.classList.contains('thinkingrow')).toBe(true);
    expect(row?.textContent).toBe('Interviewer is thinking…');
    // Thinking is silent: nothing is replayed, said or spoken, and no filler words appear.
    expect(actions.replay).not.toHaveBeenCalled();
    expect(actions.say).not.toHaveBeenCalled();
    expect(row?.querySelector('button')).toBeNull();
    expect(visibleText(container)).not.toMatch(BACKCHANNEL);
    expect(container.querySelectorAll('.line.ivw')).toHaveLength(view.lines.filter((l) => l.who === 'interviewer').length);

    show(withInterviewer(view, { thinking: false }));
    expect(container.querySelector('.thinkingrow')).toBeNull();
  });

  it('A24: iteration-1 views (no v0.3 fields) still render as before', () => {
    const view = fixture('askChip');
    expect(view.interviewer).toBeUndefined();
    const { container } = renderRoom(view);
    for (const line of candidateLines(container)) {
      expect(line.classList.contains('draft')).toBe(false);
      expect(line.hasAttribute('aria-hidden')).toBe(false);
      expect(line.querySelector('.tag.zh')).toBeNull();
      expect(line.querySelector('.said')?.hasAttribute('title')).toBe(false);
    }
    expect(container.querySelector('.thinkingrow')).toBeNull();
    expect(container.querySelector('.enginebanner')?.textContent).toBe('');
    expect(container.querySelector('.micbar .pill')?.textContent).toBe('Listening');
    expect(container.querySelector('.zhstate')?.textContent).toBe('');
  });
});

describe('A20 (room-ui part): the engine switch banner', () => {
  const quiet = (view: SessionView) => withInterviewer(view, { lastSwitch: null, engine: 'cloud' });
  const banner = (container: HTMLElement) => container.querySelector('.enginebanner')?.textContent ?? '';

  it('A20 (room-ui part): a switch shows one true sentence for 8 s, then the banner goes', () => {
    vi.useFakeTimers();
    const view = fixture('v03Growing');
    const { container, show } = renderRoom(quiet(view));
    expect(banner(container)).toBe('');

    show(withInterviewer(view, { lastSwitch: EVIDENCE_SWITCH, engine: 'device' }));
    expect(banner(container)).toContain('The cloud model is slow right now, so the interviewer runs on this device.');

    act(() => {
      vi.advanceTimersByTime(ENGINE_BANNER_MS - 1);
    });
    expect(banner(container)).toContain('slow right now');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(banner(container)).toBe('');

    // Later views carrying the same switch do not raise it again.
    show(withInterviewer(view, { lastSwitch: EVIDENCE_SWITCH, engine: 'device', thinking: true }));
    expect(banner(container)).toBe('');

    // 60 s later the cloud is back: a new switch, a new sentence.
    show(withInterviewer(view, {
      lastSwitch: { at: EVIDENCE_SWITCH.at + 60_000, from: 'device', to: 'cloud', reason: 'back' }, engine: 'cloud',
    }));
    expect(banner(container)).toContain('The interviewer is back on the cloud model.');
  });

  it('A20 (room-ui part): the banner can be dismissed before its 8 s', () => {
    vi.useFakeTimers();
    const view = fixture('v03Growing');
    const { container } = renderRoom(view);
    const box = container.querySelector<HTMLElement>('.enginebanner');
    if (!box) throw new Error('no banner');
    expect(box.getAttribute('role')).toBe('status');
    fireEvent.click(within(box).getByRole('button', { name: 'Dismiss' }));
    expect(banner(container)).toBe('');
  });

  it('A20 (room-ui part): a second switch while the banner is up restarts its 8 s', () => {
    vi.useFakeTimers();
    const view = fixture('v03Growing');
    const { container, show } = renderRoom(view);
    act(() => {
      vi.advanceTimersByTime(ENGINE_BANNER_MS - 1000);
    });
    show(withInterviewer(view, { lastSwitch: { at: EVIDENCE_SWITCH.at + 5000, from: 'device', to: 'cloud', reason: 'back' } }));
    expect(banner(container)).toContain('The interviewer is back on the cloud model.');
    act(() => {
      vi.advanceTimersByTime(ENGINE_BANNER_MS - 1);
    });
    expect(banner(container)).toContain('back on the cloud model');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(banner(container)).toBe('');
  });

  it('A20 (room-ui part): a dismissed banner stays gone for later views with the same switch and after 8 s', () => {
    vi.useFakeTimers();
    const view = fixture('v03Growing');
    const { container, show } = renderRoom(view);
    const box = container.querySelector<HTMLElement>('.enginebanner');
    if (!box) throw new Error('no banner');
    fireEvent.click(within(box).getByRole('button', { name: 'Dismiss' }));
    show(withInterviewer(view, { thinking: true }));
    expect(banner(container)).toBe('');
    act(() => {
      vi.advanceTimersByTime(ENGINE_BANNER_MS * 2);
    });
    show(withInterviewer(view, { thinking: false }));
    expect(banner(container)).toBe('');
    // The empty banner is still the same status region in the DOM, ready to announce the next switch.
    expect(container.querySelector('.enginebanner')).toBe(box);
  });

  it('A20 (room-ui part): a 429 and going offline each get their own sentence; to rules never claims built-in replies', () => {
    const view = fixture('v03Growing');
    const { container, show } = renderRoom(quiet(view));
    show(withInterviewer(view, { lastSwitch: { at: 1, from: 'cloud', to: 'device', reason: 'quota' } }));
    expect(banner(container)).toContain("The cloud model's quota is used up for now, so the interviewer runs on this device.");
    show(withInterviewer(view, { lastSwitch: { at: 2, from: 'cloud', to: 'rules', reason: 'offline' } }));
    // Wave 11, decision 3: since wave 10 the built-in replies do not take over when the cloud is gone.
    expect(banner(container)).toContain("You're offline, so the interviewer may not answer until you're back online.");
    expect(banner(container)).not.toContain('built-in');
  });

  it('A20 (room-ui part): no switch entry (no engine here, e.g. ?fake=1) means no banner', () => {
    const view = fixture('v03Growing');
    const { container } = renderRoom(withInterviewer(view, { lastSwitch: null, engine: 'rules', mode: 'hybrid' }));
    expect(banner(container)).toBe('');
    expect(container.querySelector('.enginebanner.show')).toBeNull();
  });

  it('A20 (room-ui part): the Hybrid meter lists interviewerTurn and hearTurn with their real counts', () => {
    const view = fixture('v03Growing');
    renderRoom(view);
    fireEvent.click(screen.getByRole('button', { name: /AI calls so far/ }));
    const panel = screen.getByRole('dialog', { name: 'Where the AI ran' });
    const rows = within(panel).getAllByRole('row').map((r) => r.textContent ?? '');
    const hear = view.meter.byTask.hearTurn;
    const brain = view.meter.byTask.interviewerTurn;
    if (!hear || !brain) throw new Error('scene meter lacks the v0.3 tasks');
    expect(rows[1]).toBe(`Hearing what you said${hear.onDevice}${hear.cloud}${hear.rule}`);
    expect(rows[2]).toBe(`Interviewer turns${brain.onDevice}${brain.cloud}${brain.rule}`);
  });
});

describe('mic bar (v0.3)', () => {
  it('reads "listening…" while a turn is open, and the plain state otherwise', () => {
    const view = fixture('v03Growing');
    const { container, show } = renderRoom(view);
    expect(container.querySelector('.micbar .pill')?.textContent).toBe('listening…');
    show({ ...view, turnOpen: false });
    expect(container.querySelector('.micbar .pill')?.textContent).toBe('Listening');
  });

  it('shows the Chinese help states; the hold button stays usable while downloading', () => {
    const view = fixture('v03Growing');
    const { container, show } = renderRoom(view);
    const state = () => container.querySelector<HTMLElement>('.zhstate');
    const button = () => screen.getByRole('button', { name: /Hold to say it in Chinese/ });
    expect(state()?.textContent).toBe('Chinese: downloading 42 %');
    expect((button() as HTMLButtonElement).disabled).toBe(false);
    expect(button().title).toContain('what you say in Chinese is kept');

    show({ ...view, zh: { state: 'ready' } });
    expect(state()?.textContent).toBe('');
    expect(button().title).toContain('Chinese help is ready.');

    show({ ...view, zh: { state: 'unavailable', reason: 'The Chinese language pack is not supported here.' } });
    expect(state()?.textContent).toBe('Chinese: unavailable');
    expect(state()?.title).toBe(
      'Chinese help is unavailable: The Chinese language pack is not supported here. You can type Chinese in the English coach box instead.',
    );

    show({ ...view, zh: { state: 'idle' } });
    expect(state()?.textContent).toBe('');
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

  it('announces a change of Chinese help state, not every download percent', () => {
    const view = fixture('v03Growing');
    const { container, show } = renderRoom(view);
    const state = container.querySelector<HTMLElement>('.zhstate');
    const spoken = () => container.querySelector<HTMLElement>('.zhannounce');
    expect(state?.hasAttribute('aria-live')).toBe(false);
    expect(spoken()?.getAttribute('aria-live')).toBe('polite');
    expect(spoken()?.textContent).toBe('Chinese help is downloading.');
    show({ ...view, zh: { state: 'downloading', fraction: 0.43 } });
    expect(spoken()?.textContent).toBe('Chinese help is downloading.');
    show({ ...view, zh: { state: 'ready' } });
    expect(spoken()?.textContent).toBe('Chinese help is ready.');
    show({ ...view, zh: { state: 'unavailable', reason: 'no pack' } });
    expect(spoken()?.textContent).toBe('Chinese help is unavailable.');
  });

  it('mentions a recogniser-only audio path in debug mode only', () => {
    const view = fixture('v03Growing');
    const audio = { capture: 'recogniserOnly' as const, trackFed: false, punctuation: false, reason: 'The audio worklet failed' };
    const { container, show } = renderRoom({ ...view, audio });
    expect(container.querySelector('.capturehint')).toBeNull();
    show({ ...view, audio, debug: { ...view.debug, enabled: true } });
    expect(container.querySelector('.capturehint')?.textContent).toBe('Debug: recogniser only (The audio worklet failed)');
  });
});
