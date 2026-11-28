// Recording a policy decision (split out of effects.ts in wave 8): the checklist, the tag on the
// candidate's line, the self-assessment and the system note.

import type { Checklist } from '@/contracts';
import type { SessionCore } from './core';
import type { Step } from './types';

function sameChecklist(a: Checklist, b: Checklist): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function createRecord(core: SessionCore): (step: Step) => void {
  const { memory, store, policy } = core;
  /** Turns already in the self-assessment: one asked about again with Ask is not added twice. */
  const assessed = new Set<string>();

  return function record({ decision, event, origin }: Step): void {
    const checklist: Checklist = { ...memory.checklist, ...policy.view().checklist };
    for (const check of decision.checks) checklist[check.item] = check.state;
    const changed = !sameChecklist(checklist, memory.checklist);
    if (changed) memory.checklist = checklist;
    if (decision.move !== 'silent') memory.moves.push({ t: core.nowSec(), move: decision.move });

    // A silent tick, keystroke, floor change or end of a line must not wipe the last interesting
    // move from the demo panel.
    const background = event.kind === 'tick' || event.kind === 'codeChanged' || event.kind === 'floor' || event.kind === 'spoken';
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

    if (origin.lineId !== null && decision.tag !== null) core.patchLine(origin.lineId, { tag: decision.tag });

    if (event.kind === 'turn' && decision.tag === 'self-assessment' && !assessed.has(event.turn.id)) {
      assessed.add(event.turn.id);
      const said = event.turn.text;
      memory.selfAssessment = memory.selfAssessment === null ? said : `${memory.selfAssessment} ${said}`;
    }

    if (decision.note !== null && decision.note.trim() !== '') core.addLine({ who: 'system', text: decision.note });
  };
}
