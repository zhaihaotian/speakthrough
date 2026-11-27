// Test helper: renders the Setup screen around fakeServices(). Imported by the *.test.tsx files only.

import { act, render } from '@testing-library/react';
import { vi } from 'vitest';
import { ServicesProvider } from '@/app/context';
import type { SetupScreenProps } from '@/contracts';
import { fakeServices } from './fakeServices';
import type { FakeControls, FakeOptions } from './fakeServices';
import { SetupScreen } from './index';
import { DeviceAccessProvider } from './readiness/access';

/** Lets pending promise chains (probes, saves) run and React apply what they set. */
export async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}

/** `prepare` runs before the first render, to replace a handler the screen calls on mount. */
export async function renderSetup(options: FakeOptions = {}, prepare?: (controls: FakeControls) => void) {
  const fake = fakeServices(options);
  prepare?.(fake.controls);
  const onStart = vi.fn<SetupScreenProps['onStart']>(() => Promise.resolve());
  const onHistory = vi.fn<SetupScreenProps['onHistory']>();
  const view = render(
    <ServicesProvider services={fake.services}>
      <DeviceAccessProvider access={fake.controls.access}>
        <SetupScreen onStart={onStart} onHistory={onHistory} />
      </DeviceAccessProvider>
    </ServicesProvider>,
  );
  await flush();
  return { ...fake, onStart, onHistory, view };
}
