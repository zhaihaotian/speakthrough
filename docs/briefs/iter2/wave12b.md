# Iteration 2, wave 12b (2026-11-26): hearing with Whisper on this computer's GPU

Base: the uncommitted wave-12 tree plus the lead's contract edits for 12b
(`git diff src/contracts`: `LOCAL_SPEECH_SERVER`, `speechServerAllowed`, `Readiness.speechServer`,
`hearTurn.out.engine`, `TranscriptLine.heardWith`).

## Why
The owner: recognition is the main problem ("识别效果太差了"), and "use the GPU, serve a model, give
it an API". Done by the lead: `tools/speech-server/` (faster-whisper, Whisper large-v3-turbo,
float16 on CUDA, `127.0.0.1:8770`, `POST /transcribe?lang=en|zh|auto&prompt=…` with a 16-bit WAV
body → `{ text, language, ms, model, audioSec }`, `GET /health`). Measured on the owner's RTX
3060 Ti with the accented test clips: 20 s of speech in 0.28-0.33 s, every word right (Gemini Nano
0-4 % wrong, Chrome's on-device recogniser 35-97 % wrong); a Mandarin sentence word for word in
0.4 s (Nano got half of its meaning).

## Decisions
H1. **Turn hearing** (`src/ai/direct.ts`, `hearTurn`): when the server is known to be up, the clip
    goes to it first: purpose `turn` → `lang=en` (an English turn is never turned into Chinese; a
    Chinese word inside comes out in English or as Chinese characters, both fine), `zhHold` →
    `lang=zh`. `prompt` = "A Python coding interview." + the problem title + up to 40 vocabulary
    words, at most 500 characters. Same deadline and abort signal as today; the `hearingProblem`
    sanity check applies. `zh`/`mixed` from `detectLang` as today; for those the English meaning
    still comes from Gemini Nano's meaning prompt on the same clip when Nano can take audio; when it
    cannot, `text` = the transcript and `original` = the transcript (the session's how-to-say turns
    it into English, wave 12 S4). `engine: 'whisper'`. Server error, timeout or empty text → Nano
    exactly as today (`engine: 'nano'`), within the same deadline. Source stays `on_device`.
    Speculative calls go to the server too (it is fast); an aborted one is just dropped.
H2. **Server state** (`src/ai`): `Readiness.speechServer()` probes `GET /health` (1.5 s). Only
    where `speechServerAllowed(location.hostname)`. The direct client keeps a cached state: probed
    at creation, re-probed after a failure at most once per 30 s. Never another URL.
H3. **Live captions** (`src/speech`): when the server is up, the open turn's audio so far is sent
    every 1.2 s while voice is active (one request in flight at a time, the latest audio up to
    30 s; `lang=en`, the same prompt), and its text replaces the interim draft shown in the bubble
    (`interim` event). Chrome's recogniser keeps running for the segment/final events, `speechStart`
    and as the fallback; nothing about turn closing changes. If this cannot be done cleanly inside
    `src/speech` (the clip of the open turn is not reachable there), report it instead.
H4. **Session** (`src/session`): `heardWith` on candidate lines from `hearTurn.out.engine`; the
    Chinese hold passes the server's Chinese (`original`) to `howToSay` as `zh`.
H5. **UI** (`src/ui`): Setup's readiness list gets a row "Speech recognition": "Whisper on this
    computer's GPU (local server)" when `speechServer()` answers, else "Gemini Nano in Chrome" (or
    what is true today). The line hover/label names the engine that heard it. Every sentence true.
H6. Tests for each, with a fake server (no network in unit tests).

## Rules
As in wave12.md (exclusive paths, no `.env*`, no console, no dev servers, no `pkill -f`, no git).
