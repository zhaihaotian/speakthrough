// Small internal types shared by the pipeline and the effects.

import type { Decision, PolicyEvent, PolicyView } from '@/contracts';
import { QUIET_MS } from './core';

/** Where a policy event came from, as far as carrying out its decision is concerned. */
export interface Origin {
  /** The candidate line that caused the event: it gets the decision's tag and chip. */
  lineId: string | null;
  /** The words to answer when the decision asks for effect 'answerQuestion'. */
  text: string | null;
  /** How long the candidate must have been quiet before a resulting line is spoken. */
  quietMs: number;
  /**
   * The turn continues the one before it across a pause (a cut-off sentence, or a reply that was
   * dropped because the candidate went on): its reply to an explanation waits longer (wave 7,
   * decision 3). Absent = false.
   */
  joined?: boolean;
  /** The longest pause the candidate took inside the turn as read (wave 8, decision 6). Absent = 0. */
  pauseMs?: number;
  /** The turn follows the candidate's offer to explain (wave 8, decision 6). Absent = false. */
  afterOffer?: boolean;
}

/** The candidate just finished saying (or typing) this: reply as soon as they are not mid-sentence. */
export function prompted(lineId: string, text: string, joined = false, explain: { pauseMs?: number; afterOffer?: boolean } = {}): Origin {
  return {
    lineId, text, quietMs: 0,
    ...(joined ? { joined: true } : {}),
    ...(explain.pauseMs !== undefined && explain.pauseMs > 0 ? { pauseMs: explain.pauseMs } : {}),
    ...(explain.afterOffer === true ? { afterOffer: true } : {}),
  };
}

/** Clock, editor, runner, cloud review: nobody is waiting for a reply, so do not talk over them. */
export const UNPROMPTED: Origin = { lineId: null, text: null, quietMs: QUIET_MS };

/** Origin for an event that an effect produced (judged, followUpAsked): same timing, no line to tag. */
export function followOn(origin: Origin): Origin {
  return { lineId: null, text: null, quietMs: origin.quietMs };
}

/** One policy decision together with what led to it. */
export interface Step {
  event: PolicyEvent;
  decision: Decision;
  origin: Origin;
  /** The policy's view just before the event was dispatched. */
  before: PolicyView;
}

/** How effects feed their results back into the policy. */
export interface Ports {
  /** Dispatch inside the current queue job (the result belongs to the event being handled). */
  dispatch(event: PolicyEvent, origin: Origin): Promise<Decision | null | void>;
  /** Queue behind everything else (the result arrives on its own time). */
  enqueue(make: () => PolicyEvent, origin: Origin): void;
}

export function messageOf(err: unknown): string {
  if (err instanceof Error && err.message.trim() !== '') return err.message.trim();
  return typeof err === 'string' && err.trim() !== '' ? err.trim() : 'unknown error';
}

/** Model output is only trusted as far as its type: a trimmed string, or '' for anything else. */
export function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}
