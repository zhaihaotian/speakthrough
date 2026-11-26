// The text of a closed turn (split out of turnFlow.ts): what hearing made of it, or the Translator's
// English for Chinese in the draft, or the draft (or the brain's repair of a draft); the transcript
// line is updated to match.

import type { AiSource, BrainTurn, CandidateTurn } from '@/contracts';
import type { SessionCore } from './core';
import type { Hearing, Heard, HeardWith } from './hearing';
import type { ClosedTurn } from './turns';
import { chineseTurn, hasHan, langOf, plausibleReading, wordsDiffer } from './turnText';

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
  async function settleText(turn: ClosedTurn, given: Heard | null): Promise<{ text: string; lang: CandidateTurn['lang'] }> {
    const draft = turn.draft;
    // Wave 12, S4: hearing labelled an English turn Chinese (a short English turn got a Chinese-help
    // card): unless its text has Han AND the draft is not English, the draft stands as English.
    // No Translator either: the draft is English by that same rule.
    if (given && given.lang !== 'en' && !chineseTurn(given, draft)) {
      core.patchLine(turn.lineId, { lang: 'en' });
      return { text: draft, lang: 'en' };
    }
    const heard = given;
    if (heard) {
      const heardWith = heard.engine ?? 'nano';
      // Wave 12b: the local server wrote Mandarin down and no model gave its English meaning (Gemini
      // Nano cannot take audio here): the Translator gives it, as for Chinese in the draft.
      if (heard.lang !== 'en' && hasHan(heard.text)) {
        return viaTranslator(turn, heard.original ?? heard.text, heard.lang, { heardBy: heard.source, heardWith });
      }
      const changed = wordsDiffer(heard.text, draft);
      core.patchLine(turn.lineId, {
        text: heard.text, stage: 'heard', heardBy: heard.source, heardWith, lang: heard.lang,
        heardAs: changed || heard.lang !== 'en' ? draft : null,
      });
      if (heard.lang !== 'en') deps.chineseCard(heard.original ?? draft, heard.text);
      return { text: heard.text, lang: heard.lang };
    }
    // No audio model (or it missed): the Translator, briefly; never drop the Chinese.
    if (!turn.typed && hasHan(draft)) return viaTranslator(turn, draft, langOf(draft), null);
    return { text: draft, lang: 'en' };
  }

  /**
   * Chinese with no English yet: the Translator's English when it answers within TRANSLATE_WAIT_MS
   * (the card is filled later otherwise). `heard`: a model wrote `zh` down (wave 12b, the local
   * server); null: `zh` is the draft itself.
   */
  async function viaTranslator(
    turn: ClosedTurn, zh: string, lang: CandidateTurn['lang'], heard: { heardBy: AiSource; heardWith: HeardWith } | null,
  ): Promise<{ text: string; lang: CandidateTurn['lang'] }> {
    const translation = deps.translate(zh);
    // A turn closed by typing does not keep the typed turn waiting (wave 5, decision 5).
    const quick = turn.byTyping === true ? null : await timers.withTimeout(translation, TRANSLATE_WAIT_MS);
    const by = heard ? { heardBy: heard.heardBy, heardWith: heard.heardWith } : { heardBy: null };
    if (quick?.ok && quick.value) {
      core.patchLine(turn.lineId, { text: quick.value, stage: 'heard', ...by, lang, heardAs: turn.draft });
      deps.chineseCard(zh, quick.value);
      return { text: quick.value, lang };
    }
    // The heard Chinese is a better record than the draft (the English recogniser on Mandarin).
    if (heard) core.patchLine(turn.lineId, { text: zh, stage: 'heard', ...by, lang, heardAs: turn.draft });
    else core.patchLine(turn.lineId, { lang });
    deps.chineseCard(zh, null, translation);
    return { text: heard ? zh : turn.draft, lang };
  }

  /**
   * Wave 12, S2: the brain read the draft and the on-device hearing against the code and the
   * conversation; its reading (`verdict.heard`) becomes the line's text when it differs and is
   * plausible (plausibleReading). `heardLocal` keeps the on-device text it replaced, `heardAs` the
   * draft. Called after a decided (accepted or silent) verdict of a spoken English turn.
   */
  function useVerdictHeard(lineId: string, turn: CandidateTurn, brain: BrainTurn | null): void {
    const line = core.store.get().lines.find((l) => l.id === lineId);
    const heard = brain?.verdict.heard?.trim() ?? '';
    if (!brain || !line || turn.typed || line.typed === true || heard === '') return;
    if ((line.lang ?? 'en') !== 'en') return;
    if (!wordsDiffer(heard, line.text)) return;
    if (!plausibleReading(heard, turn.draft, line.text)) return;
    core.patchLine(lineId, {
      text: heard, stage: 'heard', heardAs: line.heardAs ?? turn.draft, heardLocal: line.text,
      heardBy: brain.engine === 'cloud' ? 'cloud' : 'on_device',
    });
  }

  return { hear, settleText, useVerdictHeard };
}
