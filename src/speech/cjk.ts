// Script counting for "is this Chinese?". Used when Chrome's LanguageDetector is missing or
// unsure. Plain Unicode properties, no model.

export interface ScriptCounts {
  /** Han characters (Chinese; also Japanese kanji). */
  han: number;
  /** Hiragana and katakana: their presence means Japanese, not Chinese. */
  kana: number;
  hangul: number;
  /** Words in any other script (English, mostly). */
  otherWords: number;
}

const HAN = /\p{Script=Han}/gu;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu;
const HANGUL = /\p{Script=Hangul}/gu;
const CJK_ANY = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

const count = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0;

export function countScripts(text: string): ScriptCounts {
  return {
    han: count(text, HAN),
    kana: count(text, KANA),
    hangul: count(text, HANGUL),
    // CJK characters become spaces so that "用hash" counts "hash" as one word.
    otherWords: count(text.replace(CJK_ANY, ' '), WORD),
  };
}

/**
 * Share of the text that is Chinese, 0–1. A Han character counts as one unit and so does a whole
 * word of any other script: a Chinese sentence with English terms in it ("用 hash map 存下标") is
 * still mostly Chinese, although most of its letters are Latin.
 */
export function hanShare(text: string): number {
  const c = countScripts(text);
  const total = c.han + c.kana + c.hangul + c.otherWords;
  return total === 0 ? 0 : c.han / total;
}

/**
 * "Mostly Chinese" starts here. An English question around a Chinese phrase ("how do you say
 * 左边界 in English") stays below it on purpose: the caller pulls the phrase out of such a question
 * and translates only that.
 */
export const CHINESE_SHARE = 0.5;

/** The Unicode-range answer to "is this Chinese?". */
export function looksChinese(text: string): boolean {
  const c = countScripts(text);
  if (c.han === 0) return false;
  // Japanese mixes kana in with its kanji; Chinese has none.
  if (c.kana + c.hangul > c.han / 2) return false;
  return hanShare(text) >= CHINESE_SHARE;
}
