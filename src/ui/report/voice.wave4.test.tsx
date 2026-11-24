// @vitest-environment happy-dom
// Wave 4, decision 2 (speech report request): the report's Listen buttons follow the mode's voice
// rule. Private mode: device voice only (deviceOnly), never an online voice; hybrid: unchanged.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CLOUD_REPORT_A, LINES_A } from './fixtures';
import { ReportView } from './ReportView';
import { Provide, fakeServices, fakeSpeaker } from './testing';

afterEach(cleanup);

function listen(mode: 'private' | 'hybrid') {
  const speaker = fakeSpeaker();
  const fake = fakeServices({ speaker: speaker.speaker });
  fake.services.updateSettings({ interviewMode: mode });
  render(<Provide services={fake.services}><ReportView report={CLOUD_REPORT_A} lines={LINES_A} /></Provide>);
  const card = screen.getByRole('region', { name: 'How a fluent speaker would explain it' });
  fireEvent.click(within(card).getByRole('button', { name: /^Listen/ }));
  return speaker.speaker.speak;
}

describe('report Listen and the private-mode voice', () => {
  it('private mode: the paragraph is read only by a voice on this device', () => {
    expect(listen('private')).toHaveBeenCalledWith(CLOUD_REPORT_A.nativeWalkthrough, { rate: 1, localOnly: true, deviceOnly: true });
  });

  it('hybrid mode: any voice may read it', () => {
    expect(listen('hybrid')).toHaveBeenCalledWith(CLOUD_REPORT_A.nativeWalkthrough, { rate: 1 });
  });
});
