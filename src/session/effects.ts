// Carrying out a policy decision: the checklist, the tag on the candidate's line, the system
// note, the interviewer's line (reworded on-device on the iteration-1 path; v0.3: through the outbox) and the effects the policy asked for.

import type { AiSource, Decision } from '@/contracts';
import { DEFLECTION, addsTechnique, avoidTerms, clarificationFacts, guardTerms, safeAnswer } from './clarify';
import type { CodeWork } from './codeWork';
import type { SessionCore } from './core';
import { quotesCandidate } from './echo';
import { createRecord } from './effectsRecord';
import { acceptableRewording, interviewerWords, quotesProgramError, sayAgain } from './effectsText';
import { followOn, str } from './types';
import type { Origin, Ports, Step } from './types';
import { decisionLine, plainLine } from './effectsLines';
import type { Outbox, OutLine, Outcome } from './outbox';
import type { Voice } from './voice';

/** How long a rewording may take before the prewritten line is used instead. */
export const REPHRASE_BUDGET_MS = 1200;

const FALLBACK_ANSWER = "That's up to you. Tell me what you'd assume.";
/** v0.3: the last-resort clarification line (the same words as the AI layer's rule). */
const FALLBACK_ANSWER_V3 = "I'd take the simplest reading. What would you assume?";
/** A line that answers nothing: "Sure." before it would sound like a yes (wave 6, decision 5). */
const deflects = (text: string): boolean => text === FALLBACK_ANSWER_V3 || text === DEFLECTION || /\bwhat would you assume\?$/i.test(text);
const VERBAL_ONLY = 'No need to code it, just talk me through it.';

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
  /**
   * v0.3: lines go out through the outbox (floor rules, 'spoken' events) instead of being spoken
   * inside the queue job; no rewording models; the judge runs in the background.
   */
  outbox?: Outbox;
  /** Lead mode, effect 'act': ask the model interviewer about decision.act (it dispatches 'acted'). */
  act?(step: Step): void;
}

export { acceptableRewording, quotesProgramError } from './effectsText';

export function createEffects(core: SessionCore, deps: EffectsDeps): Effects {
  const { memory, problem, store, policy } = core;
  const { voice, code, ports, outbox } = deps;
  const record = createRecord(core, { voice, silenceTip: deps.silenceTip });
  const facts = clarificationFacts(problem);
  const avoid = avoidTerms(problem);
  /** What no interviewer line may name unless its prewritten version does. */
  const guarded = guardTerms(problem);
  /** Interviewer lines the cloud voice must never be given (see quotesProgramError, quotesThem). */
  const localVoiceOnly = new Set<string>();
  const ownWords = interviewerWords(problem);

  /**
   * True when a model-written line quotes what the candidate said or wrote. Outside cloud mode
   * such a line is read by the device voice: their words and code do not go to the cloud voice.
   */
  function quotesThem(text: string, canonical: string): boolean {
    if (core.deps.cloudMode === true) return false;
    const view = store.get();
    const said = view.lines.filter((l) => l.who === 'you').map((l) => l.text);
    return quotesCandidate(text, { said, code: view.code, known: `${canonical}\n${ownWords}` });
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
      // "Keep its meaning and add no hint": a rewording that names a technique the line did not.
      if (addsTechnique(text, canonical, guarded)) return bank;
      // A rule that hands the prewritten line back did not write anything: it is still a bank line.
      if (result.source === 'rule' && text === canonical.trim()) return bank;
      return { text, source: result.source, latencyMs: result.latencyMs };
    } finally {
      done();
    }
  }

  async function sayLine({ decision, origin, event }: Step, canonical: string): Promise<void> {
    // Reword while waiting for the candidate to finish their sentence, not after.
    const [worded] = await Promise.all([reword(decision, canonical), voice.waitForQuiet(origin.quietMs)]);
    if (!core.live()) return;
    const hintLevel = decision.move === 'hint' ? decision.hintLevel : null;
    const line = core.addLine({
      who: 'interviewer', text: worded.text, source: worded.source, latencyMs: worded.latencyMs, hintLevel,
    });
    if (decision.move === 'hint') {
      store.update((view) => ({ ...view, hints: { ...view.hints, lastText: worded.text } }));
    }
    const localOnly = quotesProgramError(event, worded.text)
      || (worded.source !== 'bank' && quotesThem(worded.text, canonical));
    if (localOnly) localVoiceOnly.add(line.id);
    // The opening carries the problem: the candidate hears all of it, whatever the microphone picks up.
    await voice.speak(worded.text, { localOnly, protect: decision.move === 'opening' });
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
    await voice.speak(last.text, { rate, localOnly: localVoiceOnly.has(last.id) });
  }

  async function answer({ origin }: Step): Promise<void> {
    const question = origin.text;
    if (question === null) return;
    if (origin.lineId !== null) memory.answeredLineIds.add(origin.lineId);
    const done = core.thinking();
    let worded: Worded = { text: outbox ? FALLBACK_ANSWER_V3 : FALLBACK_ANSWER, source: 'bank', latencyMs: null };
    try {
      const result = await core.ask('answerClarification', {
        question,
        recent: core.recent(origin.lineId ?? undefined),
        statement: problem.statement,
        examples: problem.examples.map((e) => `${e.input} → ${e.output}`),
        facts,
        avoid,
        secLeft: core.secLeft(),
      }, outbox ? { run: { ruleOnly: true } } : {});
      const text = str(result?.value?.answer);
      if (result && text !== '') {
        // The AI layer deflects "should I use …" questions itself. This is the same rule again on
        // the way out: an answer that names a technique, or gives a verdict on the candidate's
        // idea, is never shown or spoken. And the interviewer never says "wrong", whoever wrote
        // the sentence: then the safe line is used instead.
        const leaks = safeAnswer(question, text, problem, guarded) === null;
        if (leaks) worded = { text: DEFLECTION, source: 'bank', latencyMs: null };
        else if (!/\bwrong\b/i.test(text)) worded = { text, source: result.source, latencyMs: result.latencyMs };
      }
    } finally {
      done();
    }
    if (outbox) {
      // v0.3 never says the same line twice (acceptance 17). One voice reads the whole interview:
      // voice.ts alone decides what the cloud voice may read (decision 1).
      const said = sayAgain(worded.text, store.get().lines.filter((l) => l.who === 'interviewer').map((l) => l.text), deflects(worded.text));
      void out({ ...plainLine('answer', said), source: worded.source, latencyMs: worded.latencyMs });
      return;
    }
    const localOnly = worded.source !== 'bank' && quotesThem(worded.text, '');
    await voice.waitForQuiet(origin.quietMs);
    if (!core.live()) return;
    const line = core.addLine({ who: 'interviewer', text: worded.text, source: worded.source, latencyMs: worded.latencyMs });
    if (localOnly) localVoiceOnly.add(line.id);
    await voice.speak(worded.text, { localOnly });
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

    if (outbox) {
      // Lead (retest 2 replay): an older follow-up line still waiting for the floor is replaced by
      // this one (the policy carried the follow-up into a reply), so the candidate never hears two.
      outbox.withdraw('followUp');
      memory.followUpsAsked.push(index);
      const outcome = out({ ...plainLine('followUp', text), source, latencyMs });
      pendingOut.push(outcome);
      void outcome.then((how) => {
        // A line never said was never asked: the report lists only follow-ups the candidate heard.
        if (how === 'dropped') {
          const at = memory.followUpsAsked.lastIndexOf(index);
          if (at >= 0) memory.followUpsAsked.splice(at, 1);
        }
        if (how !== 'dropped' && core.live()) ports.enqueue(() => ({ kind: 'followUpAsked', at: core.eventAt(), index }), followOn(origin));
      });
      return;
    }
    await voice.waitForQuiet(origin.quietMs);
    if (!core.live()) return;
    core.addLine({ who: 'interviewer', text, source, latencyMs });
    memory.followUpsAsked.push(index);
    await voice.speak(text);
    if (!core.live()) return;
    await ports.dispatch({ kind: 'followUpAsked', at: core.eventAt(), index }, followOn(origin));
  }

  /** v0.3: a line through the outbox. */
  function out(line: OutLine): Promise<Outcome> {
    if (!outbox) return Promise.resolve('dropped');
    return outbox.push(line);
  }

  /** Lines of the decision being carried out (v0.3), so 'finish' can wait for them. */
  let pendingOut: Promise<Outcome>[] = [];

  async function carryOutV3(step: Step): Promise<void> {
    const { decision, origin } = step;
    const effects = decision.effects;
    pendingOut = [];
    if (effects.includes('review')) code.review();
    const say = decision.say?.trim() ?? '';
    if (decision.move === 'repeat') {
      const last = store.get().lines.findLast((l) => l.who === 'interviewer');
      const rate = decision.replayRate ?? 1;
      if (last) {
        core.addLine({ who: 'system', text: describeRate(rate) });
        pendingOut.push(out({ ...plainLine('repeat', last.text), rate, replay: true }));
      }
    } else if (say !== '' && !effects.includes('pickFollowUp')) {
      const line = decisionLine(step, say, core.deps.routing().floor.danglingMs);
      pendingOut.push(out(effects.includes('finish') ? { ...line, closing: true } : line));
    }
    for (const effect of effects) {
      if (!core.live()) return;
      // The hidden tests run in the background: the 'judged' event waits for any turn in flight.
      if (effect === 'judge') void code.judge(origin);
      else if (effect === 'answerQuestion') await answer(step);
      else if (effect === 'pickFollowUp') await followUp(decision, origin);
      else if (effect === 'act') deps.act?.(step);
    }
    if (effects.includes('finish') && core.live()) {
      // Never awaited inside the queue job: a turn that opens before the line plays would hold the
      // queue, and the line would wait for that turn's dispatch behind it, for ever.
      void Promise.all(pendingOut).then(() => { if (core.live()) deps.finish(); });
    }
  }

  async function carryOut(step: Step): Promise<void> {
    const { decision, origin } = step;
    record(step);
    if (outbox) {
      await carryOutV3(step);
      return;
    }
    const effects = decision.effects;
    // The cloud review starts first so it runs while the interviewer is talking.
    if (effects.includes('review')) code.review();

    const say = decision.say?.trim() ?? '';
    if (decision.move === 'repeat') await replayLast(decision.replayRate ?? 1, origin);
    else if (say !== '' && !effects.includes('pickFollowUp')) await sayLine(step, say);

    for (const effect of effects) {
      if (!core.live()) return;
      if (effect === 'judge') await code.judge(origin);
      else if (effect === 'answerQuestion') await answer(step);
      else if (effect === 'pickFollowUp') await followUp(decision, origin);
    }
    if (effects.includes('finish') && core.live()) deps.finish();
  }

  function replay(lineId: string, rate: number): void {
    // v0.3 too: the Replay buttons are the candidate's own action, played at once.
    const line = store.get().lines.find((l) => l.id === lineId && l.who === 'interviewer');
    if (!line || !core.live()) return;
    // A rate that is not a sensible number plays at normal speed.
    const safeRate = Number.isFinite(rate) && rate > 0 ? Math.min(2, Math.max(0.5, rate)) : 1;
    // The candidate asked for it: a cough or a breath must not stop it (wave 8, decision 5, review
    // m1). Their words still do.
    void voice.speak(line.text, { rate: safeRate, localOnly: localVoiceOnly.has(line.id), wordsOnly: true });
  }

  return { carryOut, replay };
}
