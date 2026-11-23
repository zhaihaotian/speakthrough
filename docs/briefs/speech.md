# Brief: speech (`src/speech/**`)

You build speech in and out: always-on on-device speech-to-text, the interviewer's voice, and the
hold-key Chinese helper.

Read: `CLAUDE.md`, `src/contracts/speech.ts`, `ai.ts` (`speak`, `speakStream`), `factories.ts`,
`src/types/chrome.d.ts` (ambient types for SpeechRecognition, Translator, LanguageDetector),
`src/shared/emitter.ts`; `docs/ARCHITECTURE.md` section 1 (Speech, Chinese help) and section 5;
`docs/SPEC.md` section 4.9.

## Exports (`src/speech/index.ts`)

`createSpeechInput: CreateSpeechInput`, `createSpeaker: CreateSpeaker`, `createZhHelp: CreateZhHelp`.

## Speech input (`stt.ts`, `turnTaking.ts`)

- `SpeechRecognition` (fall back to `webkitSpeechRecognition`), `lang = 'en-US'`,
  `continuous = true`, `interimResults = true`. Use `processLocally = true` when
  `SpeechRecognition.available({ langs: ['en-US'], processLocally: true })` says `'available'`;
  otherwise recognise without it and report `local = false`.
- `phrases` (contextual biasing) only works with `processLocally`; set it inside try/catch.
- The recogniser session ends by itself about every 60 seconds and after silence: restart on
  `end` unless `stop()` was called, with a short backoff if restarts fail repeatedly. Map
  `not-allowed` / `service-not-allowed` to state `'denied'`; `no-speech` and `aborted` are not errors.
- Turn-taking is its own pure module with injected timers: recogniser finals are merged into one
  utterance until the speaker has paused for about 1000 ms, then `final` fires once. Very long
  speech is flushed at about 45 seconds. `interim` carries the merged text so far plus the current
  interim words. `speechStart` fires when the candidate begins to speak.
- `pause(reason)` / `resume(reason)` are reference-counted by reason. While paused nothing heard
  is ever emitted, including text that the recogniser finalises after the resume for audio it heard
  during the pause; for `'zh'` the recogniser must be fully stopped (Chrome runs one at a time).
  Listening recovers within about half a second of the last resume.
- `install()` wraps `SpeechRecognition.install({ langs: ['en-US'], processLocally: true })`.

## Speaker (`tts.ts`)

- Cloud voice: `deps.ai.speakStream(text)` yields audio chunks (`audio/L16;codec=pcm;rate=24000`
  raw 16-bit mono PCM, or a complete `audio/wav`). Play through Web Audio, scheduling chunks back
  to back as they arrive, so the voice starts on the first chunk. `rate` maps to `playbackRate`.
- If no cloud audio has arrived within about 1500 ms, or offline (`deps.online()` false), or the
  stream fails before playing anything, speak that line with `speechSynthesis` instead (prefer an
  `en-US` voice with `localService`; one sentence per utterance: Chrome cuts network voices at about
  15 seconds). Report which voice spoke in `SpokenInfo.voice`.
- Cache decoded audio by text (about 50 lines) so replays and repeated canonical lines start at once.
- `speak()` cancels whatever is playing. `stop()` is immediate. `setMuted(true)`: nothing plays,
  `speak()` resolves at once with voice `'none'`. `setVoice('browser')` skips the cloud.
- Audio must be created from a user gesture: create or resume the `AudioContext` lazily on the
  first `speak()` and tolerate a suspended context (fall back to `speechSynthesis`).

## Chinese help (`zhHelp.ts`)

- `begin(onInterim)`: a `zh-CN` recogniser with `processLocally = true` and interim results.
  `end()`: stop, wait up to about 800 ms for the last final, translate with the Chrome
  `Translator` API (`sourceLanguage: 'zh'`, `targetLanguage: 'en'`; keep one translator instance).
- `availability()` / `install(onProgress)` for the zh-CN speech pack and the translator
  (`Translator.create` with a `monitor` for download progress; needs a user gesture).
- `isChinese(text)`: `LanguageDetector` when available, else a CJK Unicode-range ratio.
- Never send Chinese to a language model: Gemini Nano reports `unavailable` for Chinese input.
- When an API is missing, reject with an `Error` whose message is plain English a user can read
  ("Chinese help needs Chrome's on-device translator, which this browser does not have.").

## Tests

Pure logic gets real unit tests: turn-taking (merge, pause timing, long-speech flush), the
pause/resume reference counting and the "nothing leaks from a pause" rule with a fake
`SpeechRecognition` class installed on `globalThis`, the restart and error mapping state machine,
the sentence splitter, PCM → AudioBuffer / WAV helpers, the cloud → browser fallback timing with a
fake `AiClient`, fake `AudioContext` and fake `speechSynthesis`, `isChinese`, and `zhHelp` with fakes.

Done when `npx vitest run src/speech` passes and `npx tsc --noEmit 2>&1 | grep '^src/speech/'` is empty.
