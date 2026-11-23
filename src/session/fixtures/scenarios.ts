// The two sessions of docs/walkthrough.html (STEPS_A and STEPS_B) as policy events with the
// decision each one must produce. The policy tests replay them; the session controller's tests and
// the room UI's fixtures can reuse them.
//
// Interviewer lines are written out in the scenario files on purpose (not built with lines.ts):
// they are the record of the approved wording. Two things go beyond the walkthrough, both from the
// policy brief: the wrap-up line does not claim the report is ready, and with more than ten minutes
// left the interviewer asks a second follow-up before the self-assessment (steps labelled "beyond
// the walkthrough").

export { SCENARIO_A } from './scenarioA';
export { SCENARIO_B } from './scenarioB';
export { SCENARIO_INIT, SCENARIO_PROBLEM } from './scenarioKit';
export type { ScenarioExpect, ScenarioStep } from './scenarioKit';
