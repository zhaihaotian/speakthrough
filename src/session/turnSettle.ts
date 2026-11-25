// The text of a closed turn (split out of turnFlow.ts): what hearing made of it, or the Translator's
// English for Chinese in the draft, or the draft (or the brain's repair of a draft); the transcript
// line is updated to match.

import type { BrainTurn, CandidateTurn } from '@/contracts';
import type { SessionCore } from './core';
import type { Hearing, Heard } from './hearing';
import type { ClosedTurn } from './turns';
import { hasHan, langOf, wordsDiffer } from './turnText';

/** Without an audio model, Chinese in the draft waits this long for the Translator before the turn goes on. */
export const TRANSLATE_WAIT_MS = 3000;

export interface SettleDeps {
  hearing: Hearing;
  /** A how-to-say card for Chinese the candidate spoke: shows at once, English filled in when known. */
  chineseCard(zh: string, english: string | null, later?: Promise<string | null>): void;
  /** The Translator for Chinese in the draft (no audio model): English or null. */
  translate(zh: string): Promise<string | null>;
}

export function createSettle(core: SessionCore, deps: SettleDeps) {
  const { timers } = core;

  async function hear(turn: ClosedTurn): Promise<Heard | null> {
    if (turn.typed || turn.noAudio || turn.byTyping === true || !deps.hearing.enabled()) {
      turn.attempt?.abort();
      return null;
    }
    if (turn.attempt) return turn.attempt.result;
    const hearing = core.deps.routing().hearing;
    const spent = turn.lastSpecStartMs === null ? 0 : turn.closedMs - turn.lastSpecStartMs;
    const left = hearing.deadlineMs - Math.max(0, spent);
    if (left <= 0) return null;
    return deps.hearing.start({ fromMs: turn.startMs, toMs: turn.lastVoiceMs, voiceMs: turn.lastVoiceMs },
      { speculative: false, deadlineMs: left }).result;
  }

  /** The text the policy reads, with the line updated to match. */
  async function settleText(turn: ClosedTurn, heard: Heard | null): Promise<{ text: string; lang: CandidateTurn['lang'] }> {
    const draft = turn.draft;
    if (heard) {
      const changed = wordsDiffer(heard.text, draft);
      core.patchLine(turn.lineId, {
        text: heard.text, stage: 'heard', heardBy: heard.source, lang: heard.lang,
        heardAs: changed || heard.lang !== 'en' ? draft : null,
      });
      if (heard.lang !== 'en') deps.chineseCard(heard.original ?? draft, heard.text);
      return { text: heard.text, lang: heard.lang };
    }
    if (!turn.typed && hasHan(draft)) {
      // No audio model (or it missed): the Translator, briefly; never drop the Chinese.
      const lang = langOf(draft);
      const translation = deps.translate(draft);
      // A turn closed by typing does not keep the typed turn waiting (wave 5, decision 5).
      const quick = turn.byTyping === true ? null : await timers.withTimeout(translation, TRANSLATE_WAIT_MS);
      if (quick?.ok && quick.value) {
        core.patchLine(turn.lineId, { text: quick.value, stage: 'heard', heardBy: null, lang, heardAs: draft });
        deps.chineseCard(draft, quick.value);
        return { text: quick.value, lang };
      }
      core.patchLine(turn.lineId, { lang });
      deps.chineseCard(draft, null, translation);
      return { text: draft, lang };
    }
    return { text: draft, lang: 'en' };
  }

  /** The brain's repaired words stand in for a draft that hearing did not replace. */
  function useVerdictHeard(lineId: string, turn: CandidateTurn, brain: BrainTurn | null): void {
    const line = core.store.get().lines.find((l) => l.id === lineId);
    const heard = brain?.verdict.heard?.trim() ?? '';
    if (!brain || !line || turn.typed || heard === '') return;
    if ((line.stage ?? 'draft') !== 'draft' || (line.lang ?? 'en') !== 'en') return;
    if (!wordsDiffer(heard, turn.draft)) return;
    core.patchLine(lineId, {
      text: heard, stage: 'heard', heardAs: turn.draft, heardBy: brain.engine === 'cloud' ? 'cloud' : 'on_device',
    });
  }

  return { hear, settleText, useVerdictHeard };
}
