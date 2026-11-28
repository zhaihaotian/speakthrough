// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred } from '../fakeServices';
import { flush, renderSetup } from '../renderSetup';
import { WHISPER_COMMAND, WHISPER_WHERE } from './engineText';
import { WHISPER_POLL_MS } from './useWhisper';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const startButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Start interview' });
const card = () => {
  const section = screen.getByRole('heading', { name: /Speech engine/ }).closest('section');
  if (!section) throw new Error('no Speech engine card');
  return within(section);
};
const choice = (name: RegExp) => card().getByRole<HTMLInputElement>('radio', { name });
const PICKED = { lastProblemId: 'two-sum' };

describe('Speech engine: the choice', () => {
  it('nothing is chosen on a first visit, and Start waits for a choice', async () => {
    await renderSetup({ settings: { ...PICKED, speechEngine: null } });
    expect(choice(/Whisper on your GPU/).checked).toBe(false);
    expect(choice(/Gemini Nano in Chrome/).checked).toBe(false);
    expect(screen.getByText('Waiting for: a speech engine.')).toBeTruthy();
    expect(card().queryByRole('button', { name: /Test: say one sentence/ })).toBeNull();
  });

  it('remembers the choice and starts with it', async () => {
    const { services, onStart } = await renderSetup({ settings: { ...PICKED, speechEngine: null } });
    fireEvent.click(choice(/Gemini Nano in Chrome/));
    expect(services.settings().speechEngine).toBe('nano');
    expect(startButton().disabled).toBe(false);
    fireEvent.click(startButton());
    expect(onStart.mock.calls[0]?.[1]).toBe('nano');
  });

  it('Gemini Nano cannot be picked where it takes no audio', async () => {
    await renderSetup({ onDeviceAudio: 'unavailable', settings: { ...PICKED, speechEngine: null } });
    await flush();
    expect(choice(/Gemini Nano in Chrome/).disabled).toBe(true);
    expect(card().getByText('Gemini Nano cannot take audio on this device. Pick Whisper.')).toBeTruthy();
  });

  it('the Nano engine waits for its audio input', async () => {
    await renderSetup({ onDeviceAudio: 'downloadable', settings: PICKED });
    expect(card().getByText('Get its audio input in the Gemini Nano row of Requirements.')).toBeTruthy();
    expect(startButton().disabled).toBe(true);
  });
});

describe('Speech engine: Whisper on your GPU', () => {
  const WHISPER = { ...PICKED, speechEngine: 'whisper' as const };

  it('shows the one-line start command and asks nothing before the Connect click', async () => {
    const { controls } = await renderSetup({ settings: WHISPER });
    expect(card().getByText(WHISPER_COMMAND)).toBeTruthy();
    expect(card().getByText(WHISPER_WHERE)).toBeTruthy();
    expect(controls.calls.speechServer).toBe(0);
    expect(card().getByText(/then press Connect/)).toBeTruthy();
    expect(screen.getByText('Waiting for: the Whisper server.')).toBeTruthy();
  });

  it('Connect makes the first check inside the click, then the card is ready and Start goes', async () => {
    const { controls } = await renderSetup({ settings: WHISPER });
    const health = deferred<{ model: string; device: string | null } | null>();
    controls.handlers.speechServer = () => health.promise;
    fireEvent.click(card().getByRole('button', { name: 'Connect' }));
    expect(controls.calls.speechServer).toBe(1);
    expect(card().getByText('Connecting to the speech server…')).toBeTruthy();

    health.resolve({ model: 'large-v3-turbo', device: 'cuda' });
    await flush();
    expect(card().getByText('Ready: Whisper large-v3-turbo answers on the GPU.')).toBeTruthy();
    expect(startButton().disabled).toBe(false);
  });

  it('asks again every 3 s while selected, and follows a server that stops', async () => {
    vi.useFakeTimers();
    const { controls } = await renderSetup({ settings: WHISPER });
    fireEvent.click(card().getByRole('button', { name: 'Connect' }));
    await flush();
    expect(startButton().disabled).toBe(false);
    const after = controls.calls.speechServer;

    controls.setSpeechServer(null);
    await act(async () => { await vi.advanceTimersByTimeAsync(WHISPER_POLL_MS); });
    expect(controls.calls.speechServer).toBe(after + 1);
    expect(card().getByText(/does not answer at 127\.0\.0\.1:8770/)).toBeTruthy();
    expect(startButton().disabled).toBe(true);

    // Not asked while the other engine is selected.
    fireEvent.click(choice(/Gemini Nano in Chrome/));
    const nano = controls.calls.speechServer;
    await act(async () => { await vi.advanceTimersByTimeAsync(WHISPER_POLL_MS * 3); });
    expect(controls.calls.speechServer).toBe(nano);
  });

  it('tells a blocked local-network permission from a server that is not running', async () => {
    const { controls } = await renderSetup({ settings: WHISPER, speechServer: null });
    fireEvent.click(card().getByRole('button', { name: 'Connect' }));
    await flush();
    expect(card().getByText(/does not answer at 127\.0\.0\.1:8770/)).toBeTruthy();

    controls.setPermission('loopback-network', 'denied');
    fireEvent.click(card().getByRole('button', { name: 'Connect' }));
    await flush();
    expect(card().getByText(/Chrome blocks this page from reaching the speech server/)).toBeTruthy();
    expect(startButton().disabled).toBe(true);
  });

  it('a server on the CPU is not ready', async () => {
    await renderSetup({ settings: WHISPER, speechServer: { model: 'large-v3-turbo', device: 'cpu' } });
    fireEvent.click(card().getByRole('button', { name: 'Connect' }));
    await flush();
    expect(card().getByText(/runs on the cpu, not the GPU/)).toBeTruthy();
    expect(startButton().disabled).toBe(true);
  });

  it('connects by itself when Chrome already allows this page to reach the server', async () => {
    const { controls } = await renderSetup({ settings: WHISPER, permissions: { 'loopback-network': 'granted' } });
    await flush();
    expect(controls.calls.speechServer).toBeGreaterThanOrEqual(1);
    expect(card().getByText('Ready: Whisper large-v3-turbo answers on the GPU.')).toBeTruthy();
  });
});
