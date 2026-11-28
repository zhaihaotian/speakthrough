// @vitest-environment happy-dom
// The room re-renders on every keystroke in the editor and every tick of the timer. With a few
// hundred transcript lines that cost about 10 ms per update before the lines were memoised.
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixture } from './fixtures';
import { renderRoom } from './testkit';

const badgeRenders = vi.hoisted(() => ({ count: 0 }));

vi.mock('@uiw/react-codemirror', async () => (await import('./codeMirrorMock')).codeMirrorMock());
// Every transcript line and every tip renders one badge, so this counts their renders.
vi.mock('@/ui/components/SourceBadge', () => ({
  SourceBadge: () => {
    badgeRenders.count += 1;
    return null;
  },
}));

afterEach(cleanup);

describe('transcript and coach cards', () => {
  it('are not rendered again when only the code or the clock changes', () => {
    const view = fixture('offline');
    const { show } = renderRoom(view);
    const afterMount = badgeRenders.count;
    expect(afterMount).toBeGreaterThan(view.lines.filter((l) => l.who !== 'system').length);

    show({ ...view, code: `${view.code}\n# one more line`, elapsedSec: view.elapsedSec + 1 });
    show({ ...view, code: `${view.code}\n# and another`, elapsedSec: view.elapsedSec + 2, liveCaption: 'so…' });
    expect(badgeRenders.count).toBe(afterMount);
  });

  it('render the one new line when the transcript grows', () => {
    const view = fixture('edgeQuestion');
    const { show, container } = renderRoom(view);
    const afterMount = badgeRenders.count;
    const last = view.lines[view.lines.length - 1];
    if (!last) throw new Error('fixture has no lines');
    show({ ...view, lines: [...view.lines, { ...last, id: 'line-new', text: 'One more thought.' }] });
    expect(badgeRenders.count).toBe(afterMount + 1);
    expect(container.querySelectorAll('.line')).toHaveLength(view.lines.length + 1);
  });

  it('still call the latest actions after many renders', () => {
    const view = fixture('edgeQuestion');
    const { show, actions } = renderRoom(view);
    show({ ...view, elapsedSec: view.elapsedSec + 5 });
    fireEvent.click(screen.getAllByRole('button', { name: 'Replay this line' })[0] as HTMLElement);
    expect(actions.replay).toHaveBeenCalledWith('line-1');
  });
});
