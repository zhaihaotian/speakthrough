// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderSetup } from './renderSetup';

afterEach(cleanup);

const startButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Start interview' });
const block = () => screen.getByRole('region', { name: 'How the interviewer runs' });
const consent = () => screen.queryByRole<HTMLInputElement>('checkbox', { name: /Cloud mode/ });
const NO_MODEL_CONSENT = 'This browser has no on-device model. To run the interviewer, what I say and type will be sent to Gemini in the cloud.';
const CLOUD_MISS = 'If the cloud does not answer in time, the interviewer says nothing and a note on the screen tells you.';

describe('wave 11: "How the interviewer runs" (one way, no choice)', () => {
  it('with a usable model: no radio, no agreement, and Start needs only a problem', async () => {
    await renderSetup({ onDevice: 'available' });
    expect(block()).toBeTruthy();
    expect(screen.queryAllByRole('radio', { name: /Hybrid|Private/ })).toHaveLength(0);
    expect(consent()).toBeNull();
    expect(startButton().disabled).toBe(true);
    expect(screen.getByText('To start: pick a problem.')).toBeTruthy();
    cleanup();

    const { onStart } = await renderSetup({ onDevice: 'available', settings: { lastProblemId: 'two-sum' } });
    expect(startButton().disabled).toBe(false);
    fireEvent.click(startButton());
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it('the block says what is sent, that the voice stays on the device, and never "never uploaded"', async () => {
    await renderSetup({ onDevice: 'available' });
    const text = block().textContent ?? '';
    expect(text).toContain("A larger Gemini model in the cloud writes the interviewer's replies.");
    expect(text).toContain('the text of it, your code and your test results are sent to Google');
    expect(text).toContain('Your voice is never sent: it is heard on this device.');
    expect(text).not.toMatch(/never uploaded|nothing leaves this device/i);
    expect(document.body.textContent).not.toMatch(/never uploaded|nothing leaves this device/i);
  });

  it('wave 11, decision 3: says what a cloud miss does since wave 10, never that built-in replies take over', async () => {
    await renderSetup({ onDevice: 'available' });
    expect(block().textContent).toContain(CLOUD_MISS);
    expect(document.body.textContent).not.toMatch(/built-in replies take over|Private mode/);
  });

  it('does not claim the voice stays here while the browser may use its online speech service', async () => {
    await renderSetup({ onDevice: 'available', speech: { supported: true, onDevice: 'unavailable' } });
    expect(block().textContent).not.toContain('Your voice is never sent');
    expect(block().textContent).toContain('online speech service');
  });

  it('without a usable model: Start stays disabled until the cloud-mode agreement is ticked', async () => {
    const { controls, services, onStart } = await renderSetup({ onDevice: 'unsupported', settings: { lastProblemId: 'two-sum' } });
    const box = consent();
    expect(box).not.toBeNull();
    expect(box?.checked).toBe(false);
    expect(block().textContent).toContain(NO_MODEL_CONSENT);
    expect(block().textContent).toContain(CLOUD_MISS);
    expect(startButton().disabled).toBe(true);
    expect(screen.getByText('To start: agree to cloud mode under “How the interviewer runs”.')).toBeTruthy();
    fireEvent.click(startButton());
    expect(onStart).not.toHaveBeenCalled();

    fireEvent.click(consent()!);
    expect(controls.calls.updateSettings).toContainEqual({ cloudModeAccepted: true });
    expect(services.settings().cloudModeAccepted).toBe(true);
    expect(consent()?.checked).toBe(true);
    expect(startButton().disabled).toBe(false);
    expect(screen.getByRole('region', { name: 'Privacy in this mode' }).textContent).toContain('Cloud mode');
    fireEvent.click(startButton());
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it('the agreement can be taken back, and Start is disabled again', async () => {
    const { controls } = await renderSetup({ onDevice: 'downloadable', settings: { cloudModeAccepted: true, lastProblemId: 'two-sum' } });
    expect(consent()?.checked).toBe(true);
    expect(startButton().disabled).toBe(false);
    fireEvent.click(consent()!);
    expect(controls.calls.updateSettings).toContainEqual({ cloudModeAccepted: false });
    expect(startButton().disabled).toBe(true);
  });

  it('without a problem and without the agreement, the blocker names both steps', async () => {
    await renderSetup({ onDevice: 'unavailable' });
    expect(screen.getByText('To start: pick a problem, and agree to cloud mode under “How the interviewer runs”.')).toBeTruthy();
  });

  it('while still checking for the model, no agreement is asked yet', async () => {
    await renderSetup(
      { lastKnownOnDevice: 'not_responding', onDevice: 'unavailable', settings: { lastProblemId: 'two-sum' } },
      (controls) => { controls.handlers.refreshOnDevice = () => new Promise(() => {}); },
    );
    expect(consent()).toBeNull();
    expect(startButton().disabled).toBe(true);
  });

  it('with the model, nothing ever sets cloudModeAccepted', async () => {
    const { controls } = await renderSetup({ onDevice: 'available', settings: { lastProblemId: 'two-sum' } });
    fireEvent.click(startButton());
    expect(controls.calls.updateSettings).not.toContainEqual(expect.objectContaining({ cloudModeAccepted: true }));
    expect(block().textContent).not.toContain('Cloud mode');
  });
});
