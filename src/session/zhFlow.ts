// Chinese help. While the hold key is down, the candidate's Mandarin is captioned live by the
// interview's speech engine (hearTurn purpose 'zhHold'); at key up the hold's final text goes to
// howToSay as Chinese, and a how-to-say card shows it with the English once that arrives. Mandarin
// spoken inside a turn (and Chinese sent through the test API actions.say) gets the same card. The
// interviewer never gets held speech.

import type { CoachTip } from '@/contracts';
import type { SessionCore } from './core';
import type { Hearing } from './hearing';
import { POLL_MS, createCaptioner } from './liveHearing';
import type { Captioner } from './liveHearing';
import type { Turns } from './turns';
import { str } from './types';
import type { Voice } from './voice';

/** Shown in the card until the English is known. */
export const ENGLISH_PENDING = 'The English will show here once it is ready.';
export const NOT_CAUGHT = 'Chinese help heard no words. Hold the key and say it again.';
export const NO_ENGLISH = 'Chinese help could not get the English for that. Hold the key and say it again.';
/** A release that never arrives (the window lost focus while the key was down) ends the hold here. */
export const ZH_MAX_HOLD_MS = 30_000;
const MAX_ALTS = 3;
const CJK = /[㐀-鿿豈-﫿]/;

/** True when at least half of the text (spaces aside) is Chinese. */
export function isMostlyChinese(text: string): boolean {
  const chars = [...text.replace(/\s/g, '')];
  if (chars.length === 0) return false;
  return chars.filter((ch) => CJK.test(ch)).length * 2 >= chars.length;
}

export interface ZhFlow {
  /** A how-to-say card for Chinese text: it shows at once, and the English fills in when howToSay answers. */
  card(zh: string): void;
  begin(): void;
  end(): Promise<void>;
  /** Ends a hold still down (finish, dispose); what it heard is dropped. */
  dispose(): void;
}

interface Hold {
  captioner: Captioner;
  stop(): void;
}

export function createZhFlow(
  core: SessionCore, parts: { hearing: Hearing; turns: Turns; voice: Voice; vocabulary: () => string[] },
): ZhFlow {
  const { deps, memory, store, timers } = core;
  const { hearing, turns, voice } = parts;
  let seq = 0;
  let hold: Hold | null = null;

  function patchTip(id: string, patch: Partial<CoachTip>): void {
    const i = memory.tips.findIndex((t) => t.id === id);
    const current = memory.tips[i];
    if (!current) return;
    const next = { ...current, ...patch };
    memory.tips[i] = next;
    store.update((view) => ({ ...view, tips: view.tips.map((t) => (t.id === id ? next : t)) }));
  }

  function removeTip(id: string): void {
    const i = memory.tips.findIndex((t) => t.id === id);
    if (i >= 0) memory.tips.splice(i, 1);
    store.update((view) => ({ ...view, tips: view.tips.filter((t) => t.id !== id) }));
  }

  /** howToSay gets the Chinese, the problem's title and its vocabulary (to resolve sound-alike words). */
  async function fill(id: string, zh: string): Promise<void> {
    const result = await core.ask(
      'howToSay', { zh, recent: core.recent(), problemTitle: deps.problem.title, vocabulary: parts.vocabulary() }, { log: 'Chinese help' },
    );
    if (!core.alive()) return;
    const say = str(result?.value?.say);
    if (!result || say === '') {
      removeTip(id);
      if (core.live()) core.addLine({ who: 'system', text: NO_ENGLISH });
      return;
    }
    const given: unknown = result.value.alts;
    const alts = (Array.isArray(given) ? given : []).map(str)
      .filter((a, i, list) => a !== '' && a !== say && list.indexOf(a) === i).slice(0, MAX_ALTS);
    const meant = str(result.value.meant);
    patchTip(id, { better: say, alts, source: result.source, ...(meant !== '' ? { zh: meant } : {}) });
  }

  function card(zh: string): void {
    const text = zh.trim();
    if (text === '' || !core.live()) return;
    seq += 1;
    const id = `z${seq}`;
    // No source until howToSay has answered: the badge shows only where an answer really came from.
    const tip: CoachTip = { id, t: core.nowSec(), kind: 'howto', said: null, zh: text, better: ENGLISH_PENDING, alts: [], why: null, source: null };
    memory.tips.push(tip);
    store.update((view) => ({ ...view, tips: [...view.tips, tip] }));
    void fill(id, text).catch((err: unknown) => { console.warn('[session] Chinese help failed', err); });
  }

  function release(h: Hold): void {
    if (hold === h) hold = null;
    h.stop();
    turns.holdEnd();
    if (core.alive()) store.patch({ liveCaption: '' });
    core.setMic({ zh: false });
  }

  function begin(): void {
    if (hold || !core.live()) return;
    turns.holdBegin();
    // The candidate takes the floor to talk to the coach: the interviewer stops.
    voice.stop();
    const captioner = createCaptioner(core, hearing, {
      purpose: 'zhHold', startMs: timers.now(), padStart: false, voicedAt: () => deps.speech.lastVoiceAt(),
      vocabulary: parts.vocabulary(), onCaption: (text) => { if (hold?.captioner === captioner && core.live()) store.patch({ liveCaption: text }); },
    });
    const offVoice = deps.speech.on('voice', (active) => { if (!active) captioner.voiceEnded(); });
    const stopPoll = timers.every(POLL_MS, () => captioner.poll());
    const cancelLimit = timers.after(ZH_MAX_HOLD_MS, () => {
      end().catch((err: unknown) => { console.warn('[session] Chinese help failed', err); });
    });
    hold = {
      captioner,
      stop() {
        offVoice();
        stopPoll();
        cancelLimit();
      },
    };
    store.patch({ liveCaption: '' });
    core.setMic({ zh: true });
  }

  async function end(): Promise<void> {
    const h = hold;
    if (!h) return;
    release(h);
    if (!core.live()) {
      h.captioner.dispose();
      return;
    }
    const final = await h.captioner.close(deps.speech.lastVoiceAt());
    if (!core.live()) return;
    if (!final.ok) core.addLine({ who: 'system', text: final.error });
    else if (final.text === '') core.addLine({ who: 'system', text: NOT_CAUGHT });
    else card(final.text);
  }

  return {
    card,
    begin,
    end,
    dispose() {
      const h = hold;
      if (!h) return;
      release(h);
      h.captioner.dispose();
    },
  };
}
