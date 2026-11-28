// A stand-in for window.speechSynthesis: it queues utterances like the browser does, and the test
// says when the one at the front starts, ends or fails.

import type { SynthLike, UtteranceLike, VoiceLike } from '../browserVoice';

export interface FakeUtterance extends UtteranceLike {
  text: string;
}

export class FakeSynth implements SynthLike {
  voices: VoiceLike[] = [{ name: 'Google US English', lang: 'en-US' }, { name: 'Albert', lang: 'en-US' }];
  /** Every utterance handed to speak(), in order. */
  readonly spoken: FakeUtterance[] = [];
  /** What is still queued; the first one is speaking once started. */
  queue: FakeUtterance[] = [];
  cancels = 0;
  voiceLookups = 0;

  speak(utterance: UtteranceLike): void {
    const u = utterance as FakeUtterance;
    this.spoken.push(u);
    this.queue.push(u);
  }

  cancel(): void {
    this.cancels += 1;
    const dropped = this.queue;
    this.queue = [];
    // Like Chrome: every utterance still queued (the speaking one too) reports 'interrupted'.
    for (const u of dropped) u.onerror?.({ error: 'interrupted' });
  }

  getVoices(): VoiceLike[] {
    this.voiceLookups += 1;
    return this.voices;
  }

  /** The front utterance starts. */
  start(): void {
    this.queue[0]?.onstart?.();
  }

  /** The front utterance ends; the next one starts on its own, as in the browser, unless `hold`. */
  end(hold = false): void {
    const u = this.queue.shift();
    u?.onend?.();
    if (!hold) this.start();
  }

  /** The front utterance fails. */
  error(error: string): void {
    const u = this.queue.shift();
    u?.onerror?.({ error });
  }

  /** Starts and ends everything queued. */
  speakAll(): void {
    this.start();
    while (this.queue.length > 0) this.end();
  }
}

export function fakeUtterance(text: string): FakeUtterance {
  return { text, lang: '', rate: 1, voice: null, onstart: null, onend: null, onerror: null };
}
