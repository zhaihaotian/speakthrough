// hearTurn: Gemini Nano hears one turn's audio (Prompt API audio input, device only). The wording
// below is the one measured to transcribe instead of invent (device-measurements.md, addendum
// 11:15): a literal "transcribe word for word" instruction, a system prompt with the problem and
// the words likely to come up, plain-text output, NO mention of Mandarin, and NEVER the draft (Nano
// then copies its errors). Mandarin is detected here, in code, from Han characters; only then a
// second call on the same clip asks for the English meaning. That prompt is never used on English.

import type { TaskIO, TurnLang } from '@/contracts';

type In = TaskIO['hearTurn']['in'];

export const MAX_VOCABULARY = 80;

export const TRANSCRIBE_INSTRUCTION = 'Transcribe this audio word for word. Output only the words that are spoken in the audio, nothing else.';

export const MEANING_INSTRUCTION = 'The speaker is talking in Mandarin Chinese, maybe with English terms. Write in English what the speaker means, as one line of plain text, and nothing else. Do not answer the speaker.';

/** The hearing base session's system prompt. `problem` is a one-line summary, null when unknown. */
export function hearingSystem(problem: string | null, vocabulary: readonly string[]): string {
  const terms = [...new Set(vocabulary.map((v) => v.replace(/\s+/g, ' ').trim()).filter(Boolean))].slice(0, MAX_VOCABULARY);
  return [
    'You transcribe what a candidate says in a coding interview.',
    problem ? `The problem: ${problem}` : '',
    terms.length > 0 ? `Words likely to come up: ${terms.join(', ')}.` : '',
  ].filter(Boolean).join(' ');
}

/** "Coin Change: You have coins of …" cut to its first sentence. */
export function problemLine(title: string, statement: string): string {
  const first = statement.replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s/)[0] ?? '';
  return `${title}. ${first.slice(0, 300)}`.trim();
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

/** Why a hearing output cannot be used, or null. A runaway or an empty answer is a miss. */
export function hearingProblem(text: string, durationMs: number): string | null {
  if (!text) return 'empty';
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

/** What Whisper writes for silence or noise (subtitle credits), never what a candidate says to an interviewer. */
const WHISPER_NOISE = /^(?:you|thank you|thanks for watching|thank you for watching|bye|\.+)[.!]?$/i;

/** Why a Whisper transcript cannot be used (silence filler, the prompt read back), or null. */
export function whisperProblem(text: string): string | null {
  if (WHISPER_NOISE.test(text.trim())) return 'silence filler';
  if (text.toLowerCase().includes(WHISPER_PROMPT_LEAD.toLowerCase().replace(/\.$/, ''))) return 'the prompt read back';
  return null;
}

/** For 'zhHold' the speech is Mandarin by definition, even when the transcript has no Han. */
export function langFor(purpose: In['purpose'], transcript: string): TurnLang {
  const lang = detectLang(transcript);
  return purpose === 'zhHold' && lang === 'en' ? 'mixed' : lang;
}
