# Iteration 2, wave 11 (2026-11-25): Private mode is removed

Base: `1f033fa` (wave 10) plus the lead's uncommitted contract edits (see `git diff src/contracts`).
Nothing is committed until every package is done, so `npx tsc --noEmit` shows errors in other
packages while you work: look only at the errors under your own paths.

## Why
The owner's decision today: Private mode is deleted. Its replies are the built-in rule lines the
owner rejected in wave 10, and the owner has no use for the mode. One way to run an interview is
left: hybrid (Gemini Nano on the device hears each turn; the cloud model writes each reply).

## What is removed
1. The mode. `InterviewMode` is `'hybrid'` only. `Settings.interviewMode` is gone: there is nothing
   to choose, the app always starts a session with `interviewMode: 'hybrid'`.
2. Everything that exists only for that mode:
   - the Private card, its copy, its "why it cannot be chosen" reasons, the "blocked" state;
   - the device-only voice rule (`SpeakOpts.deviceOnly` is gone from the contract), the text-only
     interviewer (a browser with no device voice), its system line and its copy in Setup, the room
     and the report;
   - the lock `AiDeps.cloudBrainAllowed` (gone from the contract): `interviewerTurn` may always use
     the cloud engine;
   - every branch `mode === 'private'` and every `privateMode` prop.

## What stays (do not delete, do not change its behaviour)
- The v0.3 turn path. `SessionDeps.interviewMode: 'hybrid'` marks it; absent or null is still the
  iteration-1 path that old tests use.
- Layer 1 wording a reply when no model engine can be asked (`rulesMaySpeak` absent or true): the
  rule-only client (`?fake=1`, the e2e test) and a hybrid interview whose engines are all gone for
  good. The policy does not change in this wave.
- `routing.deviceBrain` and the device leg of `interviewerTurn` (hybrid after a switch, the evals).
- Cloud mode: no usable on-device model and the user agreed (`Settings.cloudModeAccepted`,
  `SessionDeps.cloudMode`, `AiDeps.cloudAllowedForPrivate`). Same behaviour as today.
- `SpeakOpts.localOnly` (offline, instant voice) and `Speaker.deviceVoice()` (Setup's sentence about
  an online browser voice).
- The candidate's audio never goes to the cloud (`AUDIO_TASKS`), in any state.
- The names `PRIVATE_TASKS` and `cloudAllowedForPrivate`: they are about private data, not the mode.

## Decisions by the lead

### ui (`src/ui/**`)
1. Setup, step 3 "Interviewer": no radio cards. In their place one block that is not a control,
   headed "How the interviewer runs", with the hybrid sentence (`hybridCopy`).
   - With a usable on-device model nothing is asked and Start needs only a problem.
   - When the model is known not to be usable (not while checking): a checkbox in that block with
     today's cloud-mode agreement (`cloudConsentLabel(model.state)`); it sets `cloudModeAccepted`.
     Start stays disabled until it is ticked, and the blocker sentence says so. The existing rule
     "the agreement is cleared once this laptop runs the model itself" stays.
2. `PrivacyMode` is `'hybrid' | 'cloud' | 'checking' | 'unchosen'`: model available → `hybrid`;
   checking → `checking`; otherwise `cloud` when agreed, else `unchosen`. `shownMode` goes.
3. Every sentence must be true (repository rule 9). Two hybrid sentences are false since wave 10
   and must be replaced: "If the cloud is slow or offline, the built-in replies take over." and
   "When the cloud is slow, the built-in replies take over." What happens now: the interviewer asks
   the cloud again; with no answer it says nothing and one line on the screen says so. Suggested:
   "If the cloud does not answer in time, the interviewer says nothing and a note on the screen
   tells you." Check the room's own banners and notes (`src/ui/room/format.ts`) for the same claim.
4. The on-device model's readiness row no longer offers Private mode. Say what the model does now:
   it hears each turn on this laptop, helps with Chinese and coaches the English.
5. Remove: `privateCopy`, `privateReason`, `privateVoiceLine`, `PRIVATE_FOLLOW_UP`, the `private`
   and `blocked` branches, `privateStep`, `PRIVATE_VOICE_REASON`, `TEXT_ONLY_REASON`,
   `TEXT_ONLY_VOICE_TITLE`, `SetupHeader`'s `onLaptop`, `SetupDemo`'s `?mode=`, the report's
   device-only replay branch, and what only they use.
6. An archived record saved before this wave can hold `interviewMode: 'private'`. History and the
   report must open such a record without failing (one test).

### session (`src/session/**`, policy, testkit and fixtures included)
1. `isV3(mode)` is `mode === 'hybrid'`. No branch on `'private'` anywhere.
2. Voice: no device-only lines, no text-only interviewer, no `TEXT_ONLY_NOTE`, no device-voice check
   at Start if it served only that. Hybrid and cloud-mode voice behaviour is unchanged.
3. Brain: hybrid starts on the cloud; the private branch goes. `modelAskable`, `offlineOnly`, the
   switch rules and the retry rules are unchanged.
4. Wave 5, decision 7 (in private mode one sentence of the cloud's code check may open the
   follow-up): find out whether that path is private-only. Private-only → remove it with its tests.
   Shared → keep it.
5. Tests. A test whose subject exists only in Private mode is deleted and listed in the report. A
   test that used `'private'` as a short way to get "layer 1 words the replies" and whose subject
   still holds when no engine can be asked is moved to hybrid with no engine (the way track R and
   the "no brain" replay do it), with its assertions unchanged. A test over both modes keeps its
   hybrid half.
6. The policy's behaviour does not change; only comments and test names that say "private mode".

### speech and ai (`src/speech/**`, `src/ai/**`)
1. speech: remove the device-only path from `tts.ts` and `browserVoice.ts` and its tests. A call
   without `deviceOnly` must behave exactly as before: every other speech test passes unchanged.
   `deviceVoice()` stays.
2. ai: `direct.ts` lets `HYBRID_TASKS` use the cloud always; `cloudBrain` leaves `testing.ts`; the
   privacy matrix loses its private column and keeps every other cell; a test still proves that
   `AUDIO_TASKS` are refused in the cloud in every state. Prompts and evals do not change (the
   comment in `evals.ts` about the lock does).

### lead (`src/contracts/**`, `src/app/**`, `e2e/**`, `docs/**`, `README.md`, `CLAUDE.md`)
Contracts (done), services (settings load drops a stored `interviewMode`), the replay driver and
its tests, the e2e test, and the current-state documents. Old briefs are history and stay as written.

## Rules
- Paths are exclusive. Nobody but the lead edits `src/contracts/**`, `src/app/**`, `e2e/**`, docs.
  If you need a contract change, say exactly what under "Requests" and build your side behind it.
- Do not weaken a test of behaviour that stays. Every deleted test is listed with its reason.
- Never open `.env*` files, never read the browser console, no dev servers, no `pkill -f`.
- Do not change git state. Write the full report to `<scratch>/iter2/wave11/<package>-fix.md`:
  what changed (file:line), tests deleted, moved and added, what you ran, requests to the lead.
- Before reporting: `npx tsc --noEmit` shows no error under your paths, and your package's tests
  pass (`npx vitest run <your dirs>`). Say what you ran and the counts.
