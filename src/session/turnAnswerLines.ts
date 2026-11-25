// Wave 10: what the transcript says when a turn's attempts end without an answer, and what the model
// is told on a later attempt when the policy gives no reason (split out of turnFlow.ts).

/** The transcript's system line when the last attempt for a turn was a miss (timeout, network, quota). */
export const GIVE_UP_LINE = 'The interviewer could not answer in time. Carry on, or say it again.';
/** The same, when a model answer came but was not used (refused or silent) on the last attempt (wave 10b). */
export const NO_ANSWER_LINE = 'The interviewer has no answer to that yet. Carry on, or say it again.';
/** Wave 10b, the retry note's reason when the policy gives none. */
export const WHY_MISSED = 'no answer came';
export const WHY_SILENT = 'said nothing although a reply is owed';
/** The same, when the browser is offline and no device brain can answer (one attempt only). */
export const OFFLINE_LINE = 'You are offline, so the interviewer cannot answer. It will answer again when the connection is back.';
/** Third pass (lead): at most one of these lines per this long; a later unanswered turn inside it adds none. */
export const SYSTEM_LINE_GAP_MS = 20_000;

/** Adds a give-up line through `add`, at most one per SYSTEM_LINE_GAP_MS (a run of unanswered turns shows one). */
export function giveUpNotes(now: () => number, add: (line: string) => void): (line: string) => void {
  let lastMs: number | null = null;
  return (line) => {
    if (lastMs !== null && now() - lastMs < SYSTEM_LINE_GAP_MS) return;
    lastMs = now();
    add(line);
  };
}
