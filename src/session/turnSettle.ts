// The text of a closed turn (split out of turnFlow.ts): the speech engine's final text, with the
// transcript line updated to match. Mandarin in a turn also gets a how-to-say card (howToSay with
// the Chinese). A hearing that failed after its retry is shown as a system line and the turn is
// dropped: there is no other text to stand in for it.

import type { CandidateTurn } from '@/contracts';
import type { SessionCore } from './core';
import type { ClosedTurn } from './turns';

export interface SettleDeps {
  /** A how-to-say card for Chinese the candidate spoke. */
  chineseCard(zh: string): void;
}

export interface Settled {
  text: string;
  lang: CandidateTurn['lang'];
}

export function createSettle(core: SessionCore, deps: SettleDeps) {
  /** The text the policy reads, with the line updated to match; null when the turn is dropped. */
  async function settle(turn: ClosedTurn): Promise<Settled | null> {
    if (!turn.final) return { text: turn.caption, lang: 'en' };
    const final = await turn.final;
    if (!core.live()) return null;
    if (!final.ok) {
      core.addLine({ who: 'system', text: final.error });
      return null;
    }
    core.patchLine(turn.lineId, { text: final.text, stage: 'heard', heardBy: final.source, heardWith: final.engine, lang: final.lang });
    if (final.lang !== 'en' && final.text !== '') deps.chineseCard(final.text);
    return { text: final.text, lang: final.lang };
  }

  return { settle };
}
