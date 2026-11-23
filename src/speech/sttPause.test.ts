import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FinalUtterance, MicState, SpeechInput } from '@/contracts';
import { createSpeechInputWith } from './stt';
import { FakeClock, flushMicrotasks } from './testing/fakeClock';
import { FakeRecognition } from './testing/fakeRecognition';

let clock: FakeClock;
let speech: SpeechInput;
let interims: string[];
let finals: FinalUtterance[];
let starts: number;
let states: MicState[];

async function startListening(): Promise<FakeRecognition> {
  const started = speech.start();
  await flushMicrotasks();
  const rec = FakeRecognition.last;
  rec.fireStart();
  await started;
  return rec;
}

beforeEach(() => {
  clock = new FakeClock();
  FakeRecognition.reset();
  vi.stubGlobal('SpeechRecognition', FakeRecognition);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  speech = createSpeechInputWith(clock);
  interims = [];
  finals = [];
  starts = 0;
  states = [];
  speech.on('interim', (t) => { interims.push(t); });
  speech.on('final', (u) => { finals.push(u); });
  speech.on('speechStart', () => { starts += 1; });
  speech.on('state', (s) => { states.push(s); });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('speech input: pause and resume', () => {
  it('stops the recogniser fully while paused and listens again after the resume', async () => {
    const first = await startListening();
    speech.pause('zh');
    expect(speech.state).toBe('paused');
    expect(first.abortCalls).toBe(1);

    first.fireEnd();
    clock.advance(10_000);
    // No English recogniser may run during Chinese help: Chrome runs one at a time.
    expect(FakeRecognition.live).toEqual([]);
    expect(FakeRecognition.instances).toHaveLength(1);

    speech.resume('zh');
    expect(speech.state).toBe('listening');
    const second = FakeRecognition.last;
    expect(second).not.toBe(first);
    expect(second.startCalls).toBe(1);
    expect(states).toEqual(['starting', 'listening', 'paused', 'listening']);
  });

  it('is reference-counted by reason', async () => {
    await startListening();
    speech.pause('tts');
    speech.pause('tts');
    speech.pause('user');
    FakeRecognition.last.fireEnd();

    speech.resume('tts');
    expect(speech.state).toBe('paused');
    speech.resume('user');
    expect(speech.state).toBe('paused');
    // Unbalanced or unknown resumes change nothing.
    speech.resume('user');
    speech.resume('zh');
    expect(speech.state).toBe('paused');
    expect(FakeRecognition.instances).toHaveLength(1);

    speech.resume('tts');
    expect(speech.state).toBe('listening');
    expect(FakeRecognition.instances).toHaveLength(2);
  });

  it('emits the words heard before the pause, and nothing heard during it', async () => {
    const first = await startListening();
    first.fireResult({ text: 'Before the pause.', final: true, confidence: 0.9 });
    first.fireResult({ text: 'and a bit' });

    speech.pause('tts');
    expect(finals.map((f) => f.text)).toEqual(['Before the pause. and a bit']);
    expect(interims.at(-1)).toBe('');
    const interimCount = interims.length;
    const startCount = starts;

    // The recogniser keeps reporting what it hears while paused (the interviewer's own voice).
    first.fireResult({ text: 'can you walk me through' });
    first.fireResult({ text: 'Can you walk me through it?', final: true, confidence: 0.95 });
    clock.advance(5000);

    expect(finals).toHaveLength(1);
    expect(interims).toHaveLength(interimCount);
    expect(starts).toBe(startCount);
  });

  it('never emits text the recogniser finalises after the resume for audio heard during the pause', async () => {
    const first = await startListening();
    speech.pause('tts');
    first.fireResult({ text: 'what is the time' });
    speech.resume('tts');

    // The aborted session is still closing and delivers its last results late.
    first.fireResult({ text: 'What is the time complexity?', final: true, confidence: 0.99 });
    first.fireEnd();
    const second = FakeRecognition.last;
    expect(second).not.toBe(first);
    second.fireStart();
    // Even a recogniser that ignores abort() and keeps talking is ignored.
    first.fireResult({ text: 'Leaked words.', final: true, confidence: 0.99 });
    clock.advance(5000);

    expect(finals).toHaveLength(0);
    expect(interims).toHaveLength(0);
    expect(starts).toBe(0);

    second.fireResult({ text: 'It is linear.', final: true, confidence: 0.9 });
    clock.advance(1000);
    expect(finals.map((f) => f.text)).toEqual(['It is linear.']);
  });

  it('waits for the old session to end before starting the next, so two never overlap', async () => {
    const first = await startListening();
    speech.pause('tts');
    speech.resume('tts');
    expect(FakeRecognition.instances).toHaveLength(1);
    first.fireEnd();
    expect(FakeRecognition.instances).toHaveLength(2);
    expect(FakeRecognition.live).toEqual([FakeRecognition.last]);
  });

  it('recovers within half a second of the last resume even when Chrome never fires end', async () => {
    const first = await startListening();
    speech.pause('tts');
    clock.advance(100);
    speech.resume('tts');
    clock.advance(299);
    expect(FakeRecognition.instances).toHaveLength(1);
    clock.advance(1);
    expect(FakeRecognition.instances).toHaveLength(2);
    expect(FakeRecognition.last.startCalls).toBe(1);

    // The lost `end` of the old session turns up later: it must not disturb the new one.
    first.fireEnd();
    expect(FakeRecognition.instances).toHaveLength(2);
    expect(speech.state).toBe('listening');
  });

  it('recovers at once when the pause outlasted the old session', async () => {
    const first = await startListening();
    speech.pause('tts');
    first.fireEnd();
    clock.advance(3000);
    speech.resume('tts');
    expect(FakeRecognition.instances).toHaveLength(2);
    expect(FakeRecognition.last.startCalls).toBe(1);
  });

  it('pausing before start() keeps the recogniser off until the resume', async () => {
    speech.pause('user');
    await speech.start();
    expect(speech.state).toBe('paused');
    expect(FakeRecognition.instances).toHaveLength(0);
    speech.resume('user');
    expect(FakeRecognition.instances).toHaveLength(1);
    FakeRecognition.last.fireStart();
    expect(speech.state).toBe('listening');
  });

  it('a resume while start() is still probing does not open a session with the wrong privacy setting', async () => {
    speech.pause('zh');
    const started = speech.start();
    speech.resume('zh');
    // The probe has not answered yet: opening now would skip processLocally.
    expect(FakeRecognition.instances).toHaveLength(0);
    await flushMicrotasks();
    const rec = FakeRecognition.last;
    expect(rec.processLocally).toBe(true);
    rec.fireStart();
    await started;
    expect(speech.state).toBe('listening');
  });

  it('a listener that pauses from inside an event stops the rest of that event', async () => {
    const rec = await startListening();
    speech.on('speechStart', () => { speech.pause('user'); });
    rec.fireResult(
      { text: 'First.', final: true, confidence: 0.9 },
      { text: 'Second.', final: true, confidence: 0.9 },
      { text: 'third' },
    );
    clock.advance(5000);
    // The first words opened the utterance and were flushed by the pause; the rest never got in.
    expect(finals.map((f) => f.text)).toEqual(['First.']);
    // No caption was ever shown, so there is none to clear.
    expect(interims).toEqual([]);
  });

  it('cancels a pending backoff restart when paused and restarts after the resume', async () => {
    const first = await startListening();
    first.fireError('network');
    first.fireEnd();
    speech.pause('tts');
    clock.advance(10_000);
    expect(FakeRecognition.instances).toHaveLength(1);
    speech.resume('tts');
    clock.advance(300);
    expect(FakeRecognition.instances).toHaveLength(2);
  });
});
