import { describe, expect, it, vi } from 'vitest';
import { EMPTY_METER } from '@/contracts';
import type { CallRecord, PrivacyEntry } from '@/contracts';
import { createMeter } from './meter';

function call(patch: Partial<CallRecord> = {}): CallRecord {
  return { t: 0, task: 'classifyUtterance', source: 'on_device', latencyMs: 800, ok: true, ...patch };
}

const VOICE: PrivacyEntry = { t: 3, where: 'device', what: 'Speech → text', data: 'your voice' };

describe('createMeter', () => {
  it('starts empty', () => {
    const meter = createMeter();
    expect(meter.snapshot()).toEqual(EMPTY_METER);
    expect(meter.privacyLog()).toEqual([]);
  });

  it('counts calls by where they ran', () => {
    const meter = createMeter();
    meter.record(call());
    meter.record(call({ task: 'pickHint' }));
    meter.record(call({ task: 'reviewCode', source: 'cloud', model: 'gemini-3.5-flash-lite' }));
    meter.record(call({ source: 'rule', latencyMs: 0 }));

    const snap = meter.snapshot();
    expect(snap.onDevice).toBe(2);
    expect(snap.cloud).toBe(1);
    expect(snap.rule).toBe(1);
  });

  it('keeps per-task counts', () => {
    const meter = createMeter();
    meter.record(call());
    meter.record(call({ source: 'rule' }));
    meter.record(call({ source: 'cloud', fellBack: true }));
    meter.record(call({ task: 'finalReport', source: 'cloud' }));

    expect(meter.snapshot().byTask).toEqual({
      classifyUtterance: { onDevice: 1, cloud: 1, rule: 1 },
      finalReport: { onDevice: 0, cloud: 1, rule: 0 },
    });
  });

  it('averages latency per source, over successful calls only', () => {
    const meter = createMeter();
    expect(meter.snapshot().avgOnDeviceMs).toBeNull();
    expect(meter.snapshot().avgCloudMs).toBeNull();

    meter.record(call({ latencyMs: 800 }));
    meter.record(call({ latencyMs: 1000 }));
    meter.record(call({ latencyMs: 8000, ok: false }));
    meter.record(call({ source: 'cloud', latencyMs: 1500 }));
    meter.record(call({ source: 'cloud', latencyMs: 42000, ok: false }));
    meter.record(call({ source: 'rule', latencyMs: 1 }));

    const snap = meter.snapshot();
    expect(snap.avgOnDeviceMs).toBe(900);
    expect(snap.avgCloudMs).toBe(1500);
  });

  it('does not count a call that produced no answer', () => {
    const meter = createMeter();
    const before = meter.snapshot();
    const cb = vi.fn();
    meter.subscribe(cb);

    meter.record(call({ source: 'cloud', task: 'finalReport', ok: false }));

    expect(meter.snapshot()).toBe(before);
    expect(meter.snapshot()).toEqual(EMPTY_METER);
    expect(cb).not.toHaveBeenCalled();
  });

  describe('the cloud voice', () => {
    const line = (patch: Partial<CallRecord> = {}): CallRecord =>
      call({ task: 'speak', source: 'cloud', model: 'gemini-3.8-flash-tts', latencyMs: 800, ...patch });

    it('is counted as voice lines, not as cloud inference', () => {
      const meter = createMeter();
      for (let i = 0; i < 9; i += 1) meter.record(line());
      meter.record(call({ task: 'reviewCode', source: 'cloud', latencyMs: 5500 }));
      meter.record(call({ task: 'finalReport', source: 'cloud', latencyMs: 4500 }));
      meter.record(call());

      const snap = meter.snapshot();
      expect(snap.voice).toBe(9);
      expect(snap.cloud).toBe(2);
      expect(snap.onDevice).toBe(1);
      expect(snap.rule).toBe(0);
    });

    it('has its own average (time to first audio), kept out of the cloud average', () => {
      const meter = createMeter();
      expect(meter.snapshot().avgVoiceMs).toBeNull();

      meter.record(line({ latencyMs: 700 }));
      meter.record(line({ latencyMs: 900 }));
      expect(meter.snapshot().avgVoiceMs).toBe(800);
      expect(meter.snapshot().avgCloudMs).toBeNull();

      meter.record(call({ task: 'reviewCode', source: 'cloud', latencyMs: 5500 }));
      expect(meter.snapshot().avgCloudMs).toBe(5500);
      expect(meter.snapshot().avgVoiceMs).toBe(800);
      expect(meter.snapshot().avgOnDeviceMs).toBeNull();
    });

    it('is still listed under its task, for the report', () => {
      const meter = createMeter();
      meter.record(line());
      meter.record(line());
      meter.record(call({ task: 'reviewCode', source: 'cloud' }));

      expect(meter.snapshot().byTask).toEqual({
        speak: { onDevice: 0, cloud: 2, rule: 0 },
        reviewCode: { onDevice: 0, cloud: 1, rule: 0 },
      });
    });

    it('does not count a line the cloud voice failed to speak', () => {
      const meter = createMeter();
      meter.record(line({ ok: false, latencyMs: 11000 }));
      expect(meter.snapshot()).toEqual(EMPTY_METER);
    });

    it('counts a line with an unusable latency but keeps it out of the average', () => {
      const meter = createMeter();
      meter.record(line({ latencyMs: 600 }));
      meter.record(line({ latencyMs: Number.NaN }));
      expect(meter.snapshot().voice).toBe(2);
      expect(meter.snapshot().avgVoiceMs).toBe(600);
    });

    it('only means the cloud: a speak record from any other source stays in that source\'s count', () => {
      const meter = createMeter();
      meter.record(line({ source: 'rule', latencyMs: 0 }));
      meter.record(line({ source: 'on_device' }));

      const snap = meter.snapshot();
      expect(snap.voice).toBe(0);
      expect(snap.cloud).toBe(0);
      expect(snap.rule).toBe(1);
      expect(snap.onDevice).toBe(1);
      expect(snap.avgVoiceMs).toBeNull();
    });

    it('notifies subscribers and hands out a new snapshot', () => {
      const meter = createMeter();
      const before = meter.snapshot();
      const cb = vi.fn();
      meter.subscribe(cb);
      meter.record(line());
      expect(cb).toHaveBeenCalledTimes(1);
      expect(meter.snapshot()).not.toBe(before);
    });

    it('is cleared by reset, also when voice lines are all that was recorded', () => {
      const meter = createMeter();
      meter.record(line());
      const cb = vi.fn();
      meter.subscribe(cb);

      meter.reset();

      expect(meter.snapshot()).toEqual(EMPTY_METER);
      expect(cb).toHaveBeenCalledTimes(1);
      meter.record(line({ latencyMs: 300 }));
      expect(meter.snapshot().voice).toBe(1);
      expect(meter.snapshot().avgVoiceMs).toBe(300);
    });
  });

  it('adds up to the number of answered calls: every record lands in exactly one total', () => {
    const meter = createMeter();
    const records: CallRecord[] = [
      call(), call({ source: 'rule' }), call({ source: 'cloud' }), call({ task: 'speak', source: 'cloud' }),
      call({ task: 'speak', source: 'cloud', ok: false }), call({ task: 'finalReport', source: 'cloud', ok: false }),
    ];
    for (const record of records) meter.record(record);

    const snap = meter.snapshot();
    expect(snap.onDevice + snap.cloud + snap.voice + snap.rule).toBe(records.filter((r) => r.ok).length);
    const listed = Object.values(snap.byTask).reduce((n, c) => n + (c ? c.onDevice + c.cloud + c.rule : 0), 0);
    expect(listed).toBe(records.filter((r) => r.ok).length);
  });

  it('rounds the average to whole milliseconds', () => {
    const meter = createMeter();
    meter.record(call({ latencyMs: 100 }));
    meter.record(call({ latencyMs: 101 }));
    meter.record(call({ latencyMs: 101 }));
    expect(meter.snapshot().avgOnDeviceMs).toBe(101);
  });

  it('counts a call with an unusable latency but keeps it out of the average', () => {
    const meter = createMeter();
    meter.record(call({ latencyMs: 600 }));
    meter.record(call({ latencyMs: Number.NaN }));
    meter.record(call({ latencyMs: -5 }));
    meter.record(call({ latencyMs: Number.POSITIVE_INFINITY }));

    expect(meter.snapshot().onDevice).toBe(4);
    expect(meter.snapshot().avgOnDeviceMs).toBe(600);
  });

  it('ignores a record with an unknown source', () => {
    const meter = createMeter();
    meter.record(call({ source: 'in_cloud' as unknown as CallRecord['source'] }));
    expect(meter.snapshot()).toEqual(EMPTY_METER);
  });

  it('returns the same snapshot object until something changes', () => {
    const meter = createMeter();
    const first = meter.snapshot();
    expect(meter.snapshot()).toBe(first);

    meter.record(call());
    const second = meter.snapshot();
    expect(second).not.toBe(first);
    expect(meter.snapshot()).toBe(second);

    // A privacy entry changes the log, not the counts.
    meter.privacy(VOICE);
    expect(meter.snapshot()).toBe(second);
  });

  it('never mutates a snapshot it already handed out', () => {
    const meter = createMeter();
    meter.record(call());
    const first = meter.snapshot();
    meter.record(call());
    meter.record(call({ source: 'cloud' }));

    expect(first.onDevice).toBe(1);
    expect(first.byTask).toEqual({ classifyUtterance: { onDevice: 1, cloud: 0, rule: 0 } });
  });

  it('does not share state with EMPTY_METER or other meters', () => {
    const a = createMeter();
    const b = createMeter();
    a.record(call());
    expect(b.snapshot()).toEqual(EMPTY_METER);
    expect(EMPTY_METER.byTask).toEqual({});
    expect(EMPTY_METER.onDevice).toBe(0);
  });

  it('keeps the privacy log in order and stable between changes', () => {
    const meter = createMeter();
    const empty = meter.privacyLog();
    expect(meter.privacyLog()).toBe(empty);

    const tests: PrivacyEntry = { t: 9, where: 'device', what: 'Hidden tests', data: 'your code' };
    const review: PrivacyEntry = { t: 12, where: 'cloud', what: 'Complexity check', data: 'your code + the problem' };
    meter.privacy(VOICE);
    const one = meter.privacyLog();
    meter.privacy(tests);
    meter.privacy(review);

    expect(meter.privacyLog()).toEqual([VOICE, tests, review]);
    expect(meter.privacyLog()).toBe(meter.privacyLog());
    expect(one).toEqual([VOICE]);
    expect(empty).toEqual([]);
  });

  it('copies privacy entries, so later changes by the caller do not rewrite the log', () => {
    const meter = createMeter();
    const entry = { ...VOICE };
    meter.privacy(entry);
    entry.where = 'cloud';
    expect(meter.privacyLog()[0]?.where).toBe('device');
  });

  it('notifies subscribers on records and privacy entries, and stops after unsubscribe', () => {
    const meter = createMeter();
    const cb = vi.fn();
    const off = meter.subscribe(cb);

    meter.record(call());
    expect(cb).toHaveBeenCalledTimes(1);
    meter.privacy(VOICE);
    expect(cb).toHaveBeenCalledTimes(2);

    off();
    off();
    meter.record(call());
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it('shows the new snapshot to a subscriber while it is being notified', () => {
    const meter = createMeter();
    const seen: number[] = [];
    meter.subscribe(() => { seen.push(meter.snapshot().onDevice); });
    meter.record(call());
    meter.record(call());
    expect(seen).toEqual([1, 2]);
  });

  it('treats the same function subscribed twice as two subscriptions', () => {
    const meter = createMeter();
    const cb = vi.fn();
    const offA = meter.subscribe(cb);
    meter.subscribe(cb);

    meter.record(call());
    expect(cb).toHaveBeenCalledTimes(2);
    offA();
    meter.record(call());
    expect(cb).toHaveBeenCalledTimes(3);
  });

  it('keeps notifying the others when one subscriber throws', () => {
    const meter = createMeter();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const good = vi.fn();
    meter.subscribe(() => { throw new Error('boom'); });
    meter.subscribe(good);

    expect(() => meter.record(call())).not.toThrow();
    expect(good).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('lets a subscriber unsubscribe during a notification', () => {
    const meter = createMeter();
    const second = vi.fn();
    const offFirst = meter.subscribe(() => { offFirst(); });
    meter.subscribe(second);

    meter.record(call());
    meter.record(call());
    expect(second).toHaveBeenCalledTimes(2);
  });

  it('reset clears counts, averages and the privacy log, and notifies once', () => {
    const meter = createMeter();
    meter.record(call());
    meter.record(call({ source: 'cloud' }));
    meter.privacy(VOICE);
    const cb = vi.fn();
    meter.subscribe(cb);

    meter.reset();

    expect(meter.snapshot()).toEqual(EMPTY_METER);
    expect(meter.privacyLog()).toEqual([]);
    expect(cb).toHaveBeenCalledTimes(1);

    meter.record(call({ latencyMs: 500 }));
    expect(meter.snapshot().onDevice).toBe(1);
    expect(meter.snapshot().avgOnDeviceMs).toBe(500);
  });

  it('reset on an empty meter changes nothing and stays quiet', () => {
    const meter = createMeter();
    const snap = meter.snapshot();
    const log = meter.privacyLog();
    const cb = vi.fn();
    meter.subscribe(cb);

    meter.reset();

    expect(meter.snapshot()).toBe(snap);
    expect(meter.privacyLog()).toBe(log);
    expect(cb).not.toHaveBeenCalled();
  });

  it('works when its methods are passed around detached', () => {
    const { record, snapshot, subscribe, privacy, privacyLog, reset } = createMeter();
    const cb = vi.fn();
    subscribe(cb);
    record(call());
    privacy(VOICE);
    expect(snapshot().onDevice).toBe(1);
    expect(privacyLog()).toHaveLength(1);
    reset();
    expect(snapshot()).toEqual(EMPTY_METER);
    expect(cb).toHaveBeenCalledTimes(3);
  });
});
