// @vitest-environment happy-dom
// Wave 4, decision 2 (speech report request): the report's Listen buttons follow the voice rule.
// Since wave 11 there is one rule (hybrid): any voice may read the paragraph. Private mode's
// device-only replay was removed with the mode.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Settings } from '@/contracts';
import { CLOUD_REPORT_A, LINES_A } from './fixtures';
import { ReportView } from './ReportView';
import { Provide, fakeServices, fakeSpeaker } from './testing';

afterEach(cleanup);

function listen(settings: Partial<Settings> = {}) {
  const speaker = fakeSpeaker();
  const fake = fakeServices({ speaker: speaker.speaker });
  fake.services.updateSettings(settings);
  render(<Provide services={fake.services}><ReportView report={CLOUD_REPORT_A} lines={LINES_A} /></Provide>);
  const card = screen.getByRole('region', { name: 'How a fluent speaker would explain it' });
  fireEvent.click(within(card).getByRole('button', { name: /^Listen/ }));
  return speaker.speaker.speak;
}

describe('report Listen and the voice', () => {
  it('hybrid mode: any voice may read it', () => {
    expect(listen()).toHaveBeenCalledWith(CLOUD_REPORT_A.nativeWalkthrough, { rate: 1 });
  });

  it('wave 11: a stale stored interviewMode from before the wave changes nothing', () => {
    const stale = { interviewMode: 'private' } as unknown as Partial<Settings>;
    expect(listen(stale)).toHaveBeenCalledWith(CLOUD_REPORT_A.nativeWalkthrough, { rate: 1 });
  });
});
