// Carrying out a policy decision: the checklist, the tag on the candidate's line, the system
// note, the interviewer's line (optionally reworded on-device) and the effects the policy asked for.

import type { AiSource, Checklist, Decision, TranscriptLine, UtteranceCategory } from '@/contracts';
import type { CodeWork } from './codeWork';
import type { SessionCore } from './core';
import { followOn, str } from './types';
import type { Origin, Ports, Step } from './types';
import type { Voice } from './voice';

/** How long a rewording may take before the prewritten line is used instead. */
export const REPHRASE_BUDGET_MS = 1200;

const FALLBACK_ANSWER = "That's up to you. Tell me what you'd assume.";
const VERBAL_ONLY = 'No need to code it, just talk me through it.';

/** Used only if the policy sends no tag for an utterance. */
const CATEGORY_TAGS: Record<UtteranceCategory, string> = {
  question: 'question', approach: 'approach', complexity: 'complexity', edgeCase: 'edge case',
  tracing: 'tracing', startCoding: 'starting to code', thinking: 'thinking aloud', done: 'done coding',
  stuck: 'stuck', repeat: 'repeat request', slower: 'repeat request', timeAsk: 'question',
  howToSay: 'English help', answer: 'answer', smallTalk: 'small talk', unsure: 'not sure it was a question',
};

interface Worded {
  text: string;
  source: AiSource | 'bank';
  latencyMs: number | null;
}

export interface Effects {
  carryOut(step: Step): Promise<void>;
  /** Replays an interviewer line (the Replay / Slower buttons). */
  replay(lineId: string, rate: number): void;
}

export interface EffectsDeps {
  voice: Voice;
  code: CodeWork;
  ports: Ports;
  /** Ends the interview and starts the report flow. */
  finish(): void;
  /** The quiet coach card that goes with a check-in after a long silence. */
  silenceTip(seconds: number): void;
}

function sameChecklist(a: Checklist, b: Checklist): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * A rewording is only used when it is safe: not empty, not much longer than the line it replaces,
 * and without the word the interviewer never says. Anything else falls back to the canonical line.
 */
export function acceptableRewording(text: string, canonical: string): boolean {
  const t = text.trim();
  if (t === '') return false;
  if (t.length > canonical.length * 2 + 60) return false;
  if (/\bwrong\b/i.test(t) && !/\bwrong\b/i.test(canonical)) return false;
  return true;
}

export function createEffects(core: SessionCore, deps: EffectsDeps): Effects {
  const { memory, problem, store, policy } = core;
  const { voice, code, ports } = deps;

  function record({ decision, event, origin, before }: Step): void {
    const checklist: Checklist = { ...memory.checklist, ...policy.view().checklist };
    for (const check of decision.checks) checklist[check.item] = check.state;
    const changed = !sameChecklist(checklist, memory.checklist);
    if (changed) memory.checklist = checklist;
    if (decision.move !== 'silent') memory.moves.push({ t: core.nowSec(), move: decision.move });

    // A silent tick or keystroke must not wipe the last interesting move from the demo panel.
    const background = event.kind === 'tick' || event.kind === 'codeChanged';
    const lastMove = decision.move === 'silent' && background ? store.get().debug.lastMove : decision.move;
    store.update((view) => {
      const hintsSame = view.hints.used === memory.checklist.hintsUsed;
      if (!changed && hintsSame && view.debug.lastMove === lastMove) return view;
      return {
        ...view,
        hints: hintsSame ? view.hints : { ...view.hints, used: memory.checklist.hintsUsed },
        debug: { ...view.debug, checklist: memory.checklist, lastMove },
      };
    });

    if (origin.lineId !== null) {
      const patch: Partial<TranscriptLine> = { askChip: decision.askChip };
      if (decision.tag !== null) patch.tag = decision.tag;
      else if (event.kind === 'utterance') patch.tag = CATEGORY_TAGS[event.info.category];
      else if (event.kind === 'ask') patch.tag = CATEGORY_TAGS.question;
      core.patchLine(origin.lineId, patch);
    }

    // The policy's tag says what the utterance was taken as; what was pending is only the fallback
    // (a "could you repeat that?" while the question is pending is not the self-assessment).
    const selfAssessed = decision.tag === 'self-assessment' || (decision.tag === null && before.pending === 'selfAssess');
    if (event.kind === 'utterance' && selfAssessed) {
      memory.selfAssessment = memory.selfAssessment === null
        ? event.info.text
        : `${memory.selfAssessment} ${event.info.text}`;
    }

    const silentCheckIn = decision.move === 'checkIn' && event.kind === 'tick';
    const stuckAfterSec = core.deps.routing().interviewer.stuckAfterSec;
    if (decision.note !== null && decision.note.trim() !== '') {
      core.addLine({ who: 'system', text: decision.note });
    } else if (silentCheckIn) {
      core.addLine({ who: 'system', text: `No talking or typing for ${stuckAfterSec} seconds` });
    }
    if (silentCheckIn) deps.silenceTip(stuckAfterSec);
  }

  async function reword(decision: Decision, canonical: string): Promise<Worded> {
    const bank: Worded = { text: canonical, source: 'bank', latencyMs: null };
    if (decision.rephrase === 'none') return bank;
    const done = core.thinking();
    try {
      const recent = core.recent();
      const result = decision.rephrase === 'hint'
        ? await core.ask('pickHint', {
          level: decision.hintLevel ?? 1, rung: canonical, recent, code: store.get().code.trim(),
        }, { capMs: REPHRASE_BUDGET_MS })
        : await core.ask('interviewerReply', {
          move: decision.move, canonical, recent, strictness: store.get().style.strictness,
        }, { capMs: REPHRASE_BUDGET_MS });
      if (!result) return bank;
      const text = str(result.value?.text);
      if (!acceptableRewording(text, canonical)) return bank;
      // A rule that hands the prewritten line back did not write anything: it is still a bank line.
      if (result.source === 'rule' && text === canonical.trim()) return bank;
      return { text, source: result.source, latencyMs: result.latencyMs };
    } finally {
      done();
    }
  }

  async function sayLine(decision: Decision, canonical: string, origin: Origin): Promise<void> {
    // Reword while waiting for the candidate to finish their sentence, not after.
    const [worded] = await Promise.all([reword(decision, canonical), voice.waitForQuiet(origin.quietMs)]);
    if (!core.live()) return;
    const hintLevel = decision.move === 'hint' ? decision.hintLevel : null;
    core.addLine({
      who: 'interviewer', text: worded.text, source: worded.source, latencyMs: worded.latencyMs, hintLevel,
    });
    if (decision.move === 'hint') {
      store.update((view) => ({ ...view, hints: { ...view.hints, lastText: worded.text } }));
    }
    await voice.speak(worded.text);
  }

  function describeRate(rate: number): string {
    return rate === 1 ? 'Replaying the last line' : `Replaying at ${rate}× speed`;
  }

  async function replayLast(rate: number, origin: Origin): Promise<void> {
    const last = store.get().lines.findLast((l) => l.who === 'interviewer');
    if (!last) return;
    await voice.waitForQuiet(origin.quietMs);
    if (!core.live()) return;
    core.addLine({ who: 'system', text: describeRate(rate) });
    await voice.speak(last.text, { rate });
  }

  async function answer({ origin }: Step): Promise<void> {
    const question = origin.text;
    if (question === null) return;
    if (origin.lineId !== null) memory.answeredLineIds.add(origin.lineId);
    const done = core.thinking();
    let worded: Worded = { text: FALLBACK_ANSWER, source: 'bank', latencyMs: null };
    try {
      const result = await core.ask('answerClarification', {
        question,
        recent: core.recent(origin.lineId ?? undefined),
        statement: problem.statement,
        examples: problem.examples.map((e) => `${e.input} → ${e.output}`),
        facts: problem.hidden.constraints.map((c) => c.fact),
        secLeft: core.secLeft(),
      });
      const text = str(result?.value?.answer);
      if (result && text !== '') worded = { text, source: result.source, latencyMs: result.latencyMs };
    } finally {
      done();
    }
    await voice.waitForQuiet(origin.quietMs);
    if (!core.live()) return;
    core.addLine({ who: 'interviewer', text: worded.text, source: worded.source, latencyMs: worded.latencyMs });
    await voice.speak(worded.text);
  }

  function sessionSummary(): string {
    const view = policy.view();
    const last = memory.versions[memory.versions.length - 1];
    const parts = [
      view.approach ? `approach: ${view.approach.quality}` : 'no approach stated',
      `hints used: ${memory.checklist.hintsUsed}`,
      last ? `latest version passed ${last.passed} of ${last.total} hidden tests${last.tooSlow ? ' but was slow' : ''}` : 'no finished version',
      `follow-ups asked: ${memory.followUpsAsked.length}`,
    ];
    return parts.join('; ');
  }

  async function followUp(decision: Decision, origin: Origin): Promise<void> {
    const all = problem.hidden.followUps;
    const candidates = (decision.followUp?.candidates ?? []).filter((i) => all[i] !== undefined);
    const first = candidates[0];
    if (first === undefined) return;

    let index = first;
    let source: AiSource | 'bank' = 'bank';
    let latencyMs: number | null = null;
    if (candidates.length > 1) {
      const done = core.thinking();
      try {
        const result = await core.ask('pickFollowUp', {
          followUps: candidates.map((i) => ({ index: i, kind: all[i]?.kind ?? '', ask: all[i]?.ask ?? '' })),
          secLeft: core.secLeft(),
          summary: sessionSummary(),
        });
        const picked: unknown = result?.value?.index;
        if (result && typeof picked === 'number' && candidates.includes(picked)) {
          index = picked;
          if (result.source !== 'rule') {
            source = result.source;
            latencyMs = result.latencyMs;
          }
        }
      } finally {
        done();
      }
    }
    const chosen = all[index];
    if (!chosen) return;

    // When the lead-in is the cloud review's own praise, those words came from the cloud.
    const leadIn = decision.say?.trim() ?? '';
    const lastVersion = memory.versions[memory.versions.length - 1];
    const review = lastVersion ? memory.reviews.get(lastVersion.version) : null;
    const praise = review && review.source === 'cloud' ? str(review.value?.praise).replace(/[\s.!?]+$/, '') : '';
    if (praise.length > 2 && leadIn.toLowerCase().startsWith(praise.toLowerCase())) {
      source = 'cloud';
      latencyMs = review?.latencyMs ?? null;
    }
    const verbalOnly = decision.followUp?.verbalOnly === true && !/\bcode\b/i.test(leadIn);
    const text = [leadIn, chosen.ask.trim(), verbalOnly ? VERBAL_ONLY : ''].filter(Boolean).join(' ');

    await voice.waitForQuiet(origin.quietMs);
    if (!core.live()) return;
    core.addLine({ who: 'interviewer', text, source, latencyMs });
    memory.followUpsAsked.push(index);
    await voice.speak(text);
    if (!core.live()) return;
    await ports.dispatch({ kind: 'followUpAsked', at: core.eventAt(), index }, followOn(origin));
  }

  async function carryOut(step: Step): Promise<void> {
    const { decision, origin } = step;
    record(step);
    const effects = decision.effects;
    // The cloud review starts first so it runs while the interviewer is talking.
    if (effects.includes('review')) code.review();

    const say = decision.say?.trim() ?? '';
    if (decision.move === 'repeat') await replayLast(decision.replayRate ?? 1, origin);
    else if (say !== '' && !effects.includes('pickFollowUp')) await sayLine(decision, say, origin);

    for (const effect of effects) {
      if (!core.live()) return;
      if (effect === 'judge') await code.judge(origin);
      else if (effect === 'answerQuestion') await answer(step);
      else if (effect === 'pickFollowUp') await followUp(decision, origin);
    }
    if (effects.includes('finish') && core.live()) deps.finish();
  }

  function replay(lineId: string, rate: number): void {
    const line = store.get().lines.find((l) => l.id === lineId && l.who === 'interviewer');
    if (!line || !core.live()) return;
    void voice.speak(line.text, { rate });
  }

  return { carryOut, replay };
}
