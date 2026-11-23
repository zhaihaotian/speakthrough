# Brief: interview room (`src/ui/room/**`)

You build the main screen: the three-column interview room from `docs/walkthrough.html`, as React
components that render a `SessionView` and call `SessionActions`. All logic lives in the session
controller (another agent); your components are views plus input handling.

Read: `CLAUDE.md`, `src/contracts/session.ts` (`SessionView`, `SessionActions`, `TranscriptLine`,
`CoachTip`), `app.ts` (`RoomScreenProps`), `interview.ts` (`CHECK_ITEMS`, `CHECK_LABELS`),
`runner.ts`, `telemetry.ts`; `src/app/context.tsx` (`useSession`); `src/ui/theme.css` (the
walkthrough's classes are already there: `.app`, `.appbar`, `.cols`, `.card`, `.line`, `.tip`,
`.micbar`, `.pill`, `.out`, `.checks`, `.badge`…); `src/ui/components/SourceBadge.tsx`;
`docs/walkthrough.html` top to bottom: reproduce its layout, wording and states (open it as a file
and read the markup, the CSS and the step data); `docs/SPEC.md` sections 4.9 and 4.10.

## Export

`src/ui/room/index.tsx`: `export function RoomScreen(props: RoomScreenProps)`.

## Layout (same as the walkthrough)

- **App bar**: logo; problem title · difficulty · Python; timer (`mm:ss / 45:00`, or elapsed only in
  practice mode); the **Hybrid meter** (`⚡ n on-device · ☁ n cloud · avg latency`, numbers from
  `view.meter` only). Clicking the meter opens a small panel, "Where the AI ran": per-task counts
  and the privacy log (`view.privacyLog`). In cloud mode (`view.cloudMode`) a visible "Cloud mode" tag.
- **Offline banner** when `view.offline`.
- **Left column**: Problem card (statement with `backtick` spans as code, examples with explain);
  the hidden-notes card only when `view.debug.enabled`; the Conversation: every `TranscriptLine`
  (who, tag chip, `SourceBadge` with latency for interviewer lines, hint level marker, Replay and
  Slower buttons on interviewer lines → `actions.replay(id)` / `replay(id, 0.8)`, the "Ask the
  interviewer? Ctrl+Enter" chip when `askChip` → `actions.ask(id)`, system lines dashed and
  centred). Auto-scroll to the newest line unless the user has scrolled up. `aria-live="polite"`.
- **Middle**: the editor (`@uiw/react-codemirror` + `@codemirror/lang-python`; 4-space indent, Tab
  indents, line numbers, no autocomplete, colours from the theme tokens in both schemes), a tab bar
  with `solution.py`, the version badge (`v1`, `v2`, … from `view.version`), **▶ Run** with a ⚡ badge
  (hidden when `style.allowRun` is false) and **I'm done**. Under it the output panel: runner state
  ("Loading Python…" until `view.runner` is `ready`), the last `runResult` (per case: input → output,
  ✓ / ✗ with the expected value, printed output, error text; `fatal`; timing), and the candidate's
  own inputs (add / remove, placeholder `"abc"  or  [1, 2, 3], 5`). In debug mode only, a clearly
  labelled "Hidden tests · demo only" block from `debug.lastJudge`. Never show hidden-test results
  otherwise.
- **Right column**: English coach (tips: "You said" struck through → "Try"; how-to cards with the
  Chinese, the English and alternatives; a friendly empty state), a small input "Type Chinese, or
  ask how to say something" → `actions.zhText`; the Hints card (dots used / max, the last hint's
  text); the checklist card only in debug mode (`CHECK_LABELS`, state detail, time, who).
- **Mic bar**: the status pill (`Listening` / `Interviewer speaking` with bars / `Thinking…` /
  `Listening for Chinese` / `Mic off` / `Microphone blocked` / `No speech recognition: type
  instead`), the live caption (`aria-live`), a text box to type instead of speaking (Enter →
  `actions.say`), "Hold to say it in Chinese" (pointer down/up → `zhBegin` / `zhEnd`), **Ask**
  (`actions.ask()`), mic on/off, voice on/off, **End interview** (`actions.end()`; shows "Skip to
  report" once the wrap-up has started).
- **Start overlay** while `status` is `idle`: a single "Start interview" button (the microphone and
  audio need a click) → `actions.start()`, with one line about headphones and one about privacy
  that is true for the current mode; `preparing` shows progress.

## Keys

- `Ctrl+Enter` (also `Cmd+Enter`): Ask, everywhere, including inside the editor (register it in
  CodeMirror's keymap too, with higher precedence than the default).
- Hold `Ctrl+Shift+Space`: Chinese help. Begin on keydown (ignore auto-repeat), end on keyup of any
  of the three keys or on window blur. Must work while the editor has focus and must not type a space.
- Never bind plain Space or Enter outside the editor.

## Fixtures and tests

`src/ui/room/fixtures.ts`: build `SessionView` snapshots from the walkthrough scenes (thinking
aloud, a clarifying answer, the chip, a tip, Chinese help, Run output, a hint, the "abba" question,
offline, debug on). `RoomDemo.tsx`: a component that steps through them with fake actions, for
manual review. Tests (`// @vitest-environment happy-dom`; mock the CodeMirror component):
each fixture renders its key content; buttons call the right actions; Run hidden when not allowed;
nothing from debug shows when it is off; the hotkeys (including hold and release, auto-repeat,
blur); auto-scroll logic; the timer and meter formats.

Works at 1280×720 without page scrolling (columns scroll inside), and stacks under 980 px as the
walkthrough does. Light and dark.

Done when `npx vitest run src/ui/room` passes and `npx tsc --noEmit 2>&1 | grep '^src/ui/room/'` is empty.
