# Speakthrough: rules for coding agents

Speakthrough is a web app (Chrome) for practicing English coding interviews out loud in Python.
An AI interviewer runs on Gemini Nano on-device plus cloud Gemini through Firebase AI Logic
hybrid inference. It is an entry for the Google Firebase #BuildHybridAI 2026 hackathon
(deadline 2026-11-30). Judges score technical use of hybrid inference, design, impact and creativity.

## Read first

- `docs/briefs/iter2/README.md` (iteration 2, v0.3): the three layers, the turn flow, the work
  packages, the shared rules; then your package's brief in `docs/briefs/iter2/` and
  `docs/briefs/iter2/acceptance.md`.
- `docs/ARCHITECTURE.md`: stack, Firebase AI Logic gotchas (section 1), measured facts (section 5).
- `docs/SPEC.md`: requirements (in Chinese). Section 4 is the interviewer's behaviour.
- `docs/walkthrough.html`: the approved visual target. Its script holds two scripted sessions
  (`STEPS_A`, `STEPS_B`) that the real app must reproduce.
- `docs/interview-research.md`: what real interviewers do (the source of the rules).
- `src/contracts/`: every cross-module type. Start here before writing any code.

## Commands

```bash
npx tsc --noEmit                              # typecheck (TypeScript 7, takes under a second)
npx vitest run src/<your-dir>                 # your tests
python3 scripts/verify_problems.py [id ...]   # problem bank check (reference solution vs tests)
```

## Who owns what

| Path | Owner |
|---|---|
| `src/contracts/**`, `src/shared/**`, `src/types/**`, `src/lab/**`, `src/ui/theme.css`, `src/app/**`, `src/App.tsx`, `src/main.tsx`, `src/content/index.ts`, `src/runner/harness.py`, `scripts/verify_problems.py`, `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `CLAUDE.md`, `docs/**` | lead |
| `src/ai/**` | AI layer |
| `src/speech/**` | speech |
| `src/runner/**` (except `harness.py`); in iteration 2 also `src/session/versions.ts`, `src/session/versions.test.ts`, `src/session/codeFacts.ts`, `src/session/codeFacts.test.ts` | code runner |
| `src/session/policy.ts`, `src/session/policy/**`, `src/session/lines.ts`, `src/session/lines.test.ts`, `src/session/clock.ts`, `src/session/clock.test.ts`, `src/session/fixtures/**` | interviewer policy |
| the rest of `src/session/**` | session controller |
| `src/shared/cutOff.ts` (+ its tests in `src/session/`), from wave 6 of iteration 2 | session controller (the one cut-off rule shared by the turn assembler and the policy) |
| `src/storage/**`, `firebase.json`, `.firebaserc`, `firestore.rules`, `firestore.indexes.json`, `scripts/check-dist.mjs` | backend |
| `src/firebase/**`, `src/telemetry/**`, `remoteconfig.template.json` | backend; lead in iteration 2 |
| `src/ui/setup/**`, `src/ui/components/**` | setup screen |
| `src/ui/room/**` | interview room |
| `src/ui/history/**` | report and history |
| `src/ui/report/**` | report and history; lead in iteration 2 |
| `src/content/problems/*.json` | problem bank |

## Rules

1. **Edit only the paths you own.** If you need a contract change, a shared helper or a new
   dependency, do not make it: work around it inside your own files and list it under
   "Requests for the lead" in your final report.
2. **Other agents are editing this same working tree right now.** Type errors and failing tests
   outside your paths are not yours: filter the output (`npx tsc --noEmit 2>&1 | grep '^src/<your-dir>/'`).
   Never "fix" another owner's file. No git command that changes state (commit, checkout, stash,
   reset, clean, add). No `npm install`. No dev server on port 5173. No browser tools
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
   rules in a CSS file next to your components. Light and dark both work through the tokens. Real
   buttons, labels, `aria-live` for captions. Never render `problem.hidden` unless
   `view.debug.enabled` is true.
8. **Privacy is hard-coded, not configurable** (SPEC section 7). The microphone audio never leaves
   the device, in any state. What the candidate says (as text), types and their code reach the cloud
   only through: (a) `interviewerTurn`, the interviewer's reply, which Setup states before Start; (b)
   `reviewCode` after every hidden test passes; (c) `finalReport` after the user confirms the exact
   payload, and with that same approval `coachTurns` (`RunOpts.consented`, the report's English
   coaching); (d) cloud mode on a machine without an on-device model, after consent; (e) `howToSay`
   (wave 12): the text of a Chinese help or "how do I say" request, cloud first with Gemini Nano as
   the fallback, which Setup states for the Chinese help before Start. The ⚡/☁ badges and the
   Hybrid meter show only what telemetry recorded (`response.inferenceSource`), never constants.
   The app never sends audio off the device itself (the optional local speech server,
   `LOCAL_SPEECH_SERVER`, is on the same computer at 127.0.0.1 and is contacted only from a page
   served from that computer); only where Chrome has no on-device English speech pack (install()
   failed) does Chrome's own recogniser use its online service, as in iteration 1: Setup says so in
   that case and the privacy log records it ("Speech → text").
   The interviewer's voice follows the same line: the cloud voice may read every line, also one
   that quotes the candidate's code or words, and Setup says so. (Wave 11, 2026-11-25: Private mode
   and its device-only voice are removed; there is one way to run an interview.)
9. **Honest copy.** Do not write UI text that is not true in every mode ("never uploaded" is false
   in cloud mode). Do not name third-party sites or trademarks.
10. **The interviewer never** asks the candidate to code the brute force, never re-asks a covered
    checklist item, and never says "wrong". It asks a question instead. Since wave 12 the last two
    are prompt rules and soft guards: the model is asked again once, and on the final attempt its
    words are spoken rather than leaving the candidate in silence (the owner's call: silence is the
    worse failure). Layer 1's own lines keep all three as hard rules.
11. Keep files under about 400 lines; split by responsibility. Comments say why, not what.

## Final report (your last message)

1. What you built: files, exported API.
2. How you verified it: commands and their results (paste the test summary line).
3. Known gaps and anything you could not verify.
4. Requests for the lead: contract changes, cross-module issues, questions.
