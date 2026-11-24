// The device sessions on their own: a clone that lands after its call was cancelled (review m5).

import { describe, expect, it } from 'vitest';
import { createDeviceSessions } from './deviceSession';
import { FakeLanguageModel } from './testingDevice';

describe('createDeviceSessions', () => {
  it('a clone that resolves after the abort is destroyed when it lands (it would keep a model context alive)', async () => {
    const lm = new FakeLanguageModel();
    lm.answer = () => '{}';
    let land: () => void = () => {};
    const late = new Promise<void>((r) => { land = r; });
    lm.cloneGate = () => late;
    const sessions = createDeviceSessions(lm);
    const controller = new AbortController();
    const call = sessions.promptBrain([{ role: 'system', content: 'rules' }], 'turn', {}, controller.signal);
    await new Promise((r) => { setImmediate(r); });
    controller.abort();
    await expect(call).rejects.toMatchObject({ kind: 'aborted' });
    land();
    await new Promise((r) => { setImmediate(r); });
    const clones = lm.sessions.filter((s) => s.base !== null);
    expect(clones).toHaveLength(1);
    expect(clones[0]?.destroyed).toBe(true);
    // The base itself was not broken by a cancel: it stays.
    expect(lm.brainBases[0]?.destroyed).toBe(false);
  });

  it('prepare never rejects when create fails, and the next call creates the base again', async () => {
    const lm = new FakeLanguageModel();
    lm.createFails = true;
    const sessions = createDeviceSessions(lm);
    await expect(sessions.prepare([{ role: 'system', content: 'rules' }], 'hear')).resolves.toBeUndefined();
    lm.createFails = false;
    lm.answer = () => 'hello';
    await expect(sessions.promptHearing('hear', new Blob([]), 'Transcribe', new AbortController().signal)).resolves.toBe('hello');
    expect(lm.creates).toHaveLength(3);
  });
});
