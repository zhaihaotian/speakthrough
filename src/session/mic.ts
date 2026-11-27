// The session's side of the shared microphone: its state for the pill, a plain line when it is
// blocked or stops during the interview, and handing it back clean. The turn assembler listens to
// the voice itself.

import type { MicState } from '@/contracts';
import type { SessionCore } from './core';
import type { Voice } from './voice';

export const MIC_BLOCKED = 'The microphone is blocked for this site. Allow it in the address bar, then start a new interview.';
export const micStopped = (problem: string | null): string =>
  `The microphone stopped${problem ? `: ${problem}` : '.'} Start a new interview once it works again.`;

export interface Mic {
  /** Follows the microphone's state. Called once, from the Start click. */
  listen(): void;
  /** Says in the transcript why the microphone is not listening (once per problem); nothing when it is. */
  report(): void;
  /** Stops listening and gives back the pause the voice may still hold. */
  shutdown(): void;
}

function lineFor(state: MicState, problem: string | null): string | null {
  if (state === 'denied') return MIC_BLOCKED;
  if (state === 'error') return micStopped(problem);
  return null;
}

export function createMic(core: SessionCore, voice: Voice): Mic {
  const { deps } = core;
  const unsubs: (() => void)[] = [];
  let told: string | null = null;

  function report(): void {
    const line = lineFor(deps.speech.state, deps.speech.problem);
    if (line === null || line === told || !core.live()) return;
    told = line;
    core.addLine({ who: 'system', text: line });
  }

  return {
    listen() {
      unsubs.push(deps.speech.on('state', () => {
        if (!core.alive()) return;
        core.refreshMic();
        report();
      }));
    },
    report,
    shutdown() {
      try {
        deps.speech.stop();
      } catch (err) {
        console.warn('[session] could not stop the microphone', err);
      }
      for (const off of unsubs.splice(0)) off();
      voice.release();
    },
  };
}
