// finalReport (cloud, strong model): scores and English coaching from the whole session. The
// prompt is built from the ReportInput and nothing else: that object is exactly what the user
// saw and confirmed before the upload.

import { DIMENSIONS } from '@/contracts';
import type { Dimension, DimensionScore, ReportInput, SayItBetter, TaskIO } from '@/contracts';
import { mmss } from '@/shared/format';
import { BadOutputError, enumValue, extractObject, finiteNumber, list, looseText, record, text } from '../json';
import { CLOUD_TOKEN_CAP, clipEnd, clipMiddle, packCode, sections } from '../packer';
import { arr, int, obj, oneOf, str } from '../schema';
import { mentionsAccent, sentences, squash } from '../text';
import type { TaskSpec } from './types';

type Out = TaskIO['finalReport']['out'];

const MAX_REWRITES = 5;
/** "No particular moment" in the model's output. */
const NO_TIME = -1;

const SYSTEM = `You are an experienced coding interviewer writing feedback after a mock interview with a non-native English speaker. You get the problem, the transcript with times in seconds, the interviewer's checklist, the candidate's code versions with hidden-test results, and their self-assessment.

Score five dimensions from 1 to 4. 2 is the pass mark, 4 is rare.
- clarify: asked about constraints and inputs, confirmed the task with an example, before coding.
- solve: reached a working approach, improved it when it was not optimal, stated time and space complexity. Every hint used lowers this.
- code: correct (see the hidden-test results), clean, and consistent with the approach they described.
- verify: traced an example by hand or ran the code, covered edge cases, found and fixed their own bugs.
- communicate: kept thinking aloud, signposted steps, checked in with the interviewer. Judge clarity of communication only, never the level of English.

Scoring rules:
- Something the candidate did unprompted (checklist "by candidate") counts for more than the same thing done only after the interviewer asked.
- Each score needs one sentence of evidence about what actually happened, and "atSec": the time in seconds of the transcript line that shows it, or -1.
- Be specific and honest. Do not praise what did not happen.

English coaching is separate and never affects a score.
- "sayItBetter": up to 5 of the most useful rewrites. "said" must be copied exactly from a candidate line of the transcript, "better" is how a fluent engineer would say it, "why" is two to four words.
- Never mention accent or pronunciation anywhere.
- "nativeWalkthrough": 4 to 7 sentences showing how a fluent speaker would explain this candidate's final solution out loud.
- "summary": one or two sentences overall. "nextTime": one concrete thing to do in the next interview.

Reply with JSON only:
{"scores":[{"dimension":"clarify","score":3,"evidence":"...","atSec":65}, ...all five...],"summary":"...","sayItBetter":[{"said":"...","better":"...","why":"..."}],"nativeWalkthrough":"...","nextTime":"..."}`;

const SCHEMA = obj({
  scores: arr(obj({ dimension: oneOf(DIMENSIONS), score: int(), evidence: str(), atSec: int() })),
  summary: str(),
  sayItBetter: arr(obj({ said: str(), better: str(), why: str() })),
  nativeWalkthrough: str(),
  nextTime: str(),
});

function renderTranscript(input: ReportInput): string {
  const lines = input.transcript.map((line) => `[${line.t}s ${mmss(line.t)}] ${line.who === 'you' ? 'Candidate' : 'Interviewer'}: ${line.text}`);
  // A 45-minute session fits easily; the cap only bounds a pathological one.
  return clipMiddle(lines.join('\n'), CLOUD_TOKEN_CAP * 2);
}

function renderInput(input: ReportInput): string {
  const checklist = input.checklist
    .map(({ item, state }) => (state ? `${item}: covered at ${state.at}s, by ${state.by} (${state.detail})` : `${item}: not covered`))
    .join('\n');
  const solutions = input.solutions
    .map((s) => {
      const result = `${s.passed}/${s.total} hidden tests${s.tooSlow ? ', too slow on the large input' : ''}${s.firstFail ? `, first failure: ${s.firstFail}` : ''}`;
      return `Version ${s.version} at ${s.atSec}s: ${result}\n\`\`\`python\n${packCode(s.code, 1500)}\n\`\`\``;
    })
    .join('\n\n');
  const tips = input.tips.map((t) => `- said "${clipEnd(t.said, 200)}" -> "${clipEnd(t.better, 200)}"`).join('\n');
  const style = `${input.style.format} format, ${input.style.strictness} interviewer, running code ${input.style.allowRun ? 'allowed' : 'not allowed'}`;
  return sections(
    `Problem: ${input.problem.title}\n${clipEnd(input.problem.statement, 4000)}`,
    `Session: ${mmss(input.durationSec)} long (${input.durationSec}s), ${style}, hints used: ${input.hintsUsed}`,
    `Checklist:\n${checklist || '(empty)'}`,
    `Code versions:\n${solutions || '(the candidate never said they were done)'}`,
    `Transcript:\n${renderTranscript(input) || '(nothing was said)'}`,
    tips && `English tips already shown during the session:\n${tips}`,
    `Self-assessment: ${input.selfAssessment ? `"${clipEnd(input.selfAssessment, 1200)}"` : '(none)'}`,
  );
}

/** Drops sentences about accent or pronunciation; throws when nothing is left. */
function withoutAccent(value: string, what: string): string {
  if (!mentionsAccent(value)) return value;
  const kept = sentences(value).filter((s) => !mentionsAccent(s)).join(' ');
  if (!kept) throw new BadOutputError(`${what} is only about accent`);
  return kept;
}

/** The transcript time nearest to what the model named, so the report can link to a real line. */
function snapTime(atSec: number, input: ReportInput): number | null {
  if (!Number.isFinite(atSec) || atSec <= NO_TIME || input.transcript.length === 0) return null;
  let best = input.transcript[0]?.t ?? 0;
  for (const line of input.transcript) if (Math.abs(line.t - atSec) < Math.abs(best - atSec)) best = line.t;
  return best;
}

function parseScores(raw: unknown, input: ReportInput): DimensionScore[] {
  const byDimension = new Map<Dimension, DimensionScore>();
  for (const entry of list(raw)) {
    const row = record(entry, 'score');
    const dimension = enumValue(row.dimension, DIMENSIONS, 'dimension');
    if (byDimension.has(dimension)) continue;
    const score = Math.min(4, Math.max(1, Math.round(finiteNumber(row.score, `${dimension} score`)))) as DimensionScore['score'];
    const evidence = withoutAccent(text(row.evidence, `${dimension} evidence`), `${dimension} evidence`);
    const at = typeof row.atSec === 'number' ? row.atSec : Number(row.atSec);
    byDimension.set(dimension, { dimension, score, evidence, atSec: snapTime(at, input) });
  }
  // All five, each exactly once, in the order the report shows them.
  const scores: DimensionScore[] = [];
  for (const dimension of DIMENSIONS) {
    const row = byDimension.get(dimension);
    if (!row) throw new BadOutputError(`scores are missing ${dimension}`);
    scores.push(row);
  }
  return scores;
}

function parseRewrites(raw: unknown, input: ReportInput): SayItBetter[] {
  // Only things the candidate really said may be quoted back at them.
  const spoken = squash([
    ...input.transcript.filter((line) => line.who === 'you').map((line) => line.text),
    ...input.tips.map((tip) => tip.said),
    input.selfAssessment ?? '',
  ].join(' | '));
  const out: SayItBetter[] = [];
  for (const entry of list(raw)) {
    if (typeof entry !== 'object' || entry === null) continue;
    const row = entry as Record<string, unknown>;
    const said = looseText(row.said);
    const better = looseText(row.better);
    const why = looseText(row.why);
    if (!said || !better || squash(said) === squash(better)) continue;
    if (!spoken.includes(squash(said)) || mentionsAccent(better)) continue;
    out.push({ said, better, why: why && !mentionsAccent(why) ? why : null });
    if (out.length === MAX_REWRITES) break;
  }
  return out;
}

export const finalReport: TaskSpec<'finalReport'> = {
  name: 'finalReport',
  system: SYSTEM,
  schema: SCHEMA,
  buildPrompt: renderInput,

  parse(raw, input): Out {
    const out = extractObject(raw);
    return {
      scores: parseScores(out.scores, input),
      summary: withoutAccent(text(out.summary, 'summary'), 'summary'),
      sayItBetter: parseRewrites(out.sayItBetter, input),
      nativeWalkthrough: withoutAccent(text(out.nativeWalkthrough, 'nativeWalkthrough'), 'nativeWalkthrough'),
      nextTime: withoutAccent(text(out.nextTime, 'nextTime'), 'nextTime'),
    };
  },
};
