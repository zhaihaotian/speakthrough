# Speakthrough: rules for coding agents

Speakthrough is a web app (Chrome) for practicing English coding interviews out loud in Python.
The interviewer is cloud Gemini (one `interviewerAct` call per turn); Gemini Nano on the device
cleans each turn's text and gives the live English tips, through Firebase AI Logic hybrid
inference; the speech engine chosen in Setup (Whisper on the user's GPU or Gemini Nano) hears. It is an entry for the Google Firebase #BuildHybridAI 2026 hackathon
(deadline 2026-11-30). Judges score technical use of hybrid inference, design, impact and creativity.

## Read first

- `docs/briefs/iter2/wave13.md`: the owner's final decisions (one path, no fallbacks, no needless
  options). They win over every older brief in `docs/briefs/iter2/`.
- `docs/ARCHITECTURE.md`: stack, Firebase AI Logic gotchas, the interview path, measured facts.
- `docs/SPEC.md`: requirements (in Chinese). Section 4 is the interviewer's behaviour.
- `src/ui/theme.css`: the visual target, a bright Swiss workbench (its header comment has the rules).
  `docs/walkthrough.html` is the older layout reference; its indigo, rounded look is retired.
- `docs/interview-research.md`: what real interviewers do (the source of the interviewer's prompt).
- `src/contracts/`: every cross-module type. Start here before writing any code.

## Commands

```bash
npx tsc --noEmit                              # typecheck (TypeScript 7, takes under a second)
npx vitest run src/<your-dir>                 # your tests
npx playwright test                           # e2e (its own dev server on port 5199)
npm run build                                 # typecheck, build, secret and e2e-hook check of dist/
python3 scripts/verify_problems.py [id ...]   # problem bank check (reference solution vs tests)
```

## Who owns what

| Path | Owner |
|---|---|
| `src/contracts/**`, `src/shared/**`, `src/types/**`, `src/lab/**`, `src/ui/theme.css`, `src/app/**`, `src/App.tsx`, `src/main.tsx`, `src/content/index.ts`, `src/runner/harness.py`, `scripts/verify_problems.py`, `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `CLAUDE.md`, `docs/**` | lead |
| `src/ai/**` | AI layer |
| `src/speech/**` | speech |
| `src/runner/**` (except `harness.py`); in iteration 2 also `src/session/versions.ts`, `src/session/versions.test.ts`, `src/session/codeFacts.ts`, `src/session/codeFacts.test.ts` | code runner |
| `src/session/lead/**`, `src/session/lines.ts`, `src/session/lines.test.ts`, `src/session/clock.ts`, `src/session/clock.test.ts`, `src/session/fixtures/**` | interviewer policy (the lead policy) |
| the rest of `src/session/**` | session controller |
| `src/shared/cutOff.ts` (+ its tests in `src/session/`) | session controller (the cut-off rule of the turn assembler) |
| `src/storage/**`, `firebase.json`, `.firebaserc`, `firestore.rules`, `firestore.indexes.json`, `scripts/check-dist.mjs` | backend |
| `src/firebase/**`, `src/telemetry/**`, `remoteconfig.template.json` | backend; lead in iteration 2 |
| `src/ui/setup/**`, `src/ui/components/**` | setup screen |
| `src/ui/room/**` | interview room |
| `src/ui/history/**` | report and history |
| `src/ui/report/**` | report and history; lead in iteration 2 |
| `src/content/problems/*.json` | problem bank |
| `tools/speech-server/**` | speech |
| `e2e/**`, `playwright.config.ts` | lead |

## Rules

1. **Edit only the paths you own.** If you need a contract change, a shared helper or a new
   dependency, do not make it: work around it inside your own files and list it under
   "Requests for the lead" in your final report.
2. **Other agents are editing this same working tree right now.** Type errors and failing tests
   outside your paths are not yours: filter the output (`npx tsc --noEmit 2>&1 | grep '^src/<your-dir>/'`).
   Never "fix" another owner's file. No git command that changes state (commit, checkout, stash,
   reset, clean, add). No `npm install`. No dev server on ports 5173 or 5175 (the owner's). No browser tools
   (`mcp__claude-in-chrome__*`, `mcp__Claude_Browser__*`) unless your brief says so.
3. **Code against the contracts.** Import types from `@/contracts`. Export exactly the factory named
   for you in `src/contracts/factories.ts` (or the component named in `src/contracts/app.ts`), from
   the module path given there. Do not import another workstream's internals.
4. **TypeScript strict.** `import type` for types (verbatimModuleSyntax is on). Named exports only.
   No `any` except at an SDK boundary, with a comment. `noUncheckedIndexedAccess` is on.
5. **Firebase imports stay out of unit-tested code.** Firebase 13 wants Node 24 and tests run on
   Node 20. Keep every `firebase/*` import in a thin adapter file and inject it; tests use fakes.
6. **Tests.** Vitest, next to the code as `*.test.ts(x)`. Node environment by default; DOM tests
   start with `// @vitest-environment happy-dom`. Deterministic: inject clocks and timers, no real
   network, no sleeping. Test behaviour, not implementation details.
7. **UI.** All visible text is English. Use the tokens and classes in `src/ui/theme.css` and put new
   rules in a CSS file next to your components. Light and dark both work through the tokens. Square
   corners, 1px hairlines between sections, JetBrains Mono for chrome and IBM Plex Sans for reading;
   no emoji: icons come from `src/ui/components/Icon.tsx` (aria-hidden, the words carry the meaning).
   Real buttons, labels, `aria-live` for captions. Never render `problem.hidden` unless
   `view.debug.enabled` is true.
8. **One path, no fallbacks** (wave 13, the owner's decision). Every AI task runs in exactly one
   place on exactly one model (`CLOUD_TASKS` / `DEVICE_TASKS` in `src/contracts/config.ts`;
   `ONLY_ON_DEVICE` or `ONLY_IN_CLOUD`, never `PREFER_*`). `hearTurn` runs on the one speech engine
   chosen in Setup (`'whisper'` or `'nano'`), for captions, turn text, Chinese help and the Setup
   test. The voice is the browser's speech synthesis only (`window.speechSynthesis`; Chrome's
   "Google US English" voice when it is listed; not an AI task, so no meter row). Nothing switches to another engine, model, voice, mode or a
   code-written replacement line when something is missing, slow or fails: retry the same call
   once, then show the failure plainly (an error line, a red Setup row, Retry). Remote Config may
   change a cloud task's model name, never add a second model or mode. Setup gets every requirement
   ready before Start; there is no offline mode, degraded report or "type instead".
9. **No needless options, no privacy promises.** Do not add settings, toggles or modes the owner
   did not ask for (wave 13 removed format, strictness, voice, headphones, mute, typed answers,
   demo mode, consent dialogs). Do not write UI copy that promises privacy ("never leaves the
   device", "never uploaded"); the call log is a plain list of calls (⚡ on device / ☁ cloud). The
   ⚡/☁ badges and the meter show only what telemetry recorded (`response.inferenceSource`), never
   constants. Do not name third-party sites or trademarks. Dev-only switches (`?debug`, `?demo=…`,
   `?lab=voice`, `?e2e`, `window.__speakthrough*`) stay behind `import.meta.env.DEV`.
10. **The model is the interviewer** (`src/session/lead/**`). Code never reads the candidate's words
    to decide what the interviewer says or does (only when: the turn-end silence in
    `src/session/turnText.ts`), and never words a reaction for it: the model's decision is
    executed, and the app keeps the facts (tests, time, hints, follow-ups) and the scripted moments
    (opening, time warnings, time's up, the wrap-up on End). The checks on the model's words are
    mechanical only (`lead/reply.ts`: no code, no reference-solution line, length). The interviewer
    never asks the candidate to code the brute force, never re-asks a covered item and never says
    "wrong": those are prompt rules.
11. Keep files under about 400 lines; split by responsibility. Comments say why, not what.

## Final report (your last message)

1. What you built: files, exported API.
2. How you verified it: commands and their results (paste the test summary line).
3. Known gaps and anything you could not verify.
4. Requests for the lead: contract changes, cross-module issues, questions.
