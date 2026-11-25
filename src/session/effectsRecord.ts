// Recording a policy decision (split out of effects.ts in wave 8): the checklist, the tag on the
// candidate's line, the self-assessment, the system note and the ending lines' prefetch.

import type { Checklist, TranscriptLine, UtteranceCategory } from '@/contracts';
import type { SessionCore } from './core';
import { endingLines } from './prefetch';
import type { Step } from './types';
import type { Voice } from './voice';

/** Used only if the policy sends no tag for an utterance. */
const CATEGORY_TAGS: Record<UtteranceCategory, string> = {
  question: 'question', approach: 'approach', complexity: 'complexity', edgeCase: 'edge case',
  tracing: 'tracing', startCoding: 'starting to code', thinking: 'thinking aloud', done: 'done coding',
  stuck: 'stuck', repeat: 'repeat request', slower: 'repeat request', timeAsk: 'question',
  howToSay: 'English help', answer: 'answer', smallTalk: 'small talk', unsure: 'not sure it was a question',
  // v0.3 layer-1 categories (the policy normally sends its own tags).
  codeQuestion: 'question about the code', checkIdea: 'checking an idea', clarifyLast: 'asked what I meant', willRun: 'about to run it',
};

function sameChecklist(a: Checklist, b: Checklist): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function createRecord(core: SessionCore, deps: { voice: Voice; silenceTip(seconds: number): void }): (step: Step) => void {
  const { memory, store, policy } = core;
  const { voice } = deps;

  return function record({ decision, event, origin, before }: Step): void {
    const checklist: Checklist = { ...memory.checklist, ...policy.view().checklist };
    for (const check of decision.checks) checklist[check.item] = check.state;
    const changed = !sameChecklist(checklist, memory.checklist);
    if (changed) memory.checklist = checklist;
    if (decision.move !== 'silent') memory.moves.push({ t: core.nowSec(), move: decision.move });

    // A silent tick or keystroke must not wipe the last interesting move from the demo panel.
    const background = event.kind === 'tick' || event.kind === 'codeChanged';
    const lastMove = decision.move === 'silent' && background ? store.get().debug.lastMove : decision.move;
    // From the self-assessment onwards the interview is wrapping up, and it never goes back.
    const phase = policy.view().phase;
    const wrapping = phase === 'wrapUp' || phase === 'ended' || decision.move === 'selfAssess' || decision.move === 'wrapUp';
    store.update((view) => {
      const hintsSame = view.hints.used === memory.checklist.hintsUsed;
      const wrapUp = view.wrapUp || wrapping;
      if (!changed && hintsSame && view.debug.lastMove === lastMove && view.wrapUp === wrapUp) return view;
      return {
        ...view,
        wrapUp,
        hints: hintsSame ? view.hints : { ...view.hints, used: memory.checklist.hintsUsed },
        debug: { ...view.debug, checklist: memory.checklist, lastMove },
      };
    });

    // Once the end is in sight, have the cloud voice fetch the ending lines. (Not when this very
    // decision ends the interview: its own line is spoken right now.)
    const passedAll = event.kind === 'judged' && event.result?.allPassed === true;
    if ((wrapping || passedAll) && phase !== 'ended' && !decision.effects.includes('finish')) {
      voice.prefetch(endingLines(wrapping));
    }

    if (origin.lineId !== null) {
      const patch: Partial<TranscriptLine> = { askChip: decision.askChip };
      if (decision.tag !== null) patch.tag = decision.tag;
      else if (event.kind === 'utterance') patch.tag = CATEGORY_TAGS[event.info.category];
      else if (event.kind === 'turn') patch.tag = CATEGORY_TAGS[event.turn.info.category];
      else if (event.kind === 'ask') patch.tag = CATEGORY_TAGS.question;
      core.patchLine(origin.lineId, patch);
    }

    // The policy's tag says what the utterance was taken as; what was pending is only the fallback
    // (a "could you repeat that?" while the question is pending is not the self-assessment).
    const selfAssessed = decision.tag === 'self-assessment' || (decision.tag === null && before.pending === 'selfAssess');
    const saidText = event.kind === 'utterance' ? event.info.text : event.kind === 'turn' ? event.turn.text : null;
    if (saidText !== null && selfAssessed) {
      memory.selfAssessment = memory.selfAssessment === null ? saidText : `${memory.selfAssessment} ${saidText}`;
    }

    const silentCheckIn = decision.move === 'checkIn' && event.kind === 'tick';
    const stuckAfterSec = core.deps.routing().interviewer.stuckAfterSec;
    if (decision.note !== null && decision.note.trim() !== '') {
      core.addLine({ who: 'system', text: decision.note });
    } else if (silentCheckIn) {
      core.addLine({ who: 'system', text: `No talking or typing for ${stuckAfterSec} seconds` });
    }
    if (silentCheckIn) deps.silenceTip(stuckAfterSec);
  };
}
