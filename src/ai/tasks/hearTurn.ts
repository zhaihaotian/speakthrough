// hearTurn: Gemini Nano hears one turn's audio (Prompt API audio input, device only). The wording
// below is the one measured to transcribe, not invent (device-measurements.md, addendum
// 11:15): a literal "transcribe word for word" instruction, a system prompt with the words likely
// to come up, plain-text output and NO mention of Mandarin. Mandarin comes back as it was said;
// its language is read from the Han characters.
//
// No problem statement in the system prompt (measured 2026-11-28 in Chrome, 39 short and cut
// clips): with it, Nano answered a short clip by reciting the problem ("Okay, so the problem is
// Container With Most Water...") or ran past the deadline in 8 of 39; without it, and with
// NANO_TAIL_SILENCE_MS of silence after the clip, in 0 of 39.

import type { TaskIO, TurnLang } from '@/contracts';

type In = TaskIO['hearTurn']['in'];

export const MAX_VOCABULARY = 80;

export const TRANSCRIBE_INSTRUCTION = 'Transcribe this audio word for word. Output only the words that are spoken in the audio, nothing else.';

/**
 * Silence added after every clip Gemini Nano hears. A clip that stops right after the voice (a live
 * caption, a short turn) made Nano go on talking; with this much silence after it, it wrote what was
 * said (measured: see the top of this file). Whisper gets the clip as it is.
 */
export const NANO_TAIL_SILENCE_MS = 600;

/** The hearing base session's system prompt. */
export function hearingSystem(vocabulary: readonly string[]): string {
  const terms = [...new Set(vocabulary.map((v) => v.replace(/\s+/g, ' ').trim()).filter(Boolean))].slice(0, MAX_VOCABULARY);
  return [
    'You transcribe what a candidate says in a coding interview.',
    terms.length > 0 ? `Words likely to come up: ${terms.join(', ')}.` : '',
  ].filter(Boolean).join(' ');
}

const HAN = /\p{Script=Han}/gu;
const LATIN_WORD = /[A-Za-z]+(?:'[A-Za-z]+)?/g;

/** 'en': no Han characters. 'zh': mostly Han. 'mixed': Han and English words. */
export function detectLang(text: string): TurnLang {
  const han = (text.match(HAN) ?? []).length;
  if (han === 0) return 'en';
  const latin = (text.match(LATIN_WORD) ?? []).length;
  // About two Han characters make one word.
  const hanWords = Math.max(1, han / 2);
  return latin > 0 && latin / (latin + hanWords) >= 0.2 ? 'mixed' : 'zh';
}

/** Words in a transcript; Han text counts one word per two characters. */
export function wordCount(text: string): number {
  const han = (text.match(HAN) ?? []).length;
  const latin = (text.replace(HAN, ' ').match(/[^\s\p{P}]+/gu) ?? []).length;
  return latin + Math.ceil(han / 2);
}

/** The most words a real speaker fits into the clip (measured guard: 4.5 words per second + 6). */
export function maxWords(durationMs: number): number {
  return Math.floor(4.5 * Math.max(0, durationMs) / 1000 + 6);
}

/** Strips what a model wraps a transcript in: quotes, a label, a code fence, line breaks. */
export function cleanTranscript(raw: string): string {
  let t = raw.replace(/```[a-z]*\n?|```/gi, ' ').trim();
  t = t.replace(/^(?:transcript(?:ion)?|text|english|meaning)\s*:\s*/i, '');
  t = t.replace(/^["“'«]+|["”'»]+$/g, '');
  return t.replace(/\s+/g, ' ').trim();
}

/** Why a hearing output cannot be used (more words than the clip can hold), or null. '' is no words heard. */
export function hearingProblem(text: string, durationMs: number): string | null {
  const count = wordCount(text);
  if (count > maxWords(durationMs)) return `${count} words for ${Math.round(durationMs / 100) / 10} s of audio`;
  return null;
}

/** Wave 12b: the local Whisper server's prompt (its initial_prompt) starts with this sentence. */
export const WHISPER_PROMPT_LEAD = 'A Python coding interview.';
export const WHISPER_PROMPT_MAX_CHARS = 500;
export const WHISPER_PROMPT_MAX_WORDS = 40;

/**
 * The local Whisper server's prompt: the lead sentence, the problem title and up to 40 vocabulary
 * words, at most 500 characters (cut at a comma, never inside a word).
 */
export function whisperPrompt(title: string | null, vocabulary: readonly string[]): string {
  const terms = [...new Set(vocabulary.map((v) => v.replace(/\s+/g, ' ').trim()).filter(Boolean))].slice(0, WHISPER_PROMPT_MAX_WORDS);
  const name = title?.replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '') ?? '';
  let prompt = name ? `${WHISPER_PROMPT_LEAD} ${name}.` : WHISPER_PROMPT_LEAD;
  if (prompt.length > WHISPER_PROMPT_MAX_CHARS) return prompt.slice(0, WHISPER_PROMPT_MAX_CHARS).trim();
  const kept: string[] = [];
  for (const term of terms) {
    const next = ` ${[...kept, term].join(', ')}.`;
    if (prompt.length + next.length > WHISPER_PROMPT_MAX_CHARS) break;
    kept.push(term);
  }
  if (kept.length > 0) prompt += ` ${kept.join(', ')}.`;
  return prompt;
}

/** For 'zhHold' the speech is Mandarin by definition, even when the transcript has no Han. */
export function langFor(purpose: In['purpose'], transcript: string): TurnLang {
  const lang = detectLang(transcript);
  return purpose === 'zhHold' && lang === 'en' ? 'mixed' : lang;
}
