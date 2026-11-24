// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderSetup } from './renderSetup';

afterEach(cleanup);

const startButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Start interview' });
const radio = (name: 'Hybrid' | 'Private') => screen.getByRole<HTMLInputElement>('radio', { name });
const card = (name: 'Hybrid' | 'Private') => radio(name).closest('label')?.textContent ?? '';
const chooser = () => screen.getByRole('group', { name: 'How the interviewer runs' });

describe('A23 (setup-ui part): the interviewer mode chooser', () => {
  it('A23: Start disabled until a mode is chosen; no card is selected before', async () => {
    const { onStart } = await renderSetup({ settings: { interviewMode: null, lastProblemId: 'two-sum' } });
    expect(radio('Hybrid').checked).toBe(false);
    expect(radio('Private').checked).toBe(false);
    expect(startButton().disabled).toBe(true);
    expect(screen.getByText('Choose how the interviewer runs.')).toBeTruthy();
    fireEvent.click(startButton());
    expect(onStart).not.toHaveBeenCalled();

    fireEvent.click(radio('Private'));
    expect(startButton().disabled).toBe(false);
    fireEvent.click(startButton());
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it('A23: Hybrid comes first and is marked Recommended', async () => {
    await renderSetup({ settings: { interviewMode: null } });
    const radios = within(chooser()).getAllByRole('radio');
    expect(radios.map((r) => r.getAttribute('value'))).toEqual(['hybrid', 'private']);
    expect(card('Hybrid')).toContain('Recommended');
    expect(card('Private')).not.toContain('Recommended');
  });

  it('A23: the choice persists through updateSettings', async () => {
    const { controls, services } = await renderSetup({ settings: { interviewMode: null } });
    fireEvent.click(radio('Hybrid'));
    expect(controls.calls.updateSettings).toContainEqual({ interviewMode: 'hybrid' });
    expect(services.settings().interviewMode).toBe('hybrid');
    fireEvent.click(radio('Private'));
    expect(controls.calls.updateSettings).toContainEqual({ interviewMode: 'private' });
    expect(radio('Private').checked).toBe(true);
    cleanup();

    // A later visit shows the stored choice.
    await renderSetup({ settings: { interviewMode: 'private', lastProblemId: 'two-sum' } });
    expect(radio('Private').checked).toBe(true);
    expect(startButton().disabled).toBe(false);
  });

  it('A23: Hybrid copy says the voice stays on the device, and never "never uploaded"', async () => {
    await renderSetup({ settings: { interviewMode: null } });
    const hybrid = card('Hybrid');
    expect(hybrid).toContain("A larger Gemini model in the cloud writes the interviewer's replies.");
    expect(hybrid).toContain('the text of it, your code and your test results are sent to Google');
    expect(hybrid).toContain('Your voice is never sent: it is heard on this device.');
    // Wave 4 decision 1: the built-in replies take over, not Gemini Nano.
    expect(hybrid).toContain('If the cloud is slow or offline, the built-in replies take over.');
    expect(hybrid).not.toMatch(/never uploaded|nothing leaves this device/i);
    // The page as a whole makes neither claim while Hybrid is chosen.
    fireEvent.click(radio('Hybrid'));
    expect(document.body.textContent).not.toMatch(/never uploaded|nothing leaves this device/i);
  });

  it('A23: Private copy is honest about the two uploads', async () => {
    await renderSetup({ settings: { interviewMode: null } });
    const priv = card('Private');
    // Wave 4 decisions 1 and 2: rules word the replies; the fake browser has a device voice.
    // Wave 5 decision 7: the rules only until the pass; the upload sentences were reworded with it.
    expect(priv).toContain("Until your code passes every hidden test, the interviewer's replies come from built-in rules that read your code and the test results");
    // Wave 6 (wave-5 ui-review m2): what stays here names the two uploads; the voice sentence names the interviewer.
    expect(priv).toContain('Apart from that check and the final report, what you say and type stays here.');
    expect(priv).toContain('The interviewer speaks with a voice on this device.');
    expect(priv).toContain('After that, your code is sent once to the cloud for a complexity check.');
    expect(priv).toContain('The final report is sent only if you confirm.');
  });

  it('A23: does not claim the voice stays here while the browser may use its online speech service', async () => {
    await renderSetup({ settings: { interviewMode: null }, speech: { supported: true, onDevice: 'unavailable' } });
    expect(card('Hybrid')).not.toContain('Your voice is never sent');
    expect(card('Hybrid')).toContain('online speech service');
    expect(card('Private')).not.toContain('What you say and type stays here');
  });

  it('A23: Private disabled, with the reason, without the model', async () => {
    const { controls } = await renderSetup({ onDevice: 'downloadable', settings: { interviewMode: null } });
    expect(radio('Private').disabled).toBe(true);
    expect(card('Private')).toContain('Needs the on-device model: download it under “Get ready”.');
    fireEvent.click(radio('Private'));
    expect(controls.calls.updateSettings).not.toContainEqual({ interviewMode: 'private' });
  });

  it('A23: Private chosen earlier, but the model is not usable now: Start says what to do', async () => {
    await renderSetup({ onDevice: 'not_responding', settings: { interviewMode: 'private', lastProblemId: 'two-sum' } });
    expect(radio('Private').checked).toBe(false);
    expect(startButton().disabled).toBe(true);
    expect(screen.getByText('To start: retry the on-device model, or choose Hybrid.')).toBeTruthy();
  });

  it('A23: no-model machines offer only Hybrid and choosing it sets cloudModeAccepted', async () => {
    const { controls, services } = await renderSetup({ onDevice: 'unsupported', settings: { interviewMode: null, lastProblemId: 'two-sum' } });
    expect(screen.queryByRole('radio', { name: 'Private' })).toBeNull();
    expect(within(chooser()).getAllByRole('radio')).toHaveLength(1);
    // The cloud-mode consent text is on the card, and the fallback names the built-in replies.
    expect(card('Hybrid')).toContain('This browser has no on-device model. To run the interviewer, what I say and type will be sent to Gemini in the cloud.');
    expect(card('Hybrid')).toContain('If the cloud is slow or offline, the built-in replies take over.');
    expect(card('Hybrid')).not.toMatch(/never uploaded|nothing leaves this device/i);
    expect(startButton().disabled).toBe(true);

    fireEvent.click(radio('Hybrid'));
    expect(controls.calls.updateSettings).toContainEqual({ interviewMode: 'hybrid', cloudModeAccepted: true });
    expect(services.settings()).toMatchObject({ interviewMode: 'hybrid', cloudModeAccepted: true });
    expect(radio('Hybrid').checked).toBe(true);
    expect(startButton().disabled).toBe(false);
    expect(screen.getByRole('region', { name: 'Privacy in this mode' }).textContent).toContain('Cloud mode');
  });

  it('A23: with the model, choosing Hybrid is not a cloud-mode consent', async () => {
    const { controls } = await renderSetup({ onDevice: 'available', settings: { interviewMode: null } });
    fireEvent.click(radio('Hybrid'));
    expect(controls.calls.updateSettings).toContainEqual({ interviewMode: 'hybrid' });
    expect(controls.calls.updateSettings).not.toContainEqual(expect.objectContaining({ cloudModeAccepted: true }));
    expect(card('Hybrid')).not.toContain('Cloud mode');
  });
});
