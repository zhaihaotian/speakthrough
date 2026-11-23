import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSpeechInputWith } from './stt';
import { FakeClock, flushMicrotasks } from './testing/fakeClock';
import { FakeRecognition } from './testing/fakeRecognition';
import { listen, startListening } from './testing/sttHarness';

let clock: FakeClock;

beforeEach(() => {
  clock = new FakeClock();
  FakeRecognition.reset();
  vi.stubGlobal('SpeechRecognition', FakeRecognition);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('speech input: restart and errors', () => {
  it('maps not-allowed to denied and stops restarting', async () => {
    const speech = createSpeechInputWith(clock);
    const heard = listen(speech);
    const started = speech.start();
    await flushMicrotasks();
    const rec = FakeRecognition.last;
    rec.fireError('not-allowed');
    await started;
    expect(speech.state).toBe('denied');
    rec.fireEnd();
    clock.advance(60_000);
    expect(FakeRecognition.instances).toHaveLength(1);
    expect(heard.states).toEqual(['starting', 'denied']);
  });

  it('maps service-not-allowed to denied', async () => {
    const speech = createSpeechInputWith(clock);
    const started = speech.start();
    await flushMicrotasks();
    FakeRecognition.last.fireError('service-not-allowed');
    await started;
    expect(speech.state).toBe('denied');
  });

  it('tries again when start() is called after a denial', async () => {
    const speech = createSpeechInputWith(clock);
    const started = speech.start();
    await flushMicrotasks();
    const refused = FakeRecognition.last;
    refused.fireError('not-allowed');
    refused.fireEnd();
    await started;

    const rec = await startListening(speech);
    expect(rec).not.toBe(refused);
    expect(speech.state).toBe('listening');
  });

  it.each(['no-speech', 'aborted'] as const)('does not treat %s as an error', async (code) => {
    const speech = createSpeechInputWith(clock);
    const heard = listen(speech);
    const first = await startListening(speech);
    clock.advance(8000);
    first.fireError(code);
    first.fireEnd();
    expect(FakeRecognition.last).not.toBe(first);
    expect(FakeRecognition.last.startCalls).toBe(1);
    expect(speech.state).toBe('listening');
    expect(heard.states).toEqual(['starting', 'listening']);
  });

  it('does not hold an early no-speech against the recogniser, but never restarts in a tight loop', async () => {
    const speech = createSpeechInputWith(clock);
    const heard = listen(speech);
    let rec = await startListening(speech);
    for (let i = 0; i < 10; i++) {
      // Chrome gives up on silence almost at once, over and over.
      clock.advance(100);
      rec.fireError('no-speech');
      rec.fireEnd();
      expect(FakeRecognition.last).toBe(rec);
      clock.advance(250);
      expect(FakeRecognition.last).not.toBe(rec);
      rec = FakeRecognition.last;
      rec.fireStart();
    }
    expect(speech.state).toBe('listening');
    expect(heard.states).toEqual(['starting', 'listening']);
  });

  it('backs off when restarts keep failing, reports error, keeps trying and recovers', async () => {
    const speech = createSpeechInputWith(clock);
    const heard = listen(speech);
    let rec = await startListening(speech);
    clock.advance(10_000);

    const waits: number[] = [];
    for (let i = 0; i < 6; i++) {
      const before = FakeRecognition.instances.length;
      rec.fireError('network');
      rec.fireEnd();
      expect(FakeRecognition.instances).toHaveLength(before);
      let waited = 0;
      while (FakeRecognition.instances.length === before) {
        clock.advance(100);
        waited += 100;
        if (waited > 20_000) throw new Error('never restarted');
      }
      waits.push(waited);
      rec = FakeRecognition.last;
      rec.fireStart();
    }
    expect(waits).toEqual([300, 600, 1200, 2400, 5000, 5000]);
    expect(speech.state).toBe('error');
    expect(heard.states).toEqual(['starting', 'listening', 'error']);

    // A session that stays up proves the recogniser works again.
    clock.advance(1500);
    expect(speech.state).toBe('listening');
  });

  it('start() while it is failing retries at once instead of sitting out the backoff', async () => {
    const speech = createSpeechInputWith(clock);
    let rec = await startListening(speech);
    for (let i = 0; i < 5; i++) {
      rec.fireError('network');
      rec.fireEnd();
      clock.advance(5000);
      rec = FakeRecognition.last;
    }
    rec.fireError('network');
    rec.fireEnd();
    expect(speech.state).toBe('error');
    const before = FakeRecognition.instances.length;

    await speech.start();
    expect(FakeRecognition.instances).toHaveLength(before + 1);
    expect(FakeRecognition.last.startCalls).toBe(1);
    // Only one recogniser: the cancelled backoff timer does not open a second one.
    clock.advance(10_000);
    expect(FakeRecognition.instances).toHaveLength(before + 1);
  });

  it('recovers from the error state as soon as words arrive', async () => {
    const speech = createSpeechInputWith(clock);
    let rec = await startListening(speech);
    for (let i = 0; i < 3; i++) {
      rec.fireError('audio-capture');
      rec.fireEnd();
      clock.advance(5000);
      rec = FakeRecognition.last;
    }
    expect(speech.state).toBe('error');
    rec.fireStart();
    rec.fireResult({ text: 'hello' });
    expect(speech.state).toBe('listening');
  });

  it('counts a session that dies at once as a failure, without an error event', async () => {
    const speech = createSpeechInputWith(clock);
    const first = await startListening(speech);
    first.fireEnd();
    expect(FakeRecognition.instances).toHaveLength(1);
    clock.advance(299);
    expect(FakeRecognition.instances).toHaveLength(1);
    clock.advance(1);
    expect(FakeRecognition.instances).toHaveLength(2);
  });

  it('backs off when start() throws', async () => {
    const speech = createSpeechInputWith(clock);
    FakeRecognition.startThrows = new Error('InvalidStateError');
    const started = speech.start();
    await flushMicrotasks();
    expect(FakeRecognition.instances).toHaveLength(1);
    clock.advance(300);
    expect(FakeRecognition.instances).toHaveLength(2);

    FakeRecognition.startThrows = null;
    clock.advance(600);
    const rec = FakeRecognition.last;
    expect(rec.startCalls).toBe(1);
    rec.fireStart();
    await started;
    clock.advance(1500);
    expect(speech.state).toBe('listening');
  });
});

describe('speech input: stop', () => {
  it('stops for good: no restart, state off, pending words emitted once', async () => {
    const speech = createSpeechInputWith(clock);
    const heard = listen(speech);
    const rec = await startListening(speech);
    rec.fireResult({ text: 'My last', final: true, confidence: 0.9 });
    rec.fireResult({ text: 'words' });

    speech.stop();
    expect(heard.finals.map((f) => f.text)).toEqual(['My last words']);
    expect(heard.interims.at(-1)).toBe('');
    expect(speech.state).toBe('off');
    expect(rec.abortCalls).toBe(1);

    rec.fireResult({ text: 'Words.', final: true, confidence: 0.9 });
    rec.fireEnd();
    clock.advance(60_000);
    expect(FakeRecognition.instances).toHaveLength(1);
    expect(heard.finals).toHaveLength(1);
    expect(clock.timerCount).toBe(0);
  });

  it('can start again after a stop, once the old session has ended', async () => {
    const speech = createSpeechInputWith(clock);
    const first = await startListening(speech);
    speech.stop();
    const started = speech.start();
    await flushMicrotasks();
    // Chrome runs one recogniser at a time: the new one waits for the old one to end.
    expect(FakeRecognition.live).toEqual([first]);
    first.fireEnd();
    const second = FakeRecognition.last;
    expect(second).not.toBe(first);
    second.fireStart();
    await started;
    expect(speech.state).toBe('listening');
  });

  it('a stop during start() cancels the start', async () => {
    const speech = createSpeechInputWith(clock);
    const started = speech.start();
    speech.stop();
    await started;
    await flushMicrotasks();
    expect(FakeRecognition.instances).toHaveLength(0);
    expect(speech.state).toBe('off');
  });

  it('forgets pauses, so an interrupted caller cannot leave the next session muted', async () => {
    const speech = createSpeechInputWith(clock);
    const first = await startListening(speech);
    speech.pause('tts');
    speech.stop();
    first.fireEnd();
    await startListening(speech);
    expect(speech.state).toBe('listening');
    // The late resume of the interrupted caller is harmless.
    speech.resume('tts');
    expect(speech.state).toBe('listening');
  });
});
