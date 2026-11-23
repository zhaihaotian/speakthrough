// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BusyButton } from './BusyButton';
import { CheckField } from './CheckField';
import { ChoiceGroup } from './ChoiceGroup';
import { useAsyncAction, usePolling } from './hooks';
import { Notice } from './Notice';
import { ProgressBar } from './ProgressBar';
import { SourceBadge } from './SourceBadge';
import { StatusIcon } from './StatusIcon';
import { Tabs } from './Tabs';

afterEach(cleanup);

describe('Tabs', () => {
  function Demo() {
    const [active, setActive] = useState<'a' | 'b' | 'c'>('a');
    return (
      <Tabs
        label="Demo"
        active={active}
        onChange={(key) => setActive(key)}
        tabs={[
          { key: 'a', label: 'First', content: <input aria-label="kept" /> },
          { key: 'b', label: 'Second', content: <p>second panel</p> },
          { key: 'c', label: 'Third', content: <p>third panel</p> },
        ]}
      />
    );
  }

  it('shows one panel, keeps the others mounted, and links tabs to panels', () => {
    render(<Demo />);
    const first = screen.getByRole('tab', { name: 'First' });
    expect(first.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(first.id);
    expect(screen.getByRole('tabpanel').id).toBe(first.getAttribute('aria-controls'));

    fireEvent.change(screen.getByLabelText('kept'), { target: { value: 'typed' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Second' }));
    expect(screen.getByRole('tabpanel').textContent).toBe('second panel');
    fireEvent.click(screen.getByRole('tab', { name: 'First' }));
    expect(screen.getByLabelText<HTMLInputElement>('kept').value).toBe('typed');
  });

  it('has one tab stop and moves with the arrow keys, Home and End', () => {
    render(<Demo />);
    const tabs = () => screen.getAllByRole('tab');
    const selected = () => tabs().find((tab) => tab.getAttribute('aria-selected') === 'true')?.textContent;
    expect(tabs().map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);

    const list = screen.getByRole('tablist', { name: 'Demo' });
    fireEvent.keyDown(list, { key: 'ArrowRight' });
    expect(selected()).toBe('Second');
    expect(document.activeElement?.textContent).toBe('Second');
    fireEvent.keyDown(list, { key: 'ArrowLeft' });
    fireEvent.keyDown(list, { key: 'ArrowLeft' });
    expect(selected()).toBe('Third');
    fireEvent.keyDown(list, { key: 'Home' });
    expect(selected()).toBe('First');
    fireEvent.keyDown(list, { key: 'End' });
    expect(selected()).toBe('Third');
    expect(tabs().map((tab) => tab.tabIndex)).toEqual([-1, -1, 0]);
  });
});

describe('ChoiceGroup and CheckField', () => {
  it('is a labelled radio group that reports the chosen value', () => {
    const onChange = vi.fn();
    render(
      <ChoiceGroup
        legend="Strictness"
        value="strict"
        onChange={onChange}
        options={[{ value: 'strict', label: 'Strict', hint: 'Asks questions' }, { value: 'easy', label: 'Easygoing' }]}
      />,
    );
    expect(screen.getByRole('group', { name: 'Strictness' })).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Strict/ }).checked).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'Easygoing' }));
    expect(onChange).toHaveBeenCalledWith('easy');
  });

  it('checks nothing when the value matches no option', () => {
    render(<ChoiceGroup legend="Format" value={null} onChange={() => {}} options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} />);
    expect(screen.getAllByRole<HTMLInputElement>('radio').some((radio) => radio.checked)).toBe(false);
  });

  it('CheckField reports the new checked state and reads label and hint', () => {
    const onChange = vi.fn();
    render(<CheckField label="Headphones" hint="Talk over the interviewer" checked={false} onChange={onChange} />);
    fireEvent.click(screen.getByRole('checkbox', { name: /Headphones/ }));
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe('ProgressBar, StatusIcon, Notice, SourceBadge', () => {
  it('exposes a known amount as a percentage and clamps it', () => {
    const { rerender } = render(<ProgressBar value={0.256} label="Download" />);
    const bar = screen.getByRole('progressbar', { name: 'Download' });
    expect(bar.getAttribute('aria-valuenow')).toBe('26');
    rerender(<ProgressBar value={3} label="Download" />);
    expect(bar.getAttribute('aria-valuenow')).toBe('100');
    rerender(<ProgressBar value={-1} label="Download" />);
    expect(bar.getAttribute('aria-valuenow')).toBe('0');
  });

  it('has no value while the amount is unknown', () => {
    render(<ProgressBar value={null} label="Working" />);
    const bar = screen.getByRole('progressbar', { name: 'Working' });
    expect(bar.hasAttribute('aria-valuenow')).toBe(false);
    expect(bar.className).toContain('indeterminate');
  });

  it('StatusIcon says the state in words for screen readers', () => {
    const { container } = render(<><StatusIcon tone="ok" /><StatusIcon tone="busy" /><StatusIcon tone="error" /></>);
    expect(container.textContent).toContain('Ready');
    expect(container.textContent).toContain('Working');
    expect(container.textContent).toContain('Problem');
  });

  it('Notice announces errors at once and other tones only when asked', () => {
    render(<><Notice tone="error">broken</Notice><Notice tone="ok" live>saved</Notice><Notice tone="info">note</Notice></>);
    expect(screen.getByRole('alert').textContent).toBe('broken');
    expect(screen.getByRole('status').textContent).toBe('saved');
    expect(screen.getByText('note').getAttribute('role')).toBeNull();
  });

  it('SourceBadge marks where a line came from, and shows nothing without a source', () => {
    const { container, rerender } = render(<SourceBadge source="on_device" latencyMs={840} label />);
    expect(container.textContent).toBe('⚡ on-device · 0.8s');
    rerender(<SourceBadge source="cloud" />);
    expect(container.textContent).toBe('☁');
    rerender(<SourceBadge source={null} />);
    expect(container.textContent).toBe('');
  });
});

describe('BusyButton and useAsyncAction', () => {
  function Saver({ save }: { save: () => Promise<void> }) {
    const action = useAsyncAction(save);
    return (
      <>
        <BusyButton busy={action.busy} busyLabel="Saving…" onClick={() => { void action.run(); }}>Save</BusyButton>
        {action.error && <Notice tone="error">{action.error}</Notice>}
      </>
    );
  }

  it('shows that it is working, ignores a second click, and recovers', async () => {
    let finish: () => void = () => {};
    const save = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    render(<Saver save={save} />);
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });

    fireEvent.click(button);
    fireEvent.click(button);
    expect(save).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.textContent).toBe('Saving…');

    await act(async () => { finish(); });
    expect(button.disabled).toBe(false);
    expect(button.textContent).toBe('Save');
  });

  it('turns a rejection into readable text instead of an unhandled rejection', async () => {
    render(<Saver save={async () => { throw new TypeError('Failed to fetch.'); }} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(screen.getByRole('alert').textContent).toBe('Failed to fetch');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(false);
  });

  it('sets nothing after the component is gone', async () => {
    let fail: (err: Error) => void = () => {};
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { unmount } = render(<Saver save={() => new Promise<void>((_, reject) => { fail = reject; })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    unmount();
    await act(async () => { fail(new Error('late')); });
    expect(errors).not.toHaveBeenCalled();
  });
});

describe('usePolling', () => {
  function Poller({ active, tick }: { active: boolean; tick: () => Promise<unknown> }) {
    usePolling(active, tick, 1000);
    return null;
  }

  it('ticks only while active, never overlaps, and stops on unmount', async () => {
    vi.useFakeTimers();
    try {
      let release: () => void = () => {};
      const tick = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
      const { rerender, unmount } = render(<Poller active={false} tick={tick} />);
      await vi.advanceTimersByTimeAsync(3000);
      expect(tick).toHaveBeenCalledTimes(0);

      rerender(<Poller active tick={tick} />);
      await vi.advanceTimersByTimeAsync(3000);
      expect(tick).toHaveBeenCalledTimes(1); // the first tick has not finished, so no second one

      release();
      await vi.advanceTimersByTimeAsync(1000);
      expect(tick).toHaveBeenCalledTimes(2);

      unmount();
      release();
      await vi.advanceTimersByTimeAsync(5000);
      expect(tick).toHaveBeenCalledTimes(2);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps ticking after a tick that throws before it returns a promise', async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const tick = (): Promise<unknown> => {
        calls += 1;
        if (calls === 1) throw new Error('thrown synchronously');
        return Promise.resolve();
      };
      const { unmount } = render(<Poller active tick={tick} />);
      await vi.advanceTimersByTimeAsync(3000);
      expect(calls).toBe(3);
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });
});
