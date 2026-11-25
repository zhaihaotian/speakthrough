// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ServicesProvider } from '@/app/context';
import { fakeServices } from '@/ui/setup/fakeServices';
import { createDemoStore } from './demoStore';
import { fixture } from './fixtures';
import { RoomScreen } from './index';
import { renderRoom } from './testkit';

vi.mock('@uiw/react-codemirror', async () => (await import('./codeMirrorMock')).codeMirrorMock());

afterEach(cleanup);

const CHORD = { key: ' ', code: 'Space', ctrlKey: true, shiftKey: true };

function zhButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: /Hold to say it in Chinese/ }) as HTMLButtonElement;
}

describe('mic bar', () => {
  it('Enter in the text box says the trimmed text and clears it', () => {
    const { actions } = renderRoom(fixture('thinkingAloud'));
    const input = screen.getByLabelText('Type what you want to say, then press Enter') as HTMLInputElement;
    const form = input.closest('form') as HTMLFormElement;

    fireEvent.submit(form);
    expect(actions.say).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '  Can the string be empty? ' } });
    fireEvent.submit(form);
    expect(actions.say).toHaveBeenCalledWith('Can the string be empty?');
    expect(input.value).toBe('');
  });

  it('Ask asks about the latest thing said (no line id)', () => {
    const { actions } = renderRoom(fixture('thinkingAloud'));
    fireEvent.click(screen.getByRole('button', { name: /^Ask Ctrl\+Enter$/ }));
    expect(actions.ask).toHaveBeenCalledTimes(1);
    expect(actions.ask.mock.calls[0]).toEqual([]);
  });

  it('toggles the microphone and shows its state', () => {
    const { actions, show } = renderRoom(fixture('thinkingAloud'));
    fireEvent.click(screen.getByRole('button', { name: 'Microphone on' }));
    expect(actions.toggleMic).toHaveBeenCalledTimes(1);

    show({ ...fixture('thinkingAloud'), mic: 'muted' });
    fireEvent.click(screen.getByRole('button', { name: 'Microphone off' }));
    expect(actions.toggleMic).toHaveBeenCalledTimes(2);
    expect(document.querySelector('.pill')?.textContent).toBe('Mic off');
  });

  it('cannot turn on a microphone the browser cannot use', () => {
    renderRoom({ ...fixture('thinkingAloud'), mic: 'unsupported' });
    expect((screen.getByRole('button', { name: 'Microphone off' }) as HTMLButtonElement).disabled).toBe(true);
    expect(document.querySelector('.pill')?.textContent).toBe('No speech recognition: type instead');
  });

  it('mutes and unmutes the interviewer voice', () => {
    const { actions, show } = renderRoom(fixture('thinkingAloud'));
    fireEvent.click(screen.getByRole('button', { name: 'Interviewer voice on' }));
    expect(actions.setVoiceMuted).toHaveBeenLastCalledWith(true);

    show({ ...fixture('thinkingAloud'), voiceMuted: true });
    fireEvent.click(screen.getByRole('button', { name: 'Interviewer voice off' }));
    expect(actions.setVoiceMuted).toHaveBeenLastCalledWith(false);
  });

  it('End interview ends; after that the same button skips to the report', () => {
    const { actions } = renderRoom(fixture('thinkingAloud'));
    fireEvent.click(screen.getByRole('button', { name: 'End interview' }));
    expect(actions.end).toHaveBeenCalledTimes(1);

    const skip = screen.getByRole('button', { name: 'Skip to report' });
    fireEvent.click(skip);
    expect(actions.end).toHaveBeenCalledTimes(2);
  });

  it('keeps saying "Skip to report" for the rest of the wrap-up', () => {
    const { show } = renderRoom(fixture('wrapUp'));
    const answered = fixture('wrapUp');
    show({ ...answered, debug: { ...answered.debug, lastMove: 'answer' } });
    expect(screen.getByRole('button', { name: 'Skip to report' })).toBeTruthy();
  });

  it('a double-click on End interview ends once: it does not also skip the wrap-up', () => {
    const { actions } = renderRoom(fixture('thinkingAloud'));
    const button = screen.getByRole('button', { name: 'End interview' });
    // What the browser sends for a double-click: two clicks, the second with a click count of 2.
    fireEvent.click(button, { detail: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Skip to report' }), { detail: 2 });
    fireEvent.click(screen.getByRole('button', { name: 'Skip to report' }), { detail: 3 });
    expect(actions.end).toHaveBeenCalledTimes(1);

    // A click of its own, later, does skip.
    fireEvent.click(screen.getByRole('button', { name: 'Skip to report' }), { detail: 1 });
    expect(actions.end).toHaveBeenCalledTimes(2);
  });

  it('a double-click on Skip to report skips (once the wrap-up is the interviewer\'s doing)', () => {
    const { actions } = renderRoom(fixture('wrapUp'));
    const button = screen.getByRole('button', { name: 'Skip to report' });
    fireEvent.click(button, { detail: 1 });
    expect(actions.end).toHaveBeenCalledTimes(1);
  });

  it('pressing End from the keyboard twice ends, then skips', () => {
    const { actions } = renderRoom(fixture('thinkingAloud'));
    fireEvent.click(screen.getByRole('button', { name: 'End interview' }), { detail: 0 });
    fireEvent.click(screen.getByRole('button', { name: 'Skip to report' }), { detail: 0 });
    expect(actions.end).toHaveBeenCalledTimes(2);
  });

  it('a new session starts with End interview again', () => {
    const { show } = renderRoom(fixture('thinkingAloud'));
    fireEvent.click(screen.getByRole('button', { name: 'End interview' }));
    expect(screen.getByRole('button', { name: 'Skip to report' })).toBeTruthy();
    show({ ...fixture('thinkingAloud'), id: 'another-session' });
    expect(screen.getByRole('button', { name: 'End interview' })).toBeTruthy();
  });

  it('shows the live caption only while there is one', () => {
    const { container, show } = renderRoom(fixture('thinkingAloud'));
    const caption = container.querySelector('.micbar .live');
    expect(caption?.getAttribute('aria-live')).toBe('polite');
    show({ ...fixture('thinkingAloud'), liveCaption: '' });
    expect(caption?.textContent).toBe('');
  });

  it('turns every control off once the interview is over', () => {
    const { actions } = renderRoom({ ...fixture('abba'), status: 'finishing' });
    for (const name of [/Hold to say it in Chinese/, /^Ask Ctrl\+Enter$/, /^Microphone/, /^Interviewer voice/, 'Skip to report']) {
      const button = screen.getByRole('button', { name }) as HTMLButtonElement;
      expect(button.disabled, String(name)).toBe(true);
    }
    expect((screen.getByLabelText('Type what you want to say, then press Enter') as HTMLInputElement).disabled).toBe(true);
    expect(document.querySelector('.pill')?.textContent).toBe('Interview ended');
    fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true });
    expect(actions.ask).not.toHaveBeenCalled();
  });
});

describe('"Hold to say it in Chinese" button', () => {
  it('begins on pointer down and ends on pointer up', () => {
    const { actions } = renderRoom(fixture('thinkingAloud'));
    fireEvent.pointerDown(zhButton(), { button: 0, pointerId: 1 });
    expect(actions.zhBegin).toHaveBeenCalledTimes(1);
    expect(actions.zhEnd).not.toHaveBeenCalled();
    fireEvent.pointerUp(zhButton(), { button: 0, pointerId: 1 });
    expect(actions.zhEnd).toHaveBeenCalledTimes(1);
  });

  it('ends when the pointer is cancelled or the window loses focus, once', () => {
    const { actions } = renderRoom(fixture('thinkingAloud'));
    fireEvent.pointerDown(zhButton(), { button: 0, pointerId: 1 });
    fireEvent.pointerCancel(zhButton(), { pointerId: 1 });
    fireEvent.pointerUp(zhButton(), { button: 0, pointerId: 1 });
    expect(actions.zhEnd).toHaveBeenCalledTimes(1);

    fireEvent.pointerDown(zhButton(), { button: 0, pointerId: 2 });
    fireEvent.blur(window);
    expect(actions.zhBegin).toHaveBeenCalledTimes(2);
    expect(actions.zhEnd).toHaveBeenCalledTimes(2);
  });

  it('ignores the right mouse button and a keyboard "click"', () => {
    const { actions } = renderRoom(fixture('thinkingAloud'));
    fireEvent.pointerDown(zhButton(), { button: 2, pointerId: 1 });
    fireEvent.click(zhButton());
    fireEvent.keyDown(zhButton(), { key: ' ', code: 'Space' });
    fireEvent.keyDown(zhButton(), { key: 'Enter' });
    expect(actions.zhBegin).not.toHaveBeenCalled();
  });

  it('shows as pressed while Chinese help is active', () => {
    renderRoom(fixture('zhHelp'));
    expect(zhButton().getAttribute('aria-pressed')).toBe('true');
  });

  it('ends a hold when the interview stops under the pointer, and is not left stuck', () => {
    const { actions, show } = renderRoom(fixture('thinkingAloud'));
    fireEvent.pointerDown(zhButton(), { button: 0, pointerId: 1 });
    show({ ...fixture('thinkingAloud'), status: 'finishing' });
    expect(actions.zhEnd).toHaveBeenCalledTimes(1);
    // A disabled button never hears the pointer come up; the next press must still work.
    show(fixture('thinkingAloud'));
    fireEvent.pointerDown(zhButton(), { button: 0, pointerId: 2 });
    expect(actions.zhBegin).toHaveBeenCalledTimes(2);
  });

  it('ends a hold when the room goes away', () => {
    const { actions, unmount } = renderRoom(fixture('thinkingAloud'));
    fireEvent.pointerDown(zhButton(), { button: 0, pointerId: 1 });
    unmount();
    expect(actions.zhEnd).toHaveBeenCalledTimes(1);
  });
});

describe('hotkeys in the room', () => {
  it('Ctrl+Enter asks, also from inside the editor and the text boxes', () => {
    const { actions } = renderRoom(fixture('thinkingAloud'));
    fireEvent.keyDown(screen.getByTestId('code-editor'), { key: 'Enter', ctrlKey: true });
    fireEvent.keyDown(screen.getByLabelText('Type what you want to say, then press Enter'), { key: 'Enter', metaKey: true });
    fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true });
    expect(actions.ask).toHaveBeenCalledTimes(3);
    expect(actions.ask.mock.calls.every((call) => call.length === 0)).toBe(true);
  });

  it('plain Enter and plain Space do nothing outside the fields', () => {
    const { actions } = renderRoom(fixture('thinkingAloud'));
    fireEvent.keyDown(document.body, { key: 'Enter' });
    fireEvent.keyDown(document.body, { key: ' ', code: 'Space' });
    expect(actions.ask).not.toHaveBeenCalled();
    expect(actions.say).not.toHaveBeenCalled();
    expect(actions.zhBegin).not.toHaveBeenCalled();
  });

  it('holding Ctrl+Shift+Space in the editor starts Chinese help without typing a space', () => {
    const { actions } = renderRoom(fixture('thinkingAloud'));
    const editor = screen.getByTestId('code-editor');
    const notPrevented = fireEvent.keyDown(editor, CHORD);
    fireEvent.keyDown(editor, { ...CHORD, repeat: true });
    expect(notPrevented).toBe(false);
    expect(actions.zhBegin).toHaveBeenCalledTimes(1);
    fireEvent.keyUp(editor, { key: 'Shift', ctrlKey: true });
    expect(actions.zhEnd).toHaveBeenCalledTimes(1);
  });

  it('the key and the button share one hold', () => {
    const { actions } = renderRoom(fixture('thinkingAloud'));
    fireEvent.keyDown(document.body, CHORD);
    fireEvent.pointerDown(zhButton(), { button: 0, pointerId: 1 });
    expect(actions.zhBegin).toHaveBeenCalledTimes(1);
    fireEvent.keyUp(document.body, { key: ' ', code: 'Space' });
    fireEvent.pointerUp(zhButton(), { button: 0, pointerId: 1 });
    expect(actions.zhEnd).toHaveBeenCalledTimes(1);
  });

  it('are off before the start', () => {
    const { actions } = renderRoom(fixture('start'));
    fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true });
    fireEvent.keyDown(document.body, CHORD);
    expect(actions.ask).not.toHaveBeenCalled();
    expect(actions.zhBegin).not.toHaveBeenCalled();
  });

  it('end Chinese help if the interview stops while the keys are down', () => {
    const { actions, show } = renderRoom(fixture('thinkingAloud'));
    fireEvent.keyDown(document.body, CHORD);
    show({ ...fixture('thinkingAloud'), status: 'finishing' });
    expect(actions.zhEnd).toHaveBeenCalledTimes(1);
  });

  it('are removed with the room', () => {
    const { actions, unmount } = renderRoom(fixture('thinkingAloud'));
    unmount();
    fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true });
    expect(actions.ask).not.toHaveBeenCalled();
  });
});

describe('RoomScreen', () => {
  it('renders the session and follows its changes', () => {
    const store = createDemoStore(fixture('thinkingAloud'));
    const onLeave = vi.fn();
    // Inside the services, as the app renders it (since wave 11 the room itself reads none of them).
    const { container } = render(
      <ServicesProvider services={fakeServices().services}><RoomScreen session={store} onLeave={onLeave} /></ServicesProvider>,
    );
    expect(screen.getByRole('timer').textContent).toBe('00:40 / 45:00');

    fireEvent.click(screen.getByRole('button', { name: 'Interviewer voice on' }));
    expect(store.getState().voiceMuted).toBe(true);
    expect(screen.getByRole('button', { name: 'Interviewer voice off' })).toBeTruthy();

    fireEvent.change(screen.getByTestId('code-editor'), { target: { value: 'x = 1' } });
    expect(store.getState().code).toBe('x = 1');
    expect(container.querySelector('.app.room')?.getAttribute('data-status')).toBe('live');
  });
});
