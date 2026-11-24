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
    window.history.replaceState(null, '', '/?model=unsupported&picked&python=error');
    render(<SetupDemo />);
    await flush();
    expect(screen.getByRole('radio', { name: 'Hybrid' }).closest('label')?.textContent).toMatch(/This browser has no on-device model/);
    expect(screen.getByText(/Python did not load \(The Python files could not be downloaded\)/)).toBeTruthy();
    expect(screen.getAllByRole('radio').filter((el) => el.closest('.problem-row')).length).toBeGreaterThan(5);
    // A problem is picked, so only the mode (here also the cloud agreement) is missing.
    expect(screen.getByText('Choose how the interviewer runs.')).toBeTruthy();
  });
});
