# v0.3: lead tasks (package 8: backend validation, docs, integration, device checks)

Not a brief for an agent: the lead's own list, kept here so every package knows what the lead does.

Done in the freeze (this commit's working tree):
- Contracts (`src/contracts/**`, every v0.3 addition marked "v0.3"); stubs marked `ITER2-STUB(...)`;
  `src/app/services.ts` wires `Settings.interviewMode` (default null), `AiDeps.cloudBrainAllowed`,
  `SessionDeps.interviewMode` / `onDeviceAudio`, `Services.createMicCheck` without changing what runs.
- `src/types/chrome.d.ts`: `unspokenPunctuation`, `quality`.
- `remoteconfig.template.json`: the default JSON equals `DEFAULT_ROUTING` (new tasks, `brain`,
  `hearing`, `floor` incl. `unpromptedGiveUpMs`).
- `src/firebase/routing.ts`: the modes of `DIRECT_TASKS` stay `ONLY_ON_DEVICE` whatever the remote
  says (with tests).
- The replay fixture `src/session/fixtures/evidenceCoinChange.ts` (+ its well-formedness test):
  judge results from `src/runner/harness.py`; `LAYER1` / `layer1Info` and complete scripted
  `BrainVerdict`s behind `scriptedBrainTurn` (12a and 12b variants).
- Stubs with signatures for the runner package's session-side helpers: `src/session/codeFacts.ts`,
  `summarizeJudge(result, judgedCode?)` in `src/session/versions.ts` (`codeWork.ts` passes the code).
- `CLAUDE.md`: rule 8, read-first list, ownership for this iteration.
- Report UI task labels for the two new tasks (`src/ui/report/format.ts`; the report's task table
  lists every `TASK_LABELS` entry, so nothing else is needed), `createMicCheck` in the report fakes.

To do while the packages build:
1. **Remote Config validation** (`src/firebase/routing.ts`): validate `brain`, `hearing`, `floor`
   with ranges (deadlines 1000–10 000 ms, `missesBeforeSwitch` 1–5, `cloudRetryAfterMs`
   10 000–600 000, `recentLines` 4–20, `speculativeAfterMs` 300–1500, `maxClipMs` 5000–30 000,
   `padMs` 0–600, floor values 500–10 000, `maxTurnMs` 15 000–90 000, `unpromptedGiveUpMs`
   5000–60 000).
2. **Docs**: README and `docs/devpost.md` (the three layers, the hybrid story: ears, coach, Chinese
   help, runner and the offline brain on the device; the interviewer's reasoning in the cloud; one
   prompt, one schema, two engines, a live switch in the meter); `docs/ARCHITECTURE.md` section 5
   (the device measurements of 2026-11-24, both addenda) and the privacy section (new rule 8);
   Setup copy review; the report's privacy text follows rule 8.
3. **Evals page** (`src/app/Evals.tsx`): a file input for the synthetic clips that calls the AI
   package's `runHearEvals`.
4. **Integration** (after the packages land): wire, `npx tsc --noEmit`, `npx vitest run`, remove
   any `ITER2-STUB` left; write `src/app/evidenceReplay.test.ts`: the whole acceptance items
   (owners include `lead`) through the real session + real policy + fake speech + both AI fakes
   (`scriptedBrainTurn` / rule-only), on both tracks; then `?fake=1` by hand.
5. **Device** (owner's Chrome): `?evals` for `interviewerTurn` (both engines) and `hearTurn`
   (synthetic clips); acceptance 18 (meter, p90), 19 (key-term recall), the "Within" p90s of
   `acceptance.md`; the owner's session.
6. Questions for the owner: what was on line 11 at t=464; was the Chinese key the chord or the
   button; does held Chinese ever need to reach the interviewer.
