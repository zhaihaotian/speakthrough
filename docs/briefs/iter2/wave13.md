# Wave 13: the final cleanup (one path, no fallbacks, no needless options)

Base: `f97e987` on `feat/v0.3-conversation`. This is the last code wave before the demo video.
Read this whole brief before you start. Root `CLAUDE.md` rules still apply (file size, no secrets,
never open `.env*`, never copy the owner's own session words into the repo).

## The owner's decisions (final, do not argue them, do not re-add anything they forbid)

1. **The interviewer is the model-led lead policy** (`src/session/lead/**`, task `interviewerAct`).
   The rule policy (`src/session/policy/**`), the old brain (`interviewerTurn`, `brainGuard`,
   `brainPrompt`, `src/ai/evidence/**`, rule-era tasks: classifyUtterance, classifyApproach,
   answerClarification, interviewerReply, pickHint, pickFollowUp) and everything that exists only
   for them are DELETED, with `?interviewer=rules`, `?fake=1`, `?cloud=1`, `noModel`, the evidence
   replay harness and the device-brain / private-mode leftovers.
2. **No fallbacks anywhere.** Nothing switches to another engine, model, voice, mode or a
   code-written replacement line when something is missing, slow or fails. A retry of the SAME
   call (same model, same engine) is allowed; after that the failure is shown plainly (an error
   line, a red Setup row, Retry button). No offline mode, no degraded report, no "type instead".
3. **Every machine has Gemini Nano.** Setup gets everything ready BEFORE the interview: Gemini Nano
   downloaded, microphone allowed, Python loaded, connection to Gemini ok, the chosen speech engine
   answering. Start stays disabled until all of them are ready. A machine without Nano gets a red
   row "Speakthrough needs Chrome with Gemini Nano" and cannot start.
4. **One speech engine per interview, chosen by the user in Setup**: `'whisper'` (Whisper
   large-v3-turbo on their own GPU, `tools/speech-server`, `http://127.0.0.1:8770`, allowed from
   ANY origin, including `https://speakthrough-ce8dc.web.app` and `.firebaseapp.com`) or `'nano'`
   (Gemini Nano audio input, `hearTurn`). Saved in Settings as `speechEngine`. That engine does
   everything heard in the interview: live captions, the final text of each turn, Chinese help,
   the Setup mic test. No Chrome Web Speech recogniser at all (it measured 35-97 % word errors here
   and used Chrome's cloud service when its pack was missing). No mixing, no switching.
5. **The interviewer's voice is Gemini TTS only** (`gemini-3.8-flash-tts`, voice Kore). No
   browser speechSynthesis, no device voice, no voice choice, no mute toggle. The speaker's
   AudioContext is created in the Start click. A failed line is retried once (same request),
   then the caption stands with a short error note.
6. **One model per AI task, no chains. Device tasks `ONLY_ON_DEVICE`, cloud tasks `ONLY_IN_CLOUD`;
   no `PREFER_*` mode anywhere.** The final table:

   | Task | Mode | Model | Who calls it |
   |---|---|---|---|
   | interviewerAct | ONLY_IN_CLOUD | gemini-3.8-flash, thinkingBudget 0 | lead policy, every closed turn |
   | hearTurn | engine chosen in Setup | Whisper server or Nano (Prompt API audio) | captions, turn text, Chinese hold, mic test |
   | refineTurn | ONLY_ON_DEVICE | Gemini Nano | every spoken turn, background priority |
   | polishEnglish | ONLY_ON_DEVICE | Gemini Nano | live English tip after a turn, background |
   | howToSay | ONLY_IN_CLOUD | gemini-3.8-flash | Chinese help (input may be Chinese only) |
   | coachTurns | ONLY_IN_CLOUD | gemini-3.8-flash | report, in parallel with finalReport |
   | reviewCode, finalReport, generateProblem | ONLY_IN_CLOUD | gemini-3.8-flash | report, problem generation |
   | speak | ONLY_IN_CLOUD | gemini-3.8-flash-tts | interviewer voice |

   Remote Config may still change the model name of a task (that is configuration, not a
   fallback), but never adds a second model or a second mode.
7. **No needless options.** Setup keeps: requirements, the speech-engine choice (with a one-line
   test), the problem picker (bank search + difficulty + Surprise me, Paste, Generate), Google
   sign-in for history, Start. Gone: format radio (fixed: 45-minute Google style), strictness,
   "Let me run code" (always on), voice choice, headphones tick and the headset guess, demo-mode
   checkbox, show-topics toggle, cloud-consent checkbox, report-consent dialog, the second Start
   overlay in the room, the mic on/off toggle, the voice mute toggle, the typed-answer box, the
   engine banner, the "Cloud mode" tag, the Rules column / rule badges. The microphone waits while
   the interviewer speaks (the headphones=false behaviour becomes the only one); there is no
   barge-in setting.
8. **No privacy promise in the product.** Remove "your audio never leaves the device / never
   uploaded / heard on this computer" copy from Setup, room, report and the meta description. The
   call log may stay as a plain list of calls ("⚡ on device" / "☁ cloud"), without privacy framing.
9. Dev-only switches stay dev-only and invisible in production: `?evals`, `?lab=voice`
   (rebuild its engine list to Whisper + Nano only, or delete it), `?demo=…` (gate behind
   `import.meta.env.DEV`), `window.__speakthrough*`. Typed input survives only as the test API
   `actions.say` used by tests and the replay driver.

## Speech design (from the map, adopt it)

- `src/speech/micInput.ts` replaces `createSpeechInput`: opens the one capture track in the Start
  click; states off / starting / listening / paused / denied / error; events 'voice' and 'state';
  keeps `lastVoiceAt`, the 16 kHz ring buffer and `clip()`. Pause/resume only gate the VAD.
- `src/session/liveHearing.ts` (captioner): while a turn or a Chinese hold is open, re-hears the
  growing audio with the chosen engine every ~1 s (Whisper) / ~1.5-2 s (Nano), only when new voice
  arrived, one call in flight, freezing text at a pause once the open tail passes ~25 s (Whisper) /
  ~12 s (Nano). When the VAD reports the voice ended, a caption fires at once; the caption that
  covers `lastVoiceAt` IS the turn's final text (the close re-hears only a tail that came after it,
  at interactive priority). Captions run at `speculative` queue priority; `refineTurn` and
  `polishEnglish` at `background`.
- End of turn: VAD silence only, threshold stays as today (closeAfterMs of the latest caption);
  the 45 s cap and Ask stay.
- Chinese help: the hold is heard by the same engine (Whisper `lang=auto`, Nano plain transcribe);
  `howToSay` gets the Chinese text (no Translator, no LanguageDetector, no zh speech pack, no Nano
  "meaning" second prompt).
- Delete: `stt.ts`, `sttSession.ts`, `sttResults.ts`, `sttAudio.ts`, `turnTaking.ts`,
  `phrases.ts`, `zhHelp.ts`, `zhCapture.ts`, `zhReadiness.ts`, `zhMessages.ts`, recogniser parts
  of `env.ts`, `browserVoice.ts`, `deviceVoice.ts`, `echo.ts`, `turnAudio.ts` (merged), the
  draft-stands / heardFitsDraft / Translator / engine-mixing branches in `hearing.ts`,
  `turnClips.ts`, `turnWordless.ts`, `turns.ts`, `turnSettle.ts`, `turnText.ts`, `turnFlow.ts`,
  `zhFlow.ts`, `coach.ts`, `controller.ts`, `mic.ts`, `v3.ts`, `voice.ts`, `voiceDevice.ts`,
  `core.ts`, `memory.ts`, `reportBuilder.ts`.
- `src/ai/directHear.ts`: route to exactly the engine named in the call; Whisper turns use
  `lang=auto` only for the Chinese hold, `lang=en` for turns; never Nano after Whisper.
- Whisper from any origin: remove `speechServerAllowed`; fetch with `targetAddressSpace:
  'loopback'`, `mode: 'cors'`; the first probe happens from a click ("Connect" on the Whisper card)
  so Chrome's local-network prompt appears there; afterwards re-probe every 3 s while the Whisper
  card is selected. Tell "server not running" from "permission blocked" with
  `navigator.permissions.query({ name: 'loopback-network' })` in try/catch (never query
  `local-network-access`). The server (`tools/speech-server/server.py`) answers OPTIONS and puts
  `Access-Control-Allow-Origin: <exact origin>` + `Vary: Origin` on EVERY reply, allowed origins:
  the two hosted origins, `http://127.0.0.1:5173`, `:5175`, `:5176`, `http://localhost:5173`, the
  e2e port. Add a one-command setup+start script (`tools/speech-server/setup.sh` creates the venv
  with uv if missing, then runs the server) and a README section.

## Lead policy: no code-written replacement replies

`lead/policy.ts` NEUTRAL_LINE ("Sorry, could you say that again?"), the `judgeLine` used when the
judged act is null, and the fixed texts used when `reply` is empty (RUN_TESTS_LINE, the wrap-up
line, GOODBYE_LINE) are replacement lines. Replace them with: retry the same `interviewerAct` call
once; if it still has no usable reply, the room shows a plain system note ("The interviewer could
not answer. Say it again or press Ask.") and nothing is spoken. Scripted moments that are not
replacements stay (opening line with the problem, time warnings, time's up, the end of the
interview).

## Report

The report is always written right after the interview by cloud Gemini (finalReport + reviewCode +
coachTurns in parallel). Delete the consent dialog, the deferred/offline report, the local
fixed-rule report (`localScores.ts` and its UI), "Use the on-device report", the report-source
badges. Retry of the same call stays.

## Done means

- `npx tsc --noEmit -p tsconfig.app.json` (or the project's tsc command) clean, `npx vitest run`
  green, `npm run build` green (it runs the secret check), the Playwright e2e rewritten to drive
  the lead policy with a scripted fake `interviewerAct` and a fake engine (no rule policy) and green.
- `grep -rniE "fallback|instead of|type instead|browser voice|speechSynthesis|webkitSpeechRecognition|PREFER_ON_DEVICE|PREFER_IN_CLOUD|never leaves|on this device by fixed rules|cloud mode" src` returns
  nothing that describes a live behaviour (comments that say "no fallback" are fine).
- Nothing pushed, nothing deployed. Commit locally only when the lead says so.
