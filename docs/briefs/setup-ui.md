# Brief: Setup screen (`src/ui/setup/**`, `src/ui/components/**`)

You build the first screen: get the machine ready, pick a problem, pick the interviewer's style,
start. A judge opening the deployed URL on a laptop without Gemini Nano must be able to start an
interview in under a minute; a user with Nano must see clearly that their words stay on the device.

Read: `CLAUDE.md`, `src/contracts/app.ts` (`Services`, `Settings`, `SetupScreenProps`), `ai.ts`
(`Readiness`, `OnDeviceState`, `generateProblem`), `speech.ts`, `runner.ts`, `problem.ts`,
`interview.ts` (`InterviewerStyle`), `backend.ts`; `src/app/context.tsx` (`useServices`,
`useSettings`, `useOnline`); `src/ui/theme.css`; `docs/SPEC.md` sections 4.7, 7 and 8;
`docs/walkthrough.html` for the visual language (same tokens, cards, badges).

## Export

`src/ui/setup/index.tsx`: `export function SetupScreen(props: SetupScreenProps)`. Shared small
components you create go in `src/ui/components/` (`SourceBadge.tsx` already exists).

## Content (one page, English, calm and compact)

1. **Header**: logo, one line ("Practice coding interviews out loud, in English, with an AI
   interviewer that lives on your laptop."), a History link (`props.onHistory`), account state
   (`backend.user()`: "Practicing as a guest" + "Sign in with Google to sync your history").
2. **Get ready** (a checklist of rows, each: state icon, plain sentence, one action):
   - On-device model (`services.onDevice()`): `available` ✓; `downloadable` → "Download (about
     4 GB, one time)" → `readiness.downloadOnDevice(progress)` with a progress bar, then
     `refreshOnDevice()`; `downloading`; `not_responding` → Retry; `unsupported` / `unavailable` →
     **cloud mode**: a clear notice plus a checkbox the user must tick to start: "This browser has no
     on-device model. To run the interviewer, what I say and type will be sent to Gemini in the
     cloud." (`settings.cloudModeAccepted`).
   - Speech recognition (`speech.availability()`): on-device ready ✓ / "Install the English speech
     pack" → `speech.install()` / not supported → "You can type your answers instead."
   - Chinese help, optional (`zh.availability()` → `zh.install(progress)`).
   - Python (`runner.status`, call `runner.preload()` on mount): loading / ready / error + retry.
   - Cloud (`readiness.cloud()`), and offline state: "You're offline. You can still practice; the
     full report is generated when you're back online."
3. **Pick a problem**: the bank (`services.problems`) as a filterable list (search, difficulty,
   topic), each row: title, difficulty, topics. "Your problems" from `archive.listProblems()`.
   "Paste your own problem" (textarea) and "Generate a new one" (topic + difficulty): both call
   `ai.run('generateProblem', …)`, then `runner.validate(problem)`, drop the tests listed in
   `badTests`, refuse the problem if fewer than 5 tests remain or `error` is set, save with
   `archive.saveProblem`, and select it. Show progress ("Writing the interviewer's notes and tests…
   this takes up to a minute") and failures in plain words. Pasted text stays on this device except
   for this one cloud call; say so next to the button. A "Surprise me" button picks at random.
   Remember the last choice (`settings.lastProblemId`).
4. **Interviewer**: format (Google style: one problem and follow-ups, 45 minutes / Practice: no
   time limit), strictness (Strict: asks questions, lets you find bugs / Collaborative: more
   direct), "Let me run code" toggle (off = like a shared doc: trace by hand), voice (Natural cloud
   voice / Instant browser voice), "I'm wearing headphones" (lets you talk over the interviewer),
   and, tucked away, "Demo mode: show the interviewer's notes and checklist". All persisted with
   `services.updateSettings`.
5. **Start**: one primary button, enabled when a problem is chosen and (the on-device model is
   available or cloud mode is accepted). It calls `props.onStart(problem, style, { debug })`.
   Next to it, a short truthful privacy summary that changes with the mode (on-device vs cloud).

Never show anything from `problem.hidden` here (no approaches, no tests, no hints).

## Quality bar

Keyboard reachable, visible focus, labels on every control, no layout shift when states load,
works at 1280×720 and at 390 px wide, light and dark. Async states: every action shows that it is
working and cannot be double-fired; every failure says what happened and what to do.

## Tests (`// @vitest-environment happy-dom`, `@testing-library/react`)

A `fakeServices()` helper inside `src/ui/setup/` with controllable states. Cover: start disabled
until a problem is chosen; cloud mode requires the checkbox; the download flow updates progress and
state; a failed generate shows an error and keeps the form; a validated pasted problem with bad
tests is saved without them; settings changes are persisted; nothing from `hidden` is in the DOM.

Done when `npx vitest run src/ui/setup src/ui/components` passes and
`npx tsc --noEmit 2>&1 | grep -E '^src/ui/(setup|components)/'` is empty.
