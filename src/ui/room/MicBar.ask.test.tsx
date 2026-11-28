// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixture } from './fixtures';
import { renderRoom } from './testkit';

vi.mock('@uiw/react-codemirror', async () => (await import('./codeMirrorMock')).codeMirrorMock());

afterEach(cleanup);

function askButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: /^Ask Ctrl\+Enter$/ }) as HTMLButtonElement;
}

describe('the Ask button', () => {
  it('can be pressed exactly while the session says Ask has a turn to answer', () => {
    const { actions, show } = renderRoom({ ...fixture('thinkingAloud'), askable: true });
    expect(askButton().disabled).toBe(false);
    fireEvent.click(askButton());
    expect(actions.ask).toHaveBeenCalledTimes(1);

    // The newest turn already got its reply: nothing to ask.
    show({ ...fixture('thinkingAloud'), askable: false });
    expect(askButton().disabled).toBe(true);
    fireEvent.click(askButton());
    expect(actions.ask).toHaveBeenCalledTimes(1);
  });

  it('a view without the field (an older fixture) keeps it on while live, off after', () => {
    const { show } = renderRoom(fixture('thinkingAloud'));
    expect(askButton().disabled).toBe(false);
    show({ ...fixture('thinkingAloud'), status: 'ended', askable: true });
    expect(askButton().disabled).toBe(true);
  });
});
