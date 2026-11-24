# v0.3 brief: speech (own the microphone, clips, VAD, Chinese hold, mic check)

Owned paths: `src/speech/**`.

The app opens the microphone ONCE, in the Start click, and one track feeds three consumers: the
draft recogniser (live captions), a 16 kHz mono PCM ring buffer (clips for Gemini Nano to hear),
and an energy VAD (`lastVoiceAt`, the clock the session's floor runs on). The session decides when a
turn ends; you report segments, interim text, voice activity and audio, and never lose words.

Read: `docs/briefs/iter2/README.md`, `acceptance.md`, `CLAUDE.md`; `src/contracts/speech.ts`
(v0.3: `SpeechInput.start` doc, `lastVoiceAt`, `clip`, `audio`, events `voice` / `audio`,
`AudioPath`, `ZhReadiness`, `ZhHold`, `ZhHelp.endHold / warmUp / readiness / onReadiness`,
`MicCheck`, `MicCheckResult`), `factories.ts` (`CreateMicCheck`), `src/types/chrome.d.ts`
(`start(track)`, `unspokenPunctuation`, `quality`). Today: the app never calls getUserMedia
(diag-speech (b)); `stt.ts:65` + `turnTaking.ts:166-182` abort the recogniser on a stall (words
lost); `zhHelp.ts:80-92` refuses a translator that is not yet downloaded and drops the Chinese;
`phrases.ts` boost 3. Measured on the owner's Chrome 158: `start(track)` works with
`processLocally` true and false (track from getUserMedia or WebAudio); on-device quality is
`command` only; in continuous mode the last sentence is NEVER finalised by silence (6 s later
still no final; it comes only after `stop()`) — interim results arrive all along and stop exactly
when the speech stops; `unspokenPunctuation = true` loses the second sentence of a two-sentence
clip and delays every final to `stop()` (decision: leave it OFF; punctuation comes from hearing);
phrases with boost 5.0 are accepted with `start(track)`; on an origin that never used it,
`available({langs:['en-US'], processLocally:true})` says `downloadable` and `start()` fails with
`language-not-supported` until `SpeechRecognition.install(...)` runs inside a user gesture (it then
returns true at once); an `AudioContext` starts `running` on an origin with mic permission but
`suspended` on one without, until `resume()` in a click; zh-CN on-device speech pack is installed;
tag `cmn-Hans-CN` also available (device-measurements.md, addendum 11:30).

Stubs you replace: `ITER2-STUB(speech)` in `stt.ts`, `zhHelp.ts`, `index.ts` (`createMicCheck`).

## Build
- **Capture** (new, e.g. `capture.ts`, `capture.worklet.ts`, `vad.ts`, `wav.ts`): the FIRST
  statement of `start()` (no await before it) is
  `getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })`,
  once per interview (restarts and the Chinese hold reuse the track; `stop()` ends it). In the same
  synchronous part of the click (before any await): `SpeechRecognition.install({ langs: ['en-US'],
  processLocally: true })` when the last known availability (probe it at construction / room load
  and cache it) is not `available` or unknown (same for the zh tag when the hold will use it), and
  create the `AudioContext` and call `resume()` on it. An
  `AudioWorklet` writes 16 kHz mono samples (resample from the context rate) into a ring buffer of
  90 s. Map the audio clock to `performance.now()` (`getOutputTimestamp()` / `currentTime`) so
  `clip(from, to)` cuts by `performance.now()` times. `clip` → WAV Blob (16-bit PCM, 16 kHz, mono),
  first 30 s of a longer range, null outside the buffer or when capture is not live.
- **VAD**: 20 ms frames, RMS energy against an adaptive noise floor (e.g. floor = slow minimum
  tracker, voice when energy > floor × 3 and above an absolute minimum), 100 ms attack / 300 ms
  hangover; emit `voice` on change; `lastVoiceAt()` = end of the last voiced frame. While the
  recogniser is paused for the interviewer's voice ('tts', no headphones) or for the Chinese hold,
  voice does NOT update `lastVoiceAt` and emits no `voice` events (the session must not count the
  interviewer or held Chinese; it pauses its close timers during a hold).
- **Recogniser**: `rec.start(track)` on every session open; if it throws, fall back to `rec.start()`
  and `audio.trackFed = false`. `unspokenPunctuation` stays OFF (never set it; `audio.punctuation`
  is false); `quality` untouched; `processLocally` as today; phrases from `setPhrases` (callable
  any time, applied at the next restart), boost 5, cap 100.
- **No word loss, no word twice**: an interim unchanged for 800 ms (shorter than the session's
  1.2 s close) is promoted to a `segment` WITHOUT aborting the recogniser (remove the stall abort);
  remember which result indexes (and how many of their words) were promoted, and when the
  recogniser later finalises one of them emit only the words beyond what was already emitted
  (usually none). Words still in the interim at `end` are kept (as today); a restart starts a new
  index space, so clear the promoted set only after flushing.
- **Fallbacks**: getUserMedia `NotAllowedError` → state `denied` as today; any other failure,
  or the worklet failing → `audio.capture = 'recogniserOnly'` with `reason` in plain English, the
  recogniser opens its own mic (iteration-1 behaviour), `clip` → null, `lastVoiceAt()` = the last
  interim/final change. Emit `audio` on every change.
- **Chinese hold**: `begin` gives the zh recogniser the shared track when capture is live (it
  runs `cmn-Hans-CN` or `zh-CN`, whichever `available` reports); `endHold()` returns
  `{ zh, en, clip, durationMs }` with `clip = clip(holdStart, holdEnd)`, `en` null when the
  Translator is missing or still downloading (never throws for that; never drops `zh`).
  `warmUp()` starts the zh pack and Translator downloads inside the gesture (reuse `install`),
  idempotent, never throws; `readiness()` / `onReadiness()` from its monitor; `readyTranslator`
  awaits a pending create instead of failing.
- **Mic check (P1)** `createMicCheck({ ai, vocabulary })`: its own short capture (not the
  interview's), draft via the recogniser, on `stop()` (or 10 s) `ai.run('hearTurn', { audio,
  durationMs, vocabulary, purpose: 'turn' }, { engines: ['device'] })`; `heard` null with a plain
  `problem` when it cannot run; releases the mic on `dispose()`.

## Tests (name them after the items)
Acceptance 25 (getUserMedia once, `install()` and `resume()` in the same synchronous click when
needed, track reuse on restart, both fallbacks, no word loss on a stall, a promoted interim not
repeated by its late final, `unspokenPunctuation` never set)
and 3 (speech part: `endHold` with a missing translator returns the Chinese and the clip). Ring
buffer wrap and clip edges (exact sample counts, 30 s cut, rolled-out range → null); WAV header;
VAD on synthetic sine/noise frames (attack, hangover, adaptive floor, no updates and no `voice`
events while paused for 'tts' or the Chinese hold); zh readiness transitions. Use the fakes in
`src/speech/testing/` (extend them: fake `getUserMedia`, fake worklet port).

## Do NOT
Decide turn ends or call the policy. Send audio anywhere (the mic check calls `hearTurn` with
`engines: ['device']` only). Open the microphone outside a user gesture. Edit session or AI files.

Final report: the README's format.
