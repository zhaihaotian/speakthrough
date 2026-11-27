// The only checks on the model's words, all mechanical (nothing here reads what the candidate
// said): whitespace, code, a line of the reference solution, length.

/** The transcript note when the model still gave no usable reply after its one retry; nothing is spoken. */
export const NO_REPLY_NOTE = 'The interviewer could not answer. Say it again or press Ask.';
export const MAX_REPLY_WORDS = 45;
/** Reference-solution lines shorter than this are too generic to count as a leak ("return 0"). */
const MIN_LEAK_CHARS = 12;

/** Drops fenced code and lines that are code (indented, or a block header ending in ':'). */
function withoutCode(text: string): string {
  const unfenced = text.replace(/```[\s\S]*?(```|$)/g, ' ');
  const lines = unfenced.trim().split('\n');
  const kept = lines.length === 1 ? lines : lines.filter((line) => !/^(\t| {2,})\S/.test(line) && !/:\s*$/.test(line.trim()));
  return kept.join(' ').replace(/[*#`]+/g, '').replace(/\s+/g, ' ').trim();
}

function leaksSolution(text: string, reference: string): boolean {
  const said = text.replace(/\s+/g, ' ');
  return reference.split('\n')
    .map((line) => line.trim().replace(/\s+/g, ' '))
    .some((line) => line.length >= MIN_LEAK_CHARS && !line.startsWith('def ') && said.includes(line));
}

/** At most MAX_REPLY_WORDS words, cut at a sentence end when one fits. */
function capped(text: string): string {
  const words = text.split(' ');
  if (words.length <= MAX_REPLY_WORDS) return text;
  const sentences = text.match(/[^.!?]+[.!?]+(\s|$)/g) ?? [];
  let out = '';
  for (const sentence of sentences) {
    const next = `${out}${sentence}`.trim();
    if (next.split(' ').length > MAX_REPLY_WORDS) break;
    out = `${next} `;
  }
  return out.trim() || `${words.slice(0, MAX_REPLY_WORDS).join(' ')}.`;
}

/** The words to speak, or '' when nothing usable is left. */
export function cleanReply(reply: string, referenceSolution: string): string {
  const text = withoutCode(reply.trim());
  if (text === '' || leaksSolution(text, referenceSolution)) return '';
  return capped(text);
}
