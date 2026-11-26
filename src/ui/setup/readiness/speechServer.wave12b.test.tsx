// @vitest-environment happy-dom
// Wave 12b, H5 (setup part): the "Speech recognition" row names the engine that hears each finished
// turn (Whisper on this computer when the local speech server answers, else Gemini Nano, else the
// recogniser's text as it is), and the mic check does not credit Gemini Nano for what the server heard.
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeMicCheck } from '../fakeServices';
import { flush, renderSetup } from '../renderSetup';
import { hearingLine } from './OtherRows';

afterEach(cleanup);

const row = (title: string) => {
  const item = screen.getByText(title).closest('li');
  if (!item) throw new Error(`no checklist row titled ${title}`);
  return item;
};

describe('H5: the engine in the Speech recognition row', () => {
  it('the local server answers on the GPU: Whisper on this computer\'s GPU, the audio stays here', async () => {
    await renderSetup({ speechServer: { model: 'large-v3-turbo', device: 'cuda' } });
    expect(row('Speech recognition').textContent).toContain(
      "Each turn you finish is then heard again by Whisper (large-v3-turbo) on this computer's GPU, through the local speech server; the audio stays on this computer.",
    );
  });

  it('a server on the CPU is not called a GPU', async () => {
    await renderSetup({ speechServer: { model: 'large-v3-turbo', device: 'cpu' } });
    expect(row('Speech recognition').textContent).toContain('Whisper (large-v3-turbo) on this computer, through the local speech server');
    expect(row('Speech recognition').textContent).not.toContain('GPU');
  });

  it('no server, Gemini Nano takes audio: Gemini Nano in Chrome', async () => {
    await renderSetup({ speechServer: null, onDeviceAudio: 'available' });
    expect(row('Speech recognition').textContent).toContain('Each turn you finish is then heard again by Gemini Nano in Chrome, on this device.');
    expect(row('Speech recognition').textContent).not.toContain('Whisper');
  });

  it('a client without the probe (the fake client) is the same as no server', async () => {
    await renderSetup({ onDeviceAudio: 'available' });
    expect(row('Speech recognition').textContent).toContain('Gemini Nano in Chrome');
  });

  it('neither: the recogniser\'s text is used as it is', async () => {
    await renderSetup({ speechServer: null, onDeviceAudio: 'unavailable' });
    expect(row('Speech recognition').textContent).toContain("No model here can listen to audio, so the recogniser's text of each turn is used as it is.");
  });

  it('nothing is claimed while the checks are out', () => {
    expect(hearingLine({ status: 'checking', model: null, gpu: false }, 'audio')).toBeNull();
    expect(hearingLine({ status: 'none', model: null, gpu: false }, 'checking')).toBeNull();
    expect(hearingLine({ status: 'up', model: null, gpu: true }, 'checking')).toContain("Whisper on this computer's GPU");
  });
});

describe('H5: the mic check with the local server', () => {
  it('says "Heard on this computer", not "Gemini Nano heard"', async () => {
    const check = fakeMicCheck({ draft: 'i would use a hash map', heard: 'I would use a hash map.' });
    await renderSetup({ speechServer: { model: 'large-v3-turbo', device: 'cuda' } }, (c) => { c.handlers.createMicCheck = () => check; });
    fireEvent.click(screen.getByRole('button', { name: 'Check your microphone' }));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await flush();
    const mic = row('Microphone');
    expect(mic.textContent).toContain('Heard on this computer: I would use a hash map.');
    expect(mic.textContent).not.toContain('Gemini Nano heard');
  });
});
