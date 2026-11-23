import { describe, expect, it } from 'vitest';
import { errorText } from './errorText';

describe('errorText', () => {
  it('uses the message of an Error, without a class prefix or a trailing full stop', () => {
    expect(errorText(new Error('The popup was closed.'))).toBe('The popup was closed');
    expect(errorText(new Error('QuotaExceededError: the disk is full'))).toBe('the disk is full');
  });

  it('accepts strings and falls back for anything without words', () => {
    expect(errorText('offline')).toBe('offline');
    expect(errorText(undefined)).toBe('something went wrong');
    expect(errorText({ code: 7 }, 'unknown reason')).toBe('unknown reason');
    expect(errorText(new Error(''))).toBe('something went wrong');
  });

  it('reads the message of an error-like object that is not an Error', () => {
    // What crosses a worker or an SDK boundary is often a plain object.
    expect(errorText({ message: 'The worker script did not load.' })).toBe('The worker script did not load');
    expect(errorText({ message: 42 }, 'unknown reason')).toBe('unknown reason');
    expect(errorText(null, 'unknown reason')).toBe('unknown reason');
  });

  it('keeps one short line of a long message', () => {
    const text = errorText(new Error(`${'x'.repeat(300)}\nstack line`));
    expect(text.length).toBe(198);
    expect(text.endsWith('…')).toBe(true);
  });
});
