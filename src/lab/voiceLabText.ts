// Dev-only voice lab (src/lab/VoiceLab.tsx): the items to read aloud and the pure scoring parts
// (normalisation, word diff, word error rate, the summary). No browser APIs here, so it is unit-tested.

export interface LabItem {
  id: string;
  /** What to say. For the free item this is the instruction, not a reference. */
  say: string;
  /** The reference text; null for the free item (texts only, no score). */
  ref: string | null;
}

export const LAB_ITEMS: readonly LabItem[] = [
  { id: 'loops', say: 'I will enumerate every pair of lines with two nested loops, so the time complexity is O of n squared.', ref: 'I will enumerate every pair of lines with two nested loops, so the time complexity is O of n squared.' },
  { id: 'pointers', say: 'Let me use two pointers, left and right, and move the shorter side inward.', ref: 'Let me use two pointers, left and right, and move the shorter side inward.' },
  { id: 'dp', say: 'dp of i is the minimum number of coins for amount i, and dp of zero is zero.', ref: 'dp of i is the minimum number of coins for amount i, and dp of zero is zero.' },
  { id: 'bug', say: 'Wait, what is wrong with my current code? It says enumerate is not defined on line three.', ref: 'Wait, what is wrong with my current code? It says enumerate is not defined on line three.' },
  { id: 'done', say: 'I think I have finished it. Am I doing it correctly?', ref: 'I think I have finished it. Am I doing it correctly?' },
  { id: 'empty', say: 'Can a list be empty, or have only one element?', ref: 'Can a list be empty, or have only one element?' },
  { id: 'mix1', say: '我想先枚举 every pair, then optimise it.', ref: '我想先枚举 every pair, then optimise it.' },
  { id: 'mix2', say: '这个 edge case 我觉得应该 return zero.', ref: '这个 edge case 我觉得应该 return zero.' },
  { id: 'free', say: '用英语随便讲 20 秒你会怎么解这道题', ref: null },
];

/** Words the recognisers are told to expect (Gemini prompts and the app's hearing). */
export const LAB_VOCABULARY: readonly string[] = [
  'enumerate', 'two pointers', 'left', 'right', 'nested loops', 'dp', 'dp of i', 'dp of zero',
  'time complexity', 'space complexity', 'O of n', 'O of n squared', 'O of n log n', 'edge case',
  'return', 'return zero', 'element', 'list', 'array', 'index', 'coins', 'amount', 'minimum',
  'line three', 'not defined', 'optimise', 'inward', 'pair', 'Python', 'hash map', 'binary search',
];

const NUMBER_WORDS: readonly string[] = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty',
];

const HAN = /\p{Script=Han}/u;

/**
 * Lowercased words with punctuation stripped, made lenient for spoken code: "O(n^2)" and
 * "big O of n squared" both become "o of n squared", "dp[i]" becomes "dp of i", digits 0-20 become
 * words, "-ise" and "-ize" spellings match, and every Han character is a word of its own.
 */
export function normaliseWords(text: string): string[] {
  let t = text.toLowerCase();
  t = t.replace(/[²]/g, '^2').replace(/\*\*\s*2/g, '^2');
  t = t.replace(/\bo\s*\(\s*([^)]*?)\s*\)/g, ' o of $1 ');
  t = t.replace(/\b([a-z])\s*\^\s*2\b/g, '$1 squared');
  t = t.replace(/\b([a-z_]+)\s*\[\s*([a-z0-9_ +-]+?)\s*\]/g, '$1 of $2');
  t = t.replace(/[’']/g, "'");
  // Everything that is not a letter, digit, Han character or a word-inner apostrophe separates words.
  t = t.replace(/[^\p{L}\p{N}']+/gu, ' ').replace(/(^|\s)'+|'+(?=\s|$)/g, ' ');
  const out: string[] = [];
  for (const raw of t.split(/\s+/)) {
    if (!raw) continue;
    // Han characters one by one; Latin runs stay whole.
    for (const piece of raw.split(/(\p{Script=Han})/u)) {
      if (!piece) continue;
      if (HAN.test(piece)) { out.push(piece); continue; }
      let w = piece;
      if (/^\d+$/.test(w) && Number(w) <= 20) w = NUMBER_WORDS[Number(w)] ?? w;
      if (w === 'okay') w = 'ok';
      if (w.length > 4) w = w.replace(/is(e|es|ed|ing)$/, 'iz$1').replace(/isation$/, 'ization');
      out.push(w);
    }
  }
  // "big o" is the same as "o".
  return out.filter((w, i) => !(w === 'big' && out[i + 1] === 'o'));
}

export type DiffOp =
  | { kind: 'same'; word: string }
  | { kind: 'sub'; ref: string; hyp: string }
  | { kind: 'ins'; hyp: string }
  | { kind: 'del'; ref: string };

/** Minimal word-level edit script from the reference to the hypothesis (Levenshtein backtrace). */
export function diffWords(ref: readonly string[], hyp: readonly string[]): DiffOp[] {
  const n = ref.length;
  const m = hyp.length;
  const d: number[][] = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  const at = (i: number, j: number): number => d[i]?.[j] ?? 0;
  for (let i = 1; i <= n; i += 1) {
    const row = d[i];
    if (!row) continue;
    for (let j = 1; j <= m; j += 1) {
      row[j] = Math.min(at(i - 1, j) + 1, at(i, j - 1) + 1, at(i - 1, j - 1) + (ref[i - 1] === hyp[j - 1] ? 0 : 1));
    }
  }
  const ops: DiffOp[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const r = ref[i - 1] ?? '';
    const h = hyp[j - 1] ?? '';
    if (i > 0 && j > 0 && r === h && at(i, j) === at(i - 1, j - 1)) { ops.push({ kind: 'same', word: r }); i -= 1; j -= 1; continue; }
    if (i > 0 && j > 0 && at(i, j) === at(i - 1, j - 1) + 1) { ops.push({ kind: 'sub', ref: r, hyp: h }); i -= 1; j -= 1; continue; }
    if (j > 0 && at(i, j) === at(i, j - 1) + 1) { ops.push({ kind: 'ins', hyp: h }); j -= 1; continue; }
    ops.push({ kind: 'del', ref: r });
    i -= 1;
  }
  return ops.reverse();
}

export interface Score {
  ops: DiffOp[];
  /** (substitutions + insertions + deletions) / reference words, rounded to 0.01. */
  wer: number;
  errors: number;
  refWords: number;
}

export function score(refText: string, hypText: string): Score {
  const ref = normaliseWords(refText);
  const ops = diffWords(ref, normaliseWords(hypText));
  const errors = ops.filter((o) => o.kind !== 'same').length;
  const wer = ref.length === 0 ? (errors === 0 ? 0 : 1) : Math.round((errors / ref.length) * 100) / 100;
  return { ops, wer, errors, refWords: ref.length };
}

export interface EngineOutcome {
  text?: string;
  ms?: number;
  error?: string;
  wer?: number | null;
  /** Extra line shown under the text (Gemini Nano's English meaning of mixed speech). */
  note?: string;
  /** Local models: true for the engine's first run after loading (includes shader compilation). */
  first?: boolean;
}

export interface SummaryRow {
  engine: string;
  /** Average WER over items with a reference that this engine answered; null when none. */
  avgWer: number | null;
  scored: number;
  /** Average latency over answers (errors excluded); null when none. */
  avgMs: number | null;
  answered: number;
  errors: number;
  /** Latency of the answer marked `first` (local models); null when none. */
  firstMs: number | null;
  /** Average latency of the answers not marked `first`; null when none. */
  laterMs: number | null;
}

/** Per engine: average WER (items with a reference) and average latency. */
export function summarise(engines: readonly string[], rows: readonly { hasRef: boolean; out: Readonly<Record<string, EngineOutcome | undefined>> }[]): SummaryRow[] {
  return engines.map((engine) => {
    let werSum = 0; let scored = 0; let msSum = 0; let answered = 0; let errors = 0;
    let firstSum = 0; let firstCount = 0; let laterSum = 0; let laterCount = 0;
    for (const row of rows) {
      const o = row.out[engine];
      if (!o) continue;
      if (o.error !== undefined) { errors += 1; continue; }
      if (o.text === undefined) continue;
      if (typeof o.ms === 'number') {
        msSum += o.ms; answered += 1;
        if (o.first) { firstSum += o.ms; firstCount += 1; } else { laterSum += o.ms; laterCount += 1; }
      }
      if (row.hasRef && typeof o.wer === 'number') { werSum += o.wer; scored += 1; }
    }
    return {
      engine,
      avgWer: scored ? Math.round((werSum / scored) * 100) / 100 : null,
      scored,
      avgMs: answered ? Math.round(msSum / answered) : null,
      answered,
      errors,
      firstMs: firstCount ? Math.round(firstSum / firstCount) : null,
      laterMs: laterCount ? Math.round(laterSum / laterCount) : null,
    };
  });
}

// ---- local models (voiceLabLocal.ts) ----------------------------------------------------------

/** The mixed Chinese-English items: Whisper must not be forced to English there. */
export function isMixedItem(item: LabItem): boolean {
  return item.ref !== null && /\p{Script=Han}/u.test(item.ref);
}

/** 16-bit PCM to the [-1, 1) floats the local models take. */
export function pcmToFloat(pcm: Int16Array): Float32Array {
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i += 1) out[i] = (pcm[i] ?? 0) / 0x8000;
  return out;
}

/**
 * Transformers.js Whisper call options: always task 'transcribe'; language 'english' except for the
 * mixed items (auto-detect, so Chinese words can come out as Chinese). A clip over 30 s (the Whisper
 * window) is chunked.
 */
export function whisperCallOptions(mixed: boolean, durationMs: number): { task: 'transcribe'; language?: string; chunk_length_s?: number; stride_length_s?: number } {
  return {
    task: 'transcribe',
    ...(mixed ? {} : { language: 'english' }),
    ...(durationMs > 29_500 ? { chunk_length_s: 30, stride_length_s: 5 } : {}),
  };
}

/** Download percentage from bytes seen so far against the expected total; null when unknown. Never 100 before ready. */
export function downloadPct(loadedBytes: number, expectedMB: number): number | null {
  if (!(expectedMB > 0) || !(loadedBytes >= 0)) return null;
  return Math.min(99, Math.floor((loadedBytes / (expectedMB * 1024 * 1024)) * 100));
}

/** "首次 X ms / 之后 Y ms", or the one that exists. */
export function latencyLabel(row: { avgMs: number | null; firstMs: number | null; laterMs: number | null }, local: boolean): string {
  if (local && row.firstMs !== null && row.laterMs !== null) return `首次 ${row.firstMs} ms / 之后 ${row.laterMs} ms`;
  if (local && row.firstMs !== null) return `首次 ${row.firstMs} ms`;
  return row.avgMs === null ? '—' : `${row.avgMs} ms`;
}
