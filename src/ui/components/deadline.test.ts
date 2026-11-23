import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withDeadline } from './deadline';

describe('withDeadline', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('passes an answer or a failure through and leaves no timer behind', async () => {
    await expect(withDeadline(Promise.resolve('yes'), 1000, 'The check')).resolves.toBe('yes');
    await expect(withDeadline(Promise.reject(new Error('no')), 1000, 'The check')).rejects.toThrow('no');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects once the time is up, and drops an answer that comes later', async () => {
    let answer: (value: string) => void = () => {};
    const waiting = withDeadline(new Promise<string>((resolve) => { answer = resolve; }), 1000, 'The check');
    const outcome = waiting.then((value) => `answered ${value}`, (err: unknown) => (err as Error).message);
    await vi.advanceTimersByTimeAsync(999);
    await vi.advanceTimersByTimeAsync(1);
    expect(await outcome).toBe('The check did not answer');
    answer('late');
    await vi.advanceTimersByTimeAsync(0);
    expect(await outcome).toBe('The check did not answer');
  });
});
