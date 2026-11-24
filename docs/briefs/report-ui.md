# Brief: report and history (`src/ui/report/**`, `src/ui/history/**`)

You build what the user sees after the interview (the consent step, the report) and the history
of past sessions.

Read: `CLAUDE.md`, `src/contracts/report.ts`, `session.ts` (`SessionView.report`, `ReportState`,
`SessionRecord`), `app.ts` (`ReportScreenProps`, `ReportViewProps`, `HistoryScreenProps`,
`Services`), `ai.ts` (`ReportInput`), `telemetry.ts`, `interview.ts` (`CHECK_LABELS`), `backend.ts`;
`src/app/context.tsx`; `src/ui/theme.css` (the walkthrough's report classes are there: `.view`,
`.rhead`, `.scores`, `.score`, `.rgrid`, `.sayrow`, `.solrow`, `.checks`, `.hyb`);
`docs/walkthrough.html` (the report view, `SCORES_A/B`, `SOLUTIONS_A/B`, `REPORT_A/B`);
`docs/SPEC.md` sections 4.8, 5 (scoring rubric) and 7.

## Exports

- `src/ui/report/index.tsx`: `ReportScreen(props: ReportScreenProps)` and the pure
  `ReportView(props: ReportViewProps)`.
- `src/ui/history/index.tsx`: `HistoryScreen(props: HistoryScreenProps)`.

## ReportScreen: follows `useSession(session).report.state`

- `confirm`: a dialog that shows **exactly** what will be uploaded (`report.payload`): a readable
  summary (N transcript lines, N code versions, the checklist) and the full payload in an
  expandable, scrollable block. Two buttons: "Send and generate my report" →
  `actions.confirmReport()`; "Keep my report on this device" (v0.3; was "Keep everything on this device", untrue in hybrid and cloud mode) → `actions.declineReport()` (explain:
  you get a shorter report made by fixed rules). Focus is trapped, Escape does not send.
- `generating`: progress with a truthful line ("Usually under 30 seconds").
- `error`: what failed, Retry (`retryReport`), or use the on-device report (`declineReport`).
- `deferred`: the local report with a banner: "You're offline. This is the short on-device report.
  Generate the full report when you're back online." and a button that appears when online.
- `ready`: `ReportView`, plus Practice again (`props.onAgain`) and History (`props.onHistory`).

## ReportView (as in the walkthrough)

Header (title, duration, "pass mark is 2 on every dimension", a tag for cloud vs on-device report);
five score cards (name, n / 4, pips, one evidence sentence, a time link that scrolls the transcript
to the nearest line); the overall summary; **Your solutions** (each version: label, tests passed,
too slow / first failing case, time, expandable code; then follow-ups discussed);
**Say it better · English coaching (not scored)** (said → better, why); **How a fluent speaker would
explain it** (the walkthrough paragraph, with a Listen button that uses `services.speaker`);
**Phrases you asked for** (Chinese → English); **Checklist · who covered it** (unprompted vs after
being asked, with time); **Where the AI ran** (⚡ / ☁ counts and average latency from
`report.hybrid`, `report.cloudNote`); **Next time**; your self-assessment; the full transcript
(collapsible, with tags and time stamps). A "Copy as Markdown" button. Local reports hide the
sections that only the cloud writes instead of showing empty boxes.

## HistoryScreen

Sessions from `archive.listSessions()` (full, on this device) merged by id with
`backend.listSummaries()` (scores only, synced). Each row: date, problem, the five scores as small
pips, hints used, on-device share. A small inline-SVG trend of the average score over time (no
chart library). Opening a row with a local record shows its `ReportView`; rows that exist only as
a synced summary show the scores and say the transcript is on another device. Delete removes the
local record (with a confirm). A clear empty state. Back → `props.onBack`.

## Tests (`// @vitest-environment happy-dom`)

Fixtures for a cloud report and a local report (reuse the walkthrough's numbers). Cover each
`report.state`; the confirm dialog shows the payload and wires both buttons; local reports hide
cloud-only sections; time links call back with the right second; Copy as Markdown content;
history merge, empty state, open and delete.

Done when `npx vitest run src/ui/report src/ui/history` passes and
`npx tsc --noEmit 2>&1 | grep -E '^src/ui/(report|history)/'` is empty.
