# Wave 2: fix what the first real run found, then review your module as an outsider

The nine workstreams were built in parallel and merged (commit `c4d9804`): 1819 unit tests pass.
The lead then ran one full interview in real Chrome 158 with Gemini Nano and the live Firebase
project, typing instead of speaking. This file says what that run showed, what changed in the
contracts because of it, and what each owner must do now. Read the common part and your section.

## What the real run showed

Worked: Setup (model, speech pack install, Python, cloud check) → room → opening line spoken by the
cloud voice (time to first audio 0.8 s) → a clarifying question answered on-device in 1.1 s →
optimal approach + complexity → "Sounds good. Go ahead and code it." (on-device, 0.6 s) → Run in
Pyodide (0.06 s) → "I'm done" → hidden tests → "Let's try one input. What does your code return
for 'abba'?" → fix → 12 / 12 → cloud complexity review (5.5 s) → follow-up → acknowledgement →
second follow-up → End → self-assessment → wrap-up → consent dialog → on-device report.

Did not work or looked wrong:

1. **The cloud report failed.** Free-tier Gemini today: `gemini-4-hydrogen` → HTTP 500 "This model
   is currently experiencing high demand"; `gemini-3.8-flash` → HTTP 429 "Generate content requests
   per day limit exceeded on Free Tier, limit: 20"; `gemini-3.5-flash-lite` → usually 0.6–5 s, but
   sometimes 500 "high demand" or an 11 s timeout. One pass over the chain is not enough.
2. **Prompt accuracy with real Nano** (`?evals`, all 70 model calls on-device, average 0.9 s):
   `classifyUtterance` 37/49, `classifyApproach` 11/12, `answerClarification` 7/8, `polishEnglish`
   8/8, `howToSay` 4/4. The misses that matter:
   - questions without punctuation ("should i return the substring or only the length", "does the
     string only have lowercase letters") → `unsure`, so the interviewer does not answer;
   - restating the problem ("Okay, so I need the longest stretch of the string where no character
     shows up twice") → `approach` (before coding this makes the interviewer react);
   - a self-assessment and "so this one runs in o of n log n time i think" → `unsure`;
   - `answerClarification` answered "should i use a sliding window for this" with "Yes, a sliding
     window approach would be suitable for this problem." That is a leak. It must never happen.
3. **English tips are sometimes poor**: a tip whose "You said" was the candidate's whole
   four-sentence utterance with one word changed; a tip whose "You said" was the fragment "Can the
   string be empty? And is".
4. **On-device latency in a live session averaged 1.5–1.8 s**, about double the evals, because
   `classifyUtterance` and `polishEnglish` run at the same time for every utterance.
5. **The Hybrid meter counted every cloud voice line as a cloud call** ("11 cloud" for a session
   with one review and one report attempt), which hides the real story.
6. **The checklist showed "Passes hidden tests" ticked with the detail "v1: failed 'abba'".**
7. The visible example `"abcbdea"` already exposed the classic bug, so Run caught it before the
   hidden tests could. The example is now `"abcbde"` → 4; `"abcbdea"` is a hidden test.
8. The microphone permission prompt was never answered in that run (the lead cannot click it), so
   real speech is still unverified. The pill went to "Mic off" with no hint about what to do.
9. Setup lists each problem's topics ("sliding window · hash map") next to its title, which gives
   the approach away before the interview starts.
10. Anonymous sign-in fails (`auth/configuration-not-found`): Authentication is not enabled in the
    Firebase project yet. The app must keep working without it (it does).

## Contract changes (already made in `src/contracts`; your module must now compile against them)

- `PolicyEvent` utterance: new `heardAt` (when the candidate finished speaking; `at` is dispatch time).
- `PolicyEvent` judged: new `version`; `result` may be `null` (the runner failed, not the code).
  `reviewed`: new `version`.
- `hiddenTests` is recorded only when every hidden test passes (see the comment above `CHECK_LABELS`).
- `SessionView`: new `headphones`, `wrapUp`, `report.note`. `SessionDeps`: new optional `cloudMode`, `voiceMuted`.
- `CodeRunner`: new `lastError`; the rejection rule is now written down.
- `Backend`: new `deleteSummary(id)` and `cloudReachable()` (App Check token, no model request).
- `Services`: new `onOnDevice(cb)`. `services.readiness.cloud()` now calls `backend.cloudReachable()`.
- `TaskIO.answerClarification.in`: `facts` is now `{ fact, keywords }[]`, plus `avoid: string[]`.
- `AiAbortedError` (new): thrown by `speakStream` when the caller's signal aborts.
- `Speaker`: new `prefetch(texts)`.
- `MeterSnapshot`: new `voice` and `avgVoiceMs`; `cloud` and `avgCloudMs` no longer include `speak`.
- `harness.py`: string arguments in test labels use double quotes: `"abba"`, not `'abba'`.
- The longest-substring problem: example 1 is `"abcbde"` → 4; the buggy walkthrough code now fails
  hidden tests `"abba"`, `"a b c a"`, `"abcbdea"`, `"tmmzuxt"` (9 / 13 pass) and passes both examples.
- New lead files: `vite.evals.config.ts` (`npm run dev:evals`, port 5175, no hot reload),
  `?demo=report` route in `src/App.tsx`.

## For every owner

1. Make your module compile against the new contracts and keep your tests green:
   `npx tsc --noEmit 2>&1 | grep '^src/<your-dir>/'` must end empty.
2. Do the items in your section.
3. Then review your module as someone who did not write it and is looking for the bug that will
   embarrass us in front of the judges: read every file, check it against your original brief
   (`docs/briefs/<name>.md`), `CLAUDE.md` and the contracts, and try to break it with tests
   (races, double calls, calls after dispose, empty and huge inputs, offline, slow and failing
   dependencies). Fix what you find. A finding you cannot fix inside your paths goes in your report.
4. Same rules as before (`CLAUDE.md`): only your paths, no git state changes, no `npm install`, no
   dev server on 5173. UI owners may check their screens with headless Playwright
   (`channel: 'chrome'`) on their own port: setup 5182, room 5183, report 5184.
5. The Firebase SDK prints the App Check debug token to the browser console in development. Never
   read, copy or repeat it. If you must read console output, use a narrow pattern such as `\[ai\]`.

---

## AI layer (`src/ai/**`)

- Compile: `facts` objects and `avoid` in `answerClarification` (use the keywords in the rule
  fallback; use `avoid` in the prompt and in a guard); throw `AiAbortedError` from `speakStream` on abort.
- **No approach leaks, by construction.** A question about whether an idea, technique or data
  structure is right ("should I use…", "would a hash map work", "is two pointers ok", "am I on the
  right track") gets a deflection such as "What do you think? Walk me through your reasoning.",
  decided before the model where the wording is clear, and enforced after the model by a guard:
  an answer that confirms, denies or names anything in `avoid`, or any technique word, is replaced
  by the deflection. Add eval cases and unit tests for this.
- **Tune the on-device prompts against real Gemini Nano.** You, and only you, may use the Chrome
  tools (`mcp__claude-in-chrome__*`, load them with ToolSearch) and only on tab **783002109**.
  Start your own server with `npm run dev:evals` (port 5175, background), open
  `http://127.0.0.1:5175/?evals`, click "Run evals", wait for `document.getElementById('evals-progress')`
  to say `done`, then read `window.__evals` with the JavaScript tool (it holds `report.tasks[].misses`).
  A run takes about 90 seconds. Reload the page after each edit. Do not use any other tab or site.
  Targets: no non-question classified as `question`; real questions (with or without punctuation)
  are `question`; problem restatements and narration are `thinking`; replies to a pending ask are
  `answer`. Add a held-out set of at least 40 new utterances that you do not look at while editing
  prompts and rules (`evalCasesHeldOut.ts`, reported separately), and report both accuracies and
  the remaining misses honestly. Keep average on-device latency per call under about 1 second.
  Deterministic prefilters are welcome where wording is unambiguous (for example sentences that
  open with "should I / can I / do I / is the / are the / does the / can we assume").
- **`polishEnglish` quality**: `said` is a short span (at most about 12 words) copied from the
  utterance on word boundaries, never the whole utterance and never a fragment that cuts a clause;
  `better` must differ by more than punctuation, capitalisation or one function word; otherwise
  return nulls. Prefer no tip to a weak tip.
- **Schedule on-device calls**: one at a time, interactive tasks first (`classifyUtterance`,
  `classifyApproach`, `answerClarification`, `interviewerReply`, `pickHint`, `howToSay`,
  `pickFollowUp`), `polishEnglish` last and dropped when it has waited too long to be useful.
- **Cloud resilience** (see finding 1): retry "high demand" 500/503 with backoff; a 429 that says
  the daily limit is exceeded marks that model as exhausted for this page session (skip it without
  a request); 404 moves to the next model. `finalReport` and `generateProblem` may take several
  rounds over the chain (about 75 seconds in total); interactive tasks one round plus one quick
  retry. Log every cloud failure as `console.warn('[ai] <task> <model> <status> <short message>')`,
  never the prompt or anything the candidate said. Expose progress for long tasks through an
  optional `onAttempt` callback in `RunOpts`-compatible form if you can do it without a contract
  change; otherwise say so in your report.
- Keep `Readiness.cloud()` cheap; Setup no longer calls the model for it.

## Speech (`src/speech/**`)

- Compile: `Speaker.prefetch(texts)`: fetch and cache cloud audio for the given lines in the
  background, two at a time at most, skipping lines already cached; no-op when muted, offline or
  in browser-voice mode. `AiAbortedError` from `speakStream` means "stopped": never fall back to
  the browser voice for it.
- The microphone prompt can stay unanswered for a long time, then be allowed. Make sure listening
  starts when permission arrives (Permissions API `change` event where available) and that the
  state the UI sees tells "waiting for permission" apart from "blocked" as far as the contract's
  `MicState` allows (`starting` while the prompt is open, `denied` only after a refusal).
- Real fact for your constants: cloud voice time-to-first-audio was 0.8 s on this machine.

## Code runner (`src/runner/**`)

- Compile: `lastError`.
- **Spare worker.** After the active worker is ready, start a second, idle worker with Pyodide
  loaded. When a timeout kills the active one, promote the spare at once and start a new spare in
  the background (if that fails, for example offline, retry later). Recovery after a kill is then
  instant and survives one kill with no network. Keep memory in mind: at most one spare.
- Test labels now use double quotes for strings (`"abba"`); the first example of the
  longest-substring problem changed (see above). Update your tests.
- `validate()` on a problem with no tests: a clear message that Setup can show.

## Interviewer policy (`src/session/policy.ts`, `policy/**`, `lines.ts`, `clock.ts`, `fixtures/**`)

- Compile: `heardAt` (use it for every "what was this a reply to" decision), `judged` with
  `version` and a `null` result (say nothing about the code; let a later "I'm done" judge again),
  `reviewed` with `version` (ignore a review for an older version).
- `hiddenTests` is recorded only when all tests pass. A failed attempt updates no check (the edge
  case "caught by a hidden test" note stays).
- Fixtures: example 1 is `"abcbde"` → 4, labels use double quotes, the "abba" line reads
  `What does your code return for "abba"?`. Keep `SCENARIO_A` / `SCENARIO_B` in step with the
  controller's expectations (the session owner reads them).
- Your earlier decisions are accepted: the step-2 rule as you wrote it, two follow-ups when more
  than ten minutes remain, the wrap-up wording, the safety timeouts.
- Review target: read `docs/interview-research.md` again and walk each of its nine findings
  through the engine as a scripted test if one does not exist yet.

## Session controller (the rest of `src/session/**`)

- Compile: `heardAt` on every utterance event (the transcript line's time); `judged` with
  `version`, and `result: null` when the runner itself failed (replacing the current "do not
  dispatch" workaround); `reviewed` with `version`; `facts` with keywords and `avoid` (the
  problem's approach names plus their technique keywords) for `answerClarification`;
  `SessionDeps.cloudMode` / `voiceMuted`; `SessionView.headphones`, `wrapUp`, `report.note`;
  `MeterSnapshot.voice`.
- Call `speaker.prefetch` at start with the opening line and the canonical lines most likely to be
  spoken (take them from `lines.ts`).
- **Report generation must survive a busy cloud**: while the AI layer retries, show progress in
  `report.note`; when it finally fails, `error` says what happened in plain words and Retry works.
- **English coach**: only run `polishEnglish` on lines where the candidate explains something
  (not questions, not replays, not one-word answers); never show a tip whose `said` is longer than
  about 12 words or is the whole utterance; keep everything else for the report.
- While the cloud review is in flight, `mic` shows `'thinking'` if nothing else is happening.
- Privacy-log rows stay truthful with the new meter split (voice lines are not "cloud AI calls").

## Backend (`src/firebase/**`, `src/storage/**`, `src/telemetry/**`, config files)

- Compile: `deleteSummary`, `cloudReachable` (get an App Check token; true when one is issued;
  never rejects; no model request), meter `voice` / `avgVoiceMs` with `speak` kept out of `cloud`
  and `avgCloudMs` (and still listed in `byTask`).
- Anonymous sign-in currently fails with `auth/configuration-not-found`. Make sure that this state
  is quiet (one console line, no retry storm) and that sign-in is retried when the user explicitly
  asks to sign in.
- Add `**/*.map` to the hosting ignore list.

## Setup screen (`src/ui/setup/**`, `src/ui/components/**`)

- Compile: use `services.onOnDevice`, `runner.lastError`.
- **Do not show topics in the problem rows by default** (finding 9). Keep the topic filter; add a
  small "Show topics" switch, off by default, for people who want to choose by topic.
- Let the problem list use the height the column has (at 1556×784 a third of the page was empty
  below it).
- The Cloud row now reflects `readiness.cloud()` = App Check reachability; word it accordingly
  ("Firebase is reachable…"), and do not promise that the cloud model will answer.

## Interview room (`src/ui/room/**`)

- Compile: use `view.wrapUp` for "Skip to report" and `view.headphones` in the start overlay.
- **Hybrid meter**: show on-device and cloud inference, and the voice separately
  (`⚡ 21 on-device · ☁ 2 cloud · 🔊 9 voice lines`); the panel explains that the voice reads
  the interviewer's lines and is not counted as cloud inference.
- **Checklist card**: an item with no state is unticked; never tick from the detail text.
- **Microphone states**: when the permission prompt is open or was dismissed, the pill and a short
  hint say what to do ("Allow the microphone in the address bar, or type instead").
- Fixtures: example `"abcbde"` → 4; `"abba"` in double quotes; the buggy version fails 4 of 13.

## Report and history (`src/ui/report/**`, `src/ui/history/**`)

- Compile: `MeterSnapshot.voice`; `backend.deleteSummary` for Delete in History.
- "Where the AI ran": on-device vs cloud inference, with the share computed over those two only;
  voice lines listed separately.
- Show `report.note` while generating (the cloud may take several attempts).
- Fixtures as in the room section.

---

## Addendum (after the first wave 2 attempt was cut off)

- **Voice telemetry moved to the Speaker.** `AiClient.speakStream` records nothing. `createSpeaker`
  takes optional `meter` and `sessionClock` and records one `speak` CallRecord per line actually
  played with the cloud voice (see `src/contracts/factories.ts`). AI layer: remove any `speak`
  recording from `speakStream` (keep it for the non-streaming `run('speak')` if that still exists).
  Speech: record as described; prefetch records nothing.
- `vite.config.ts` now writes hidden source maps (no `sourceMappingURL` comments in bundles).
- Synced summaries of pasted or generated problems carry "Your own problem" instead of the title.
