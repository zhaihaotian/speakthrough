// v0.3: Chinese help. The hold key's audio goes to Gemini Nano (hearTurn 'zhHold') where the device
// takes audio; elsewhere, or when that misses, the Translator path. Mandarin spoken inside a turn
// gets the same how-to-say card (turnFlow). Rules: the card shows at once with what is known and
// is filled in when the English arrives; the Chinese is never dropped; no "English help is not
// available" line; the interviewer never gets held speech. Wave 12 (S4): howToSay may use the
// cloud (the Chinese text only, never audio), is given the recogniser's Chinese, the problem title
// and the vocabulary, and the Chinese it understood (`meant`) replaces the card's Chinese.

import type { AiSource, CoachTip } from '@/contracts';
import type { Coach } from './coach';
import type { SessionCore } from './core';
import type { Hearing } from './hearing';
import type { Turns } from './turns';
import { hasHan } from './turnText';
import { str } from './types';

/** Shown in the card until the English is known. Honest in every mode. */
export const ENGLISH_PENDING = 'The English will show here once it is ready.';
const MAX_ALTS = 3;
const NOT_CAUGHT = 'Chinese help did not catch that. Hold the key and try again, or type it.';

export interface ZhFlow {
  /** A how-to-say card: `zh` at once, `english` now or when `later` resolves (null: wait for the Translator). */
  card(zh: string, english: string | null, later?: Promise<string | null>): void;
  /** The Translator's English for Chinese text, or null (missing, downloading, failed). */
  translate(zh: string): Promise<string | null>;
  begin(): void;
  end(): Promise<void>;
  dispose(): void;
}

export function createZhFlow(
  core: SessionCore, parts: { coach: Coach; hearing: Hearing; turns: Turns; vocabulary?: () => string[] },
): ZhFlow {
  const { deps, memory, store } = core;
  const { coach, hearing, turns } = parts;
  let seq = 0;
  const refining = new Map<string, number>();
  const unsubs: (() => void)[] = [];

  function patchTip(id: string, patch: Partial<CoachTip>): void {
    const i = memory.tips.findIndex((t) => t.id === id);
    const current = memory.tips[i];
    if (!current) return;
    const next = { ...current, ...patch };
    memory.tips[i] = next;
    store.update((view) => ({ ...view, tips: view.tips.map((t) => (t.id === id ? next : t)) }));
  }

  async function translate(zh: string): Promise<string | null> {
    if (zh.trim() === '') return null;
    try {
      const english = (await deps.zh.translate(zh)).trim();
      return english === '' || hasHan(english) ? null : english;
    } catch {
      return null;
    }
  }

  /** The Chinese howToSay is given: the recogniser's text, or null. */
  function chineseOf(id: string, zh: string | null | undefined): string | null {
    const given = (zh ?? memory.tips.find((t) => t.id === id)?.zh ?? '').trim();
    return hasHan(given) ? given : null;
  }

  /**
   * The natural spoken way to say it; the card keeps the raw English otherwise. Wave 12, S4:
   * howToSay may use the cloud (SPOKEN_TEXT_TASKS, PREFER_IN_CLOUD); it is given the recogniser's
   * Chinese (which may hold sound-alike errors), the problem's title and its vocabulary, and its
   * `meant` (the Chinese as understood) replaces the card's Chinese.
   */
  async function refine(id: string, english: string, zhText?: string | null): Promise<void> {
    // The latest English for a card wins, whichever howToSay answer comes back last.
    const mine = (refining.get(id) ?? 0) + 1;
    refining.set(id, mine);
    // Wave 12b: no English yet (the local server wrote only the Chinese): the card keeps waiting.
    if (english.trim() !== '') patchTip(id, { better: english });
    const zh = chineseOf(id, zhText);
    const vocabulary = parts.vocabulary?.() ?? [];
    const result = await core.ask('howToSay', {
      english, recent: core.recent(), problemTitle: deps.problem.title,
      ...(vocabulary.length > 0 ? { vocabulary } : {}), ...(zh !== null ? { zh } : {}),
    });
    if (result?.source === 'cloud' && core.alive()) core.privacy('cloud', 'Chinese help', 'the text of what you said in Chinese, and the problem title');
    const say = str(result?.value?.say);
    if (!result || say === '' || !core.alive() || refining.get(id) !== mine) return;
    const given: unknown = result.value.alts;
    const alts = (Array.isArray(given) ? given : []).map(str)
      .filter((a, i, list) => a !== '' && a !== say && list.indexOf(a) === i).slice(0, MAX_ALTS);
    const meant = zh !== null ? str(result.value.meant) : '';
    patchTip(id, { better: say, alts, source: result.source, ...(meant !== '' ? { zh: meant } : {}) });
  }

  /** The Translator was not ready: fill the card when it is. */
  function whenReady(id: string, zh: string): void {
    let off: (() => void) | null = null;
    try {
      off = deps.zh.onReadiness((r) => {
        if (r.state !== 'ready') return;
        off?.();
        void translate(zh).then((english) => { if (english && core.alive()) void refine(id, english); });
      });
      unsubs.push(() => off?.());
    } catch (err) {
      console.warn('[session] could not wait for the translator', err);
    }
  }

  function card(zh: string, english: string | null, later?: Promise<string | null>): string {
    seq += 1;
    const id = `z${seq}`;
    const source: AiSource = 'on_device';
    const tip: CoachTip = {
      id, t: core.nowSec(), kind: 'howto', said: null, zh: zh.trim() || null, better: english ?? ENGLISH_PENDING,
      alts: [], why: null, source,
    };
    memory.tips.push(tip);
    store.update((view) => ({ ...view, tips: [...view.tips, tip] }));
    const fill = (en: string | null) => {
      if (!core.alive()) return;
      if (en) void refine(id, en);
      else if (zh.trim() !== '') whenReady(id, zh);
    };
    if (english) fill(english);
    else if (later) void later.then(fill, () => fill(null));
    else void translate(zh).then(fill);
    return id;
  }

  async function end(): Promise<void> {
    const { hold, failure } = await coach.zhEndHold();
    turns.holdEnd();
    if (!core.live()) return;
    if (!hold) {
      if (failure !== null) core.addLine({ who: 'system', text: NOT_CAUGHT });
      return;
    }
    const zh = hold.zh.trim();
    const viaAudio = hold.clip !== null && hearing.enabled();
    if (!viaAudio) {
      if (zh !== '' || hold.en) card(zh, hold.en);
      else core.addLine({ who: 'system', text: NOT_CAUGHT });
      return;
    }
    // What is known now shows at once (the recogniser's English unrefined); Nano's hearing follows.
    const id = zh !== '' || hold.en ? card(zh, null, new Promise<string | null>(() => {})) : null;
    if (id && hold.en) patchTip(id, { better: hold.en });
    const heard = hold.clip ? await hearing.hold(hold.clip, hold.durationMs) : null;
    if (!core.alive()) return;
    if (heard) {
      // Wave 12b (H4): the local server's Chinese is the best text of what was said: howToSay gets it
      // as `zh`. Gemini Nano's transcript keeps today's order (the recogniser's text first).
      const chinese = heard.engine === 'whisper' && heard.original ? heard.original : (zh || heard.original);
      // The server wrote only the Chinese and no model gave its English meaning: the Translator, then howToSay.
      const english = hasHan(heard.text) ? null : heard.text;
      if (id) patchTip(id, { zh: heard.original ?? (zh || null) });
      if (english) {
        if (id) void refine(id, english, chinese);
        else card(heard.original ?? '', english);
        return;
      }
      const target = id ?? card(heard.original ?? '', null, new Promise<string | null>(() => {}));
      void translate(chinese ?? '').then((en) => { if (core.alive()) void refine(target, en ?? '', chinese); });
      return;
    }
    // A miss: the hold's own Chinese, with its English or the Translator's when it resolves.
    if (!id) {
      if (core.live()) core.addLine({ who: 'system', text: NOT_CAUGHT });
      return;
    }
    if (hold.en) void refine(id, hold.en, zh);
    else void translate(zh).then((en) => { if (en) void refine(id, en, zh); else whenReady(id, zh); });
  }

  return {
    card(zh, english, later) {
      card(zh, english, later);
    },
    translate,
    begin() {
      turns.holdBegin();
      coach.zhBegin();
    },
    end,
    dispose() {
      for (const off of unsubs.splice(0)) off();
    },
  };
}
