// Test support: a fake of Chrome's LanguageModel (the direct Prompt API sessions of the v0.3 tasks).
// Imported by *.test.ts files only.

import type { DeviceModel } from './deviceSession';

export interface PromptCall {
  /** The session it ran in (a clone). */
  session: FakeSession;
  input: string | LanguageModelMessage[];
  options: LanguageModelPromptOptions | undefined;
}

type Answer = string | Promise<string>;

function abortError(): Error {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

export class FakeSession implements Partial<LanguageModel> {
  destroyed = false;
  clones = 0;
  constructor(readonly model: FakeLanguageModel, readonly options: LanguageModelCreateOptions, readonly base: FakeSession | null) {}

  clone(_options?: { signal?: AbortSignal }): Promise<LanguageModel> {
    this.clones += 1;
    if (this.model.cloneFails) return Promise.reject(new Error('clone failed'));
    const copy = new FakeSession(this.model, this.options, this);
    this.model.sessions.push(copy);
    const gate = this.model.cloneGate;
    return gate ? gate().then(() => copy as unknown as LanguageModel) : Promise.resolve(copy as unknown as LanguageModel);
  }

  prompt(input: string | LanguageModelMessage[], options?: LanguageModelPromptOptions): Promise<string> {
    const call: PromptCall = { session: this, input, options };
    this.model.prompts.push(call);
    const signal = options?.signal;
    if (signal?.aborted) return Promise.reject(abortError());
    return new Promise<string>((resolve, reject) => {
      // A real session stops generating when its signal fires; so does this one.
      signal?.addEventListener('abort', () => { this.model.aborted.push(call); reject(abortError()); }, { once: true });
      let answer: Answer;
      try {
        answer = this.model.answer(call);
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }
      Promise.resolve(answer).then(resolve, reject);
    });
  }

  destroy(): void {
    this.destroyed = true;
  }
}

/** Text of a prompt: the string, or the text parts of the user message. */
export function promptText(call: PromptCall): string {
  if (typeof call.input === 'string') return call.input;
  return call.input.flatMap((m) => (typeof m.content === 'string' ? [m.content] : m.content.filter((c) => c.type === 'text').map((c) => String(c.value)))).join('\n');
}

export function hasAudio(call: PromptCall): boolean {
  return typeof call.input !== 'string' && call.input.some((m) => typeof m.content !== 'string' && m.content.some((c) => c.type === 'audio'));
}

export class FakeLanguageModel implements DeviceModel {
  text: AvailabilityStatus = 'available';
  audio: AvailabilityStatus = 'available';
  creates: LanguageModelCreateOptions[] = [];
  sessions: FakeSession[] = [];
  prompts: PromptCall[] = [];
  aborted: PromptCall[] = [];
  availabilityAsked: LanguageModelCreateCoreOptions[] = [];
  createFails = false;
  cloneFails = false;
  /** When set, a create resolves only once this promise does (a cold create). */
  createGate: (() => Promise<void>) | null = null;
  /** When set, a clone resolves only once this promise does, whatever its signal (a clone that lands late). */
  cloneGate: (() => Promise<void>) | null = null;
  /** What a prompt returns. Throw to fail; return a never-settling promise to hang. */
  answer: (call: PromptCall) => Answer = () => { throw new Error('not scripted'); };

  availability(options: LanguageModelCreateCoreOptions): Promise<AvailabilityStatus> {
    this.availabilityAsked.push(options);
    return Promise.resolve(options.expectedInputs?.some((e) => e.type === 'audio') ? this.audio : this.text);
  }

  create(options: LanguageModelCreateOptions): Promise<LanguageModel> {
    this.creates.push(options);
    if (this.createFails) return Promise.reject(new Error('unable to create a session'));
    const session = new FakeSession(this, options, null);
    this.sessions.push(session);
    const gate = this.createGate;
    return gate ? gate().then(() => session as unknown as LanguageModel) : Promise.resolve(session as unknown as LanguageModel);
  }

  /** Base sessions (not clones) created with audio input. */
  get hearingBases(): FakeSession[] {
    return this.sessions.filter((s) => s.base === null && Boolean(s.options.expectedInputs?.some((e) => e.type === 'audio')));
  }

  get brainBases(): FakeSession[] {
    return this.sessions.filter((s) => s.base === null && !s.options.expectedInputs?.some((e) => e.type === 'audio'));
  }
}

/** A WAV-like Blob for hearing calls; the bytes do not matter to the fake. */
export function clip(): Blob {
  return new Blob([new Uint8Array(64)], { type: 'audio/wav' });
}
