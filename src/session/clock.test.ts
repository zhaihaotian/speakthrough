import { describe, expect, it } from 'vitest';
import { aboutMinutes, checkpoints, isHalfGone, isTimeUp, lengthSpoken, secondsLeft } from './clock';

describe('secondsLeft', () => {
  it('counts down from the interview length and stops at zero', () => {
    expect(secondsLeft(2700, 0)).toBe(2700);
    expect(secondsLeft(2700, 2100)).toBe(600);
    expect(secondsLeft(2700, 2700)).toBe(0);
    expect(secondsLeft(2700, 9999)).toBe(0);
    expect(secondsLeft(2700, -5)).toBe(2700);
  });

  it('is null in practice mode, where nothing about time applies', () => {
    expect(secondsLeft(null, 500)).toBeNull();
    expect(isTimeUp(null, 1e9)).toBe(false);
    expect(isHalfGone(null, 1e9)).toBe(false);
  });

  it('knows half time and time up', () => {
    expect(isHalfGone(2700, 1349)).toBe(false);
    expect(isHalfGone(2700, 1350)).toBe(true);
    expect(isTimeUp(2700, 2699)).toBe(false);
    expect(isTimeUp(2700, 2700)).toBe(true);
  });
});

describe('checkpoints', () => {
  it('takes the default pair as scope cut and warning', () => {
    expect(checkpoints([900, 600], 2700)).toEqual({ scopeCutAt: 900, warnAt: 600 });
    expect(checkpoints([600, 900], 2700)).toEqual({ scopeCutAt: 900, warnAt: 600 });
  });

  it('treats a single value as the warning only, and uses the outer two of a longer list', () => {
    expect(checkpoints([600], 2700)).toEqual({ scopeCutAt: null, warnAt: 600 });
    expect(checkpoints([1200, 900, 600], 2700)).toEqual({ scopeCutAt: 1200, warnAt: 600 });
    expect(checkpoints([600, 600], 2700)).toEqual({ scopeCutAt: null, warnAt: 600 });
  });

  it('drops values that are not inside the interview, and anything that is not a positive number', () => {
    expect(checkpoints([900, 600], 600)).toEqual({ scopeCutAt: null, warnAt: null });
    expect(checkpoints([900, 600, 120], 800)).toEqual({ scopeCutAt: 600, warnAt: 120 });
    expect(checkpoints([Number.NaN, -1, 0, Number.POSITIVE_INFINITY, 300], 2700)).toEqual({ scopeCutAt: null, warnAt: 300 });
    expect(checkpoints([], 2700)).toEqual({ scopeCutAt: null, warnAt: null });
  });

  it('has none in practice mode', () => {
    expect(checkpoints([900, 600], null)).toEqual({ scopeCutAt: null, warnAt: null });
  });
});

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
