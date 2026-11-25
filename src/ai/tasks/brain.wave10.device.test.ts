// Wave 10 (decision 4): the cloud prompt changed, the device prompt is out of scope. This snapshot
// was taken BEFORE the wave-10 change to the shared prompt helpers: the device leg's system prompt
// and per-turn prompt for one fixture input must come out byte for byte the same afterwards.
// The input carries the wave-10 field `comesNext` and `mandatory: true`, so the snapshot also
// proves that neither the new "What comes next" row nor "Facts you must include" reaches it.

import { describe, expect, it } from 'vitest';
import type { TaskIO } from '@/contracts';
import { moment } from '../evidence/brainMoments';
import { DEVICE_SYSTEM, deviceTurnPrompt } from './brainPrompt';
import { interviewerTurn } from './interviewerTurn';

type In = TaskIO['interviewerTurn']['in'];

function fixture(): In {
  const m = moment('forgot-minus-one');
  return {
    ...m.input,
    brief: {
      ...m.input.brief,
      secLeft: 1500,
      mandatory: true,
      comesNext: 'When they say they are done you check the code against hidden tests; then 2 follow-up questions. There is no second problem.',
      hint: { level: 1, rung: 'What is the largest index you write to?' },
    },
  };
}

describe('wave 10: the device prompt is unchanged', () => {
  it('the device system prompt', () => {
    expect(DEVICE_SYSTEM).toMatchSnapshot();
    expect(interviewerTurn.deviceSystem).toBe(DEVICE_SYSTEM);
  });

  it('the device per-turn prompt for one fixture input', () => {
    const text = deviceTurnPrompt(fixture());
    expect(text).toMatchSnapshot();
    expect(interviewerTurn.turnPrompt(fixture())).toBe(text);
  });

  it('a retry note (second pass) does not change the device prompt', () => {
    const text = deviceTurnPrompt({ ...fixture(), retry: { say: 'What would you assume?', why: 'asks a question about the problem' } });
    expect(text).toBe(deviceTurnPrompt(fixture()));
    expect(text).not.toMatch(/PREVIOUS ATTEMPT/);
  });
});
