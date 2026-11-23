import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpeechInput } from '@/contracts';
import { createSpeechInputWith } from './stt';
import { FakeClock, flushMicrotasks } from './testing/fakeClock';
import { FakePermission } from './testing/fakePermission';
import { FakeRecognition } from './testing/fakeRecognition';
import { listen } from './testing/sttHarness';
import type { Heard } from './testing/sttHarness';

let clock: FakeClock;
let permission: FakePermission;
let speech: SpeechInput;
let heard: Heard;

/** start() up to the point where Chrome shows the permission prompt: a recogniser that has not started. */
async function startAndWaitForPrompt(): Promise<FakeRecognition> {
  void speech.start();
  await flushMicrotasks();
  return FakeRecognition.last;
}

beforeEach(() => {
  clock = new FakeClock();
  permission = new FakePermission('prompt');
  FakeRecognition.reset();
  vi.stubGlobal('SpeechRecognition', FakeRecognition);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  speech = createSpeechInputWith({
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    micPermission: () => Promise.resolve(permission),
  });
  heard = listen(speech);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('speech input: the permission prompt', () => {
  it('says starting for as long as the prompt is open, and listens the moment it is allowed', async () => {
    const rec = await startAndWaitForPrompt();
    await clock.advanceAsync(120_000);
    expect(speech.state).toBe('starting');
    expect(FakeRecognition.instances).toHaveLength(1);
    expect(rec.abortCalls).toBe(0);

    permission.set('granted');
    rec.fireStart();
    expect(speech.state).toBe('listening');
    expect(heard.states).toEqual(['starting', 'listening']);

    rec.fireResult({ text: 'Can you hear me?', final: true, confidence: 0.9 });
    clock.advance(1000);
    expect(heard.finals.map((f) => f.text)).toEqual(['Can you hear me?']);
  });

  it('asks only once while the interviewer speaks line after line over an open prompt', async () => {
    const rec = await startAndWaitForPrompt();
    for (let i = 0; i < 6; i++) {
      speech.pause('tts');
      expect(speech.state).toBe('paused');
      clock.advance(4000);
      speech.resume('tts');
      expect(speech.state).toBe('starting');
      clock.advance(2000);
    }
    // Aborting and asking again would stack up permission requests (and prompts) in Chrome.
    expect(rec.abortCalls).toBe(0);
    expect(FakeRecognition.instances).toHaveLength(1);
    expect(heard.states).not.toContain('denied');
    expect(heard.states).not.toContain('error');

    permission.set('granted');
    rec.fireStart();
    expect(speech.state).toBe('listening');
  });

  it('a prompt that is allowed in the middle of a pause never lets that recogniser listen', async () => {
    const first = await startAndWaitForPrompt();
    speech.pause('tts');
    permission.set('granted');
    expect(first.abortCalls).toBe(1);
    expect(speech.state).toBe('paused');

    // Chrome starts the recogniser anyway and it hears the interviewer.
    first.fireStart();
    first.fireResult({ text: 'what is the time complexity', final: true, confidence: 0.9 });
    expect(FakeRecognition.instances).toHaveLength(1);

    speech.resume('tts');
    first.fireResult({ text: 'of your solution', final: true, confidence: 0.9 });
    first.fireEnd();
    const second = FakeRecognition.last;
    expect(second).not.toBe(first);
    second.fireStart();
    clock.advance(5000);
    expect(speech.state).toBe('listening');
    expect(heard.finals).toHaveLength(0);
    expect(heard.interims).toHaveLength(0);
    expect(heard.starts).toBe(0);
  });

  it('a waiting recogniser that starts in the middle of a pause without a permission event is dropped too', async () => {
    const first = await startAndWaitForPrompt();
    speech.pause('tts');
    first.fireStart();
    expect(first.abortCalls).toBe(1);
    first.fireResult({ text: 'leaked', final: true, confidence: 0.9 });
    first.fireEnd();
    speech.resume('tts');
    clock.advance(5000);
    expect(heard.finals).toHaveLength(0);
    expect(FakeRecognition.last).not.toBe(first);
    expect(FakeRecognition.last.startCalls).toBe(1);
  });

  it('does not keep a recogniser that was allowed during the pause, even when no event said so', async () => {
    const first = await startAndWaitForPrompt();
    speech.pause('tts');
    // The state is already 'granted' but the change event has not been delivered yet.
    permission.state = 'granted';
    speech.resume('tts');
    expect(first.abortCalls).toBe(1);
    first.fireEnd();
    expect(FakeRecognition.last).not.toBe(first);
  });

  it('stops the waiting recogniser fully for Chinese help: Chrome runs one at a time', async () => {
    const first = await startAndWaitForPrompt();
    speech.pause('tts');
    expect(first.abortCalls).toBe(0);
    speech.pause('zh');
    expect(first.abortCalls).toBe(1);
    first.fireEnd();
    speech.resume('zh');
    speech.resume('tts');
    expect(FakeRecognition.instances).toHaveLength(2);

    const second = FakeRecognition.last;
    speech.pause('zh');
    expect(second.abortCalls).toBe(1);
  });

  it('still emits the words heard before a pause when the recogniser is listening', async () => {
    permission.state = 'granted';
    const rec = await startAndWaitForPrompt();
    rec.fireStart();
    rec.fireResult({ text: 'before the pause' });
    speech.pause('tts');
    expect(rec.abortCalls).toBe(1);
    expect(heard.finals.map((f) => f.text)).toEqual(['before the pause']);
  });

  it('reports denied when the prompt is dismissed, and listens by itself when the microphone is allowed later', async () => {
    const refused = await startAndWaitForPrompt();
    refused.fireError('not-allowed');
    refused.fireEnd();
    expect(speech.state).toBe('denied');
    clock.advance(60_000);
    expect(FakeRecognition.instances).toHaveLength(1);

    // Allowed from the address bar: no second click on the microphone button is needed.
    permission.set('granted');
    expect(speech.state).toBe('starting');
    const rec = FakeRecognition.last;
    expect(rec).not.toBe(refused);
    expect(rec.startCalls).toBe(1);
    expect(rec.processLocally).toBe(true);
    rec.fireStart();
    expect(speech.state).toBe('listening');
    expect(heard.states).toEqual(['starting', 'denied', 'starting', 'listening']);
  });

  it('after a refusal, waits for the refused recogniser to end before it starts the next one', async () => {
    const refused = await startAndWaitForPrompt();
    refused.fireError('not-allowed');
    permission.set('granted');
    expect(FakeRecognition.instances).toHaveLength(1);
    refused.fireEnd();
    expect(FakeRecognition.instances).toHaveLength(2);
    expect(FakeRecognition.live).toEqual([FakeRecognition.last]);
  });

  it('allowed later while the interviewer is speaking: listens after the line, not during it', async () => {
    const refused = await startAndWaitForPrompt();
    refused.fireError('not-allowed');
    refused.fireEnd();
    speech.pause('tts');
    permission.set('granted');
    expect(FakeRecognition.instances).toHaveLength(1);
    expect(speech.state).toBe('paused');
    speech.resume('tts');
    expect(FakeRecognition.instances).toHaveLength(2);
    FakeRecognition.last.fireStart();
    expect(speech.state).toBe('listening');
  });

  it('reports denied as soon as the microphone is blocked, also in the middle of listening', async () => {
    permission.state = 'granted';
    const rec = await startAndWaitForPrompt();
    rec.fireStart();
    rec.fireResult({ text: 'half a thought' });

    permission.set('denied');
    expect(speech.state).toBe('denied');
    expect(rec.abortCalls).toBe(1);
    expect(heard.finals.map((f) => f.text)).toEqual(['half a thought']);
    rec.fireEnd();
    clock.advance(60_000);
    expect(FakeRecognition.instances).toHaveLength(1);

    permission.set('granted');
    FakeRecognition.last.fireStart();
    expect(speech.state).toBe('listening');
  });

  it('replaces a recogniser that does not start after the microphone was allowed', async () => {
    const first = await startAndWaitForPrompt();
    permission.set('granted');
    clock.advance(2499);
    expect(first.abortCalls).toBe(0);
    clock.advance(1);
    expect(first.abortCalls).toBe(1);
    first.fireEnd();
    const second = FakeRecognition.last;
    expect(second).not.toBe(first);
    second.fireStart();
    expect(speech.state).toBe('listening');
    // Only once: the new recogniser is given all the time it needs.
    clock.advance(60_000);
    expect(second.abortCalls).toBe(0);
  });

  it('leaves a recogniser alone that starts in time after the microphone was allowed', async () => {
    const rec = await startAndWaitForPrompt();
    permission.set('granted');
    clock.advance(800);
    rec.fireStart();
    clock.advance(60_000);
    expect(rec.abortCalls).toBe(0);
    expect(FakeRecognition.instances).toHaveLength(1);
  });

  it('a listener that stops the input from inside the last final keeps it off when the microphone is refused', async () => {
    permission.state = 'granted';
    const rec = await startAndWaitForPrompt();
    rec.fireStart();
    speech.on('final', () => { speech.stop(); });
    rec.fireResult({ text: 'last words' });
    rec.fireError('not-allowed');
    expect(heard.finals.map((f) => f.text)).toEqual(['last words']);
    expect(speech.state).toBe('off');
    permission.set('granted');
    clock.advance(60_000);
    expect(speech.state).toBe('off');
    expect(FakeRecognition.instances).toHaveLength(1);
  });

  it('two permission events in a row arm one wait, not two', async () => {
    const first = await startAndWaitForPrompt();
    permission.set('granted');
    clock.advance(2000);
    permission.set('granted');
    clock.advance(500);
    expect(first.abortCalls).toBe(1);
    first.fireEnd();
    FakeRecognition.last.fireStart();
    expect(clock.timerCount).toBe(1); // only the health check of the new session
    clock.advance(60_000);
    expect(FakeRecognition.last.abortCalls).toBe(0);
  });

  it('a permission change means nothing once listening was stopped', async () => {
    const rec = await startAndWaitForPrompt();
    rec.fireError('not-allowed');
    rec.fireEnd();
    speech.stop();
    expect(speech.state).toBe('off');
    expect(permission.listenerCount).toBe(0);
    permission.set('granted');
    permission.set('denied');
    clock.advance(60_000);
    expect(speech.state).toBe('off');
    expect(FakeRecognition.instances).toHaveLength(1);
    expect(clock.timerCount).toBe(0);
  });

  it('watches the permission again after a stop and a new start, with one listener', async () => {
    await startAndWaitForPrompt();
    speech.stop();
    FakeRecognition.last.fireEnd();
    const rec = await startAndWaitForPrompt();
    expect(permission.listenerCount).toBe(1);
    rec.fireError('not-allowed');
    rec.fireEnd();
    permission.set('granted');
    expect(speech.state).toBe('starting');
  });

  it('allowed while start() is still asking about the speech pack: one recogniser, and it is not replaced', async () => {
    let answer: (status: AvailabilityStatus) => void = () => {};
    vi.spyOn(FakeRecognition, 'available').mockImplementation(() => new Promise<AvailabilityStatus>((resolve) => { answer = resolve; }));
    void speech.start();
    await flushMicrotasks();
    permission.set('granted');
    answer('available');
    await flushMicrotasks();
    const rec = FakeRecognition.last;
    expect(FakeRecognition.instances).toHaveLength(1);
    clock.advance(1000);
    rec.fireStart();
    clock.advance(60_000);
    expect(rec.abortCalls).toBe(0);
    expect(speech.state).toBe('listening');
  });

  it('blocked from the address bar while the interviewer speaks: denied at once, and listening comes back after the line once allowed', async () => {
    permission.state = 'granted';
    const rec = await startAndWaitForPrompt();
    rec.fireStart();
    speech.pause('tts');
    rec.fireEnd();
    permission.set('denied');
    expect(speech.state).toBe('denied');
    permission.set('granted');
    expect(speech.state).toBe('paused');
    expect(FakeRecognition.instances).toHaveLength(1);
    speech.resume('tts');
    FakeRecognition.last.fireStart();
    expect(FakeRecognition.instances).toHaveLength(2);
    expect(speech.state).toBe('listening');
  });

  it('an answer that flips back and forth in one go ends in the last state, with one recogniser alive', async () => {
    const first = await startAndWaitForPrompt();
    permission.set('granted');
    permission.set('denied');
    permission.set('granted');
    first.fireEnd();
    clock.advance(5000);
    expect(FakeRecognition.live).toHaveLength(1);
    FakeRecognition.last.fireStart();
    expect(speech.state).toBe('listening');
    expect(heard.states.at(-1)).toBe('listening');
  });

  it('a stop while the browser is still answering the permission query leaves no listener behind', async () => {
    void speech.start();
    speech.stop();
    await flushMicrotasks();
    expect(permission.listenerCount).toBe(0);
  });
});

describe('speech input: without the Permissions API', () => {
  it.each([
    ['is missing', () => Promise.resolve(null)],
    ['rejects', () => Promise.reject(new TypeError('microphone is not a valid permission name'))],
    ['throws', () => { throw new Error('no permissions here'); }],
    ['never answers', () => new Promise<null>(() => {})],
  ])('works from the recogniser events alone when the query %s', async (_name, query) => {
    speech = createSpeechInputWith({ now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, micPermission: query });
    const started = speech.start();
    await flushMicrotasks();
    const first = FakeRecognition.last;

    // Nothing says the prompt is open, so a pause stops the recogniser as it always did.
    speech.pause('tts');
    expect(first.abortCalls).toBe(1);
    first.fireEnd();
    speech.resume('tts');
    const second = FakeRecognition.last;
    expect(second).not.toBe(first);
    second.fireStart();
    await started;
    expect(speech.state).toBe('listening');

    second.fireError('not-allowed');
    expect(speech.state).toBe('denied');
  });
});
