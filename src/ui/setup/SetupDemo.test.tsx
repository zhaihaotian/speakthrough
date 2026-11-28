// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { flush } from './renderSetup';
import { SetupDemo } from './SetupDemo';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('SetupDemo', () => {
  it('opens the scene the address bar asks for, on the real problem bank', async () => {
    window.history.replaceState(null, '', '/?model=unsupported&picked&python=error&engine=whisper&whisper=blocked');
    render(<SetupDemo />);
    await flush();
    expect(screen.getByText('Speakthrough needs desktop Chrome with Gemini Nano. This browser does not have it.')).toBeTruthy();
    expect(screen.getByText(/Python did not load \(The Python files could not be downloaded\)/)).toBeTruthy();
    expect(screen.getAllByRole('radio').filter((el) => el.closest('.problem-row')).length).toBeGreaterThan(5);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Start interview' }).disabled).toBe(true);
    expect(screen.getByText('Waiting for: Gemini Nano, Python and the Whisper server.')).toBeTruthy();
  });

  it('with every requirement ready, the picked problem can start', async () => {
    window.history.replaceState(null, '', '/?picked&engine=nano');
    render(<SetupDemo />);
    await flush();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Start interview' }).disabled).toBe(false);
  });
});
