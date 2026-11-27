// Carrying out a policy decision: the checklist, the tag on the candidate's line, the system note,
// the interviewer's line (through the outbox) and the effects the policy asked for.

import type { CodeWork } from './codeWork';
import type { SessionCore } from './core';
import { createRecord } from './effectsRecord';
import { decisionLine } from './effectsLines';
import type { Outbox, Outcome } from './outbox';
import type { Step } from './types';
import type { Voice } from './voice';

export interface Effects {
  carryOut(step: Step): Promise<void>;
  /** Replays an interviewer line (the Replay / Slower buttons). */
  replay(lineId: string, rate: number): void;
}

export interface EffectsDeps {
  voice: Voice;
  code: CodeWork;
  outbox: Outbox;
  /** Ends the interview and starts the report flow. */
  finish(): void;
  /** Effect 'act': ask the interviewer model about decision.act (it dispatches 'acted'). */
  act(step: Step): void;
}

export function createEffects(core: SessionCore, deps: EffectsDeps): Effects {
  const { store } = core;
  const { voice, code, outbox } = deps;
  const record = createRecord(core);

  async function carryOut(step: Step): Promise<void> {
    record(step);
    const { decision, origin } = step;
    const effects = decision.effects;
    const pendingOut: Promise<Outcome>[] = [];
    if (effects.includes('review')) code.review();
    const say = decision.say?.trim() ?? '';
    if (say !== '') {
      const line = decisionLine(step, say);
      pendingOut.push(outbox.push(effects.includes('finish') ? { ...line, closing: true } : line));
    }
    for (const effect of effects) {
      if (!core.live()) return;
      // The hidden tests run in the background: the 'judged' event waits for any turn in flight.
      if (effect === 'judge') void code.judge(origin);
      else if (effect === 'act') deps.act(step);
    }
    if (effects.includes('finish') && core.live()) {
      // Never awaited inside the queue job: a turn that opens before the line plays would hold the
      // queue, and the line would wait for that turn's dispatch behind it, for ever.
      void Promise.all(pendingOut).then(() => { if (core.live()) deps.finish(); });
    }
  }

  function replay(lineId: string, rate: number): void {
    // The Replay buttons are the candidate's own action, played at once.
    const line = store.get().lines.find((l) => l.id === lineId && l.who === 'interviewer');
    if (!line || !core.live()) return;
    // A rate that is not a sensible number plays at normal speed.
    const safeRate = Number.isFinite(rate) && rate > 0 ? Math.min(2, Math.max(0.5, rate)) : 1;
    void voice.speak(line.text, { rate: safeRate });
  }

  return { carryOut, replay };
}
