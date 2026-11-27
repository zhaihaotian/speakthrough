import { describe, expect, it } from 'vitest';
import { aboutMinutes, lengthSpoken } from './clock';

describe('aboutMinutes', () => {
  it.each([
    [600, 'about 10 minutes'], [599, 'about 10 minutes'], [420, 'about 7 minutes'], [120, 'about 2 minutes'],
    [884, 'about 15 minutes'], [1200, 'about 20 minutes'], [1300, 'about 20 minutes'], [1380, 'about 25 minutes'],
    [2640, 'about 45 minutes'], [80, 'about a minute'], [45, 'about a minute'], [44, 'less than a minute'],
    [0, 'less than a minute'], [-10, 'less than a minute'],
  ])('%i seconds → %s', (sec, want) => {
    expect(aboutMinutes(sec)).toBe(want);
  });
});

describe('lengthSpoken', () => {
  it('says the interview length in minutes', () => {
    expect(lengthSpoken(45 * 60)).toBe('45 minutes');
    expect(lengthSpoken(40 * 60)).toBe('40 minutes');
    expect(lengthSpoken(60)).toBe('1 minute');
    expect(lengthSpoken(10)).toBe('1 minute');
  });
});
