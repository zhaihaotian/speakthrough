# Iteration 2 (v0.3): the interviewer hears, looks at the code, and answers

The owner ran a real spoken interview (coin-change) and called it unusable: recognition was poor,
Chinese help did not work, "line 11" got a canned deflection, the questions were formulaic, and
answers to the interviewer's own questions got silence. v0.3 rebuilds the conversation in three
layers. Each lower layer is the fallback of the one above, so **the app always answers**.

| Layer | What | Where it runs | Fallback |
|---|---|---|---|
| 1. Foundation | Turn assembler and floor, reply-always, crash facts, syntax check, done veto, rule classifier (cues) and lines with variants | deterministic code (`src/session`, `src/ai/tasks/cues.ts`, `src/runner`) | none: it is the floor of everything; it is the whole interviewer in `?fake=1` |
| 2. Ears | One app-owned microphone; draft captions (Chrome on-device recogniser); `hearTurn`: Gemini Nano hears the turn's audio | device only (audio never leaves it) | the draft stands |
| 3. Brain | `interviewerTurn`: one call per closed turn writes the reply; the policy supervises it | hybrid: cloud `gemini-3.5-flash-lite`; private: Gemini Nano (direct Prompt API) | layer 1's line for that situation |

The specification is the lead's `decisions.md` (summarised here and in each brief). The types are in
`src/contracts/**` (look for "v0.3"). The replay data is `src/session/fixtures/evidenceCoinChange.ts`.
The acceptance list is `docs/briefs/iter2/acceptance.md`.

## One candidate turn, in order

```
mic track (getUserMedia once, Start click)
 ├─ Chrome recogniser start(track) ──► interim + segment finals ──► session turn assembler (one growing line)
 ├─ AudioWorklet ring buffer (16 kHz)                                │  floor event {open:true} at the first voice/word
 └─ energy VAD ──► lastVoiceAt() ───────────────────────────────────┤
                                                                     ▼
        silence ≥ 600 ms ──► speculative hearTurn(clip)  (aborted if voice resumes)
        silence ≥ 1.2 / 2.5 / 4.5 s (by how the text ends), Ask/typed at once, 45 s cap ──► turn CLOSES
                                                                     │  (draft = segments + interim)
                                                                     ▼
 heard text = hearTurn.text (≤ 2.5 s), else the draft   ─► line text replaced, draft kept as heardAs
 layer-1 info = ai.run('classifyUtterance' [+ 'classifyApproach'], …, { ruleOnly: true })
 facts = buildCodeFacts({ text, code, judgedCode, syntax: runner.check(code) (≤ 300 ms) })
 brief = policy.brief({ at, heardAt, turn, facts })                 (pure)
 brain = brief.callBrain && engine ? ai.run('interviewerTurn', { notes, brief, code, recent, turn }, { engines }) : null
         (hybrid: ['cloud'] 3.5 s; private or after a switch: ['device'] 4 s; a miss → null THIS turn)
 decision = policy.dispatch({ kind: 'turn', at, heardAt, turn, facts, brain })
         (policy guards: mustReply / maySpeak / hint cap / repeats / cooldowns / mandatory moves /
          syntax / agreement; a rejected or missing reply → layer 1's line)
         then a held `judged`, then floor event {open:false} if no turn is open or queued
 speak decision.say ──► at the end of playback: policy.dispatch({ kind: 'spoken', at, move, line, outcome })
         (a pending question counts from HERE; unprompted lines wait for no open turn + 2.5 s quiet,
          or are dropped with outcome 'dropped')
```

Hearing and the brain never run for typed turns' audio (there is none); typed turns, the Ask button
and Ctrl+Enter close at once. Filler-only turns (`FILLER_WORDS`) are discarded: no line to the
policy, no reply, no answer to anything. The exact order of turns, replies, `judged`, the floor and
dropped lines is the "Ordering" section of `session.md`: every package reads it.

## Work packages and build order

| # | Package | Brief | Owned paths (exclusive) | Size |
|---|---|---|---|---|
| 1 | Interviewer policy (supervisor + layer-1 rules and lines) | `policy.md` | `src/session/policy.ts`, `src/session/policy/**`, `src/session/lines.ts` + `lines.test.ts`, `src/session/clock.ts` + `clock.test.ts`, `src/session/fixtures/**` | L |
| 2 | Session controller (assembler, floor, ordering, hearing and brain orchestration, engine switching, Chinese routing, coach gating) | `session.md` | the rest of `src/session/**` (not packages 1 and 5) | L |
| 3 | AI layer (`interviewerTurn`, `hearTurn`, engines, privacy, cues, evals) | `ai.md` | `src/ai/**` | L |
| 4 | Speech (own the mic, ring buffer, VAD, clips, Chinese hold, mic check) | `speech.md` | `src/speech/**` | M |
| 5 | Code runner (`check`) + pure code facts (crash parsing, line references, vocabulary) | `runner.md` | `src/runner/**` except `harness.py`; `src/session/versions.ts` + `versions.test.ts`, `src/session/codeFacts.ts` + `codeFacts.test.ts` | M (take the integration test with real Pyodide too) |
| 6 | Interview room UI | `room-ui.md` | `src/ui/room/**` | M |
| 7 | Setup UI (mode chooser, Chinese row, mic check) | `setup-ui.md` | `src/ui/setup/**`, `src/ui/components/**` | M |
| 8 | Lead (backend validation of the new routing fields, docs, the Evals page, the integration replay, device evals) | `lead.md` | lead paths in `CLAUDE.md`; this iteration also `src/firebase/**`, `src/telemetry/**`, `remoteconfig.template.json` and `src/ui/report/**` (no backend or report package runs) | — |

All seven packages start **now, in parallel**, against the contracts and fakes. Nobody waits for
anybody: every cross-package call already compiles against a stub marked `ITER2-STUB(<package>)`.
Find yours with `grep -rn "ITER2-STUB(<package>)" src`. Integration order (lead): runner, speech,
AI and policy land first; then the session wires them; then the two UIs; then the device evals.

## Rules for every package

1. `CLAUDE.md` applies in full (ownership, no git state changes, no `npm install`, no dev server on
   5173, no browser tools unless your brief says so, strict TypeScript, files under ~400 lines).
2. **Contracts are frozen.** Code against `src/contracts/**` exactly. If a type is wrong or missing,
   work around it inside your paths and put the change under "Requests for the lead". Do not edit
   another package's files, including its tests and its stubs.
3. Replace every `ITER2-STUB(<your package>)` in your paths. When you are done,
   `grep -rn "ITER2-STUB(<your package>)" src` is empty.
4. Fixtures are shared read-only data: any package may import `src/session/fixtures/evidenceCoinChange.ts`
   (owned by the policy package) in tests and evals. Scripted model output and layer-1 info come
   ONLY from its helpers (`layer1Info`, `scriptedBrainTurn`, `turnText`); never write your own.
   Do not copy the private evidence file anywhere.
5. Never write profanity in code, tests or fixtures (use the neutral phrase in the fixture).
6. Every acceptance item you own (see `acceptance.md`) gets a test of YOUR part, named after it:
   `it('A9 (policy part): names the crash on line 10 …')`. Deterministic items pass with the
   rule-only client AND with scripted model outputs. Your tests use only your code, the contracts,
   the fixture and testkit fakes, never another package's unfinished code; the lead's integration
   replay (`src/app/evidenceReplay.test.ts`) runs the whole items.
7. Privacy (CLAUDE.md rule 8, new text): audio never leaves the device; only `interviewerTurn` in
   hybrid mode adds a new cloud route, carrying text, code and test facts.
8. Honest copy (rule 9): no UI text that is false in some mode.
9. When an old test encodes behaviour the owner hated (silence after an answer, "What does your
   code return" on a crash, deflections), change it to the new behaviour and list each change in
   your report. Do not weaken unrelated tests.

## How to run things

```bash
npx tsc --noEmit                                  # under a second; must be clean for your paths
npx tsc --noEmit 2>&1 | grep '^src/<your-dir>/'   # your errors only
npx vitest run src/<your-dir>                     # your tests
npx vitest run                                    # everything (about a minute)
python3 scripts/verify_problems.py coin-change    # the judge on the problem bank
```

## Final report (every package, at most 400 words)

1. What you built: files, exported API, the stubs you replaced (`file:line`).
2. Acceptance items you own: each with its test name and PASS/FAIL on both tracks.
3. Commands and results (paste the vitest summary line and the filtered tsc output).
4. Old tests you changed, one line each with the reason.
5. Known gaps; anything that only the device or a human can verify.
6. Requests for the lead (contract changes, cross-package issues).
