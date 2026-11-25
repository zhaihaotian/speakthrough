# Speakthrough — Architecture & parallel build plan (v0.2, updated for v0.3)

> 2026-11-25, waves 10 and 11: sections 9 and 10 now describe the build after them. The cloud model writes every reply to what the candidate said; layer 1 steers and says only lines that are not a reaction (9.2). Private mode is removed: there is one way to run an interview (9.7). Older text that names Private mode is history.

> 2026-11-24, v0.3 (iteration 2), updated after wave 8c (commit `f6a6e44`): the conversation was rebuilt in three layers (rules, ears, brain). **Sections 9 and 10 describe the live path and the device measurements; read them first.** Sections 1–8 are the iteration-1 plan. They stay for history and for the parts v0.3 did not change (stack, Firebase gotchas, App Check, runner, Firestore). Where they describe the old conversation path, a "v0.3" note says so. The decisions in force are listed in `docs/iter2/decisions.md` (section "Waves 4 to 8c"); the measurements are in `docs/iter2/device-measurements.md`; open items in `docs/iter2/backlog.md`.

> 2026-11-23: the contracts in section 3 now live in `src/contracts/` (one folder, lead-owned) and are the source of truth; where this document and the code differ, the code wins. Agent rules and the ownership table are in the root `CLAUDE.md`. Changes from the draft: `Approach.tier` replaces `optimal`, hints are a 4-rung object (level 1 is generic), tests may use `argsPy`, every problem carries a `slowSolution`, Pyodide is served from our own origin (`public/pyodide`, copied at install), and the judge logic is one Python file (`src/runner/harness.py`) shared by the browser worker and the bank check.

Audience: the coding agents that will build the app in parallel. Product requirements live in [SPEC.md](SPEC.md); the visual target is [mockup.html](mockup.html). UI text must be English.

## 1. Stack

Matches the official Chrome sample and the strongest other entries.

- Vite 8 + React 19 + TypeScript (strict; pin TS 5.9 if TS 7 tooling causes trouble), single-page app, deployed to Firebase Hosting with an SPA rewrite.
- **Firebase JS SDK `firebase@13.4.0`**: `firebase/app`, `firebase/ai`, `firebase/app-check`, `firebase/remote-config`, `firebase/auth`, `firebase/firestore`.
- Code editor: **CodeMirror 6** via `@uiw/react-codemirror` + `@codemirror/lang-python`. It is small, needs no worker setup, and an interview pad doesn't want autocomplete. Monaco is about 100 MB and needs worker setup.
- Python execution (**P0** since 2026-11-23): Pyodide in a module worker, pinned version from jsDelivr, preloaded during Setup and cached so it works offline. **Run** executes the visible examples plus user-added inputs (stdout, return value, traceback). **I'm done** (button or spoken) runs the hidden tests silently with a per-test timeout; the `large` test is timed against the reference solution in the same worker (more than 10x slower = "too slow"). Kill runaway code with `worker.terminate()` and restart the worker. **Do not** enable cross-origin isolation headers: they can break the reCAPTCHA scripts that App Check needs.
- Speech: Web Speech API `SpeechRecognition` with `processLocally = true` (on-device) when available; `speechSynthesis` for the interviewer voice. *v0.3: the app owns the microphone and feeds the recogniser with `start(track)`; Gemini Nano hears each closed turn (section 9).*
- *v0.3: the Translator path below is kept only for machines without Nano audio input. Elsewhere the held audio goes to Nano's audio input, which gives the English meaning (section 9.9). The note "never send Chinese text to Nano" still holds; Nano now hears Mandarin audio instead.* Chinese help ("How to say it", SPEC §4.1 rule 7): while the hold-key is down, stop the `en-US` recognizer and start a `zh-CN` one (`processLocally = true`; one recognizer at a time); on release, translate with the Chrome **`Translator`** API (zh → en, on-device), then `howToSay` on Nano rewrites it as spoken interview English with 1–2 alternatives. **Never send Chinese text to Nano**: `LanguageModel.availability` returns `unavailable` for `languages: ['zh']`. Install the `zh-CN` speech pack and the zh→en translator during Setup (`Translator.create()` needs a user gesture). Typed Chinese goes through `LanguageDetector` first. The result never reaches the interviewer prompt.
- Tests: Vitest (unit, routing with fakes, prompt contracts with a mocked model), Playwright (E2E in cloud mode, plus a persistent-profile script that checks Nano really answers — see `scripts/verify-nano.mjs` in the PhiBao/callsheet entry).
- Dev tooling: install the official Firebase agent skills for Claude Code (`claude plugin marketplace add firebase/agent-skills` → `claude plugin install firebase@firebase`). This also brings the Firebase MCP server. The contest encourages using it.

### Firebase AI Logic gotchas (verified in the `@firebase/ai` source)

1. Which backend answered: read `response.inferenceSource` (`'on_device' | 'in_cloud'`). The ⚡/☁ badges and the Hybrid meter must come **only** from this field.
2. When `mode` is set, top-level `model`, `systemInstruction` and `generationConfig` are **ignored**. Put cloud settings in `inCloudParams`, and on-device settings in `onDeviceParams` (`createOptions.initialPrompts` holds the system prompt; `promptOptions.responseConstraint` holds the JSON schema). Use the same schema on both sides.
3. Pass **text-only** `expectedInputs`/`expectedOutputs` (`[{type:'text', languages:['en']}]`). The default also asks for image input; without the multimodal flag, Chrome then reports the model as unavailable and every call silently goes to the cloud.
4. `PREFER_ON_DEVICE` falls back only when the model is *unavailable*. If an on-device prompt throws or hangs, the error reaches us. Wrap every on-device call with a timeout plus `AbortSignal` and retry on an `ONLY_IN_CLOUD` model.
5. While the model is `downloadable`, calls go to the cloud and nothing starts the download. Call `initializeDeviceModel(progress)` from a user click (Setup screen).
6. Each call is a fresh Chrome session, so the system prompt is re-processed on every call and counts toward the 9216-token cap. Keep system prompts short.
7. Open bug firebase-js-sdk#10635: `ONLY_ON_DEVICE` silently uses the cloud when `LanguageModel` is missing. Check `'LanguageModel' in self` ourselves.
8. `getAI(app, { backend: new GoogleAIBackend(), useLimitedUseAppCheckTokens: true })`. Without limited-use tokens, protected models can return 403.
9. Probe `LanguageModel.availability()` ourselves with an 8-second timeout. Map the result to UI states — unsupported / unavailable / downloadable / downloading / available / not_responding — each with plain user text.
10. (v0.3) The hybrid adapter cannot carry **audio** to the on-device model: under `PREFER_ON_DEVICE` an audio request would go to the cloud without an error. So `hearTurn` (and the device leg of `interviewerTurn`) use Chrome's Prompt API directly (`DIRECT_TASKS` in `src/contracts/ai.ts`, session code in `src/ai/sdk.ts` and `src/ai/direct.ts`): a base session created once in the Start click, `clone()` per call. Gotcha 6 does not apply to these tasks.
11. (v0.3) Never use `promptStreaming` on the device. Aborting a stream leaves the generation running and blocks the single on-device model (one wait of 76 s was measured). Aborting a plain `prompt()` with an `AbortSignal` frees it at once.

### App Check

- Hosted: **reCAPTCHA Enterprise** (score-based Website key, challenges off, domains `<proj>.web.app` and `<proj>.firebaseapp.com`, never localhost). Call `initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(KEY), isTokenAutoRefreshEnabled: true })` before anything else.
- Local: `self.FIREBASE_APPCHECK_DEBUG_TOKEN = import.meta.env.VITE_APPCHECK_DEBUG_TOKEN ?? true`, only when `import.meta.env.DEV` is true. The token lives in a gitignored `.env.development.local`. A build check fails if `dist/` contains the token.
- Judges simply open the URL; on machines without Nano the app falls back to the cloud, so the judge path must be tested in a fresh Chrome profile.

### Reference code to copy patterns from

- `GoogleChromeLabs/web-ai-demos/firebase-ai-logic/src/main.js` (the only official hybrid sample). The same repo also has `prompt-api-session-compacting`, `speech-api-playground` and `streaming-markdown-html`.
- `firebase/agent-skills` → `skills/firebase-ai-logic-basics/references/usage_patterns_web.md`.
- Strong entries: LoheshM/buildhybridai-2026 (judge-path testing, dist token check), UBayouski/kept (fallback tests, availability states), palashpawar/verbatim (per-task mode table, Remote Config model chain).

## 2. Directory layout

*v0.3: this is the iteration-1 plan. The v0.3 conversation lives mainly in `src/session/turns.ts`, `turnText.ts`, `turnJoin.ts`, `turnWordless.ts` (turn assembler), `hearing.ts`, `turnFlow.ts` (the pipeline), `brain.ts` (engine switching), `outbox.ts`, `outboxRetry.ts`, `effectsLines.ts` (when a line plays), `voice.ts`, `voiceOnset.ts` (voice and barge-in), `zhFlow.ts`, `codeFacts.ts`, `src/session/policy/**` (layer 1, brief and supervisor), `src/shared/cutOff.ts` (the one cut-off rule), `src/speech/capture/` (microphone, ring buffer, VAD), `src/ai/direct.ts`, `src/ai/sdk.ts`, `src/ai/tasks/{hearTurn,interviewerTurn,brainPrompt,brainGuard,cues,spokenQuestion}.ts`, `src/app/devTrace.ts` and `src/runner` (`check`). Section 9 names the file for each idea.*

```
src/
  firebase/        init.ts (app, App Check, AI backend), remoteConfig.ts, auth.ts, db.ts
  ai/
    router.ts      task → InferenceMode + model, read from Remote Config, with defaults
    client.ts      runTask(): calls firebase/ai, records telemetry, validates JSON
    tasks/         one file per AI task: prompt builder + JSON schema + parser + fixtures
    packer.ts      builds the single-turn prompt under the on-device token budget
    readiness.ts   on-device model + speech availability, download progress
  speech/          stt.ts (push-to-talk + always-listening), tts.ts, turnTaking.ts, zhHelp.ts (hold-key Chinese → English)
  runner/          pyodide.worker.ts, run.ts (Run: examples + custom input), judge.ts (on "I'm done": hidden tests, timing), versions.ts
  session/         policy.ts (interviewer checklist + triggers, SPEC §4.2–4.6), clock.ts (time budget), store.ts (state), timeline.ts (events for report)
  content/         problems/*.json (built-in original problem bank with hidden notes)
  ui/
    setup/  room/  report/  history/  components/  theme.css
  telemetry/       meter.ts (on-device vs cloud counts, latency) → Hybrid meter
tests/  e2e/
```

## 3. Core contracts (write these first; every workstream codes against them)

*v0.3: the draft below is history. The real contracts are in `src/contracts/`. `TaskName` there adds `interviewerTurn` and `hearTurn`; `InterviewMode` is `'hybrid'` only (wave 11 removed `'private'`); `AiSource` adds `'rule'` (answered by deterministic code).*

```ts
// ai/tasks/types.ts
export type TaskName =
  | 'answerClarification' | 'classifyUtterance' | 'pickHint'
  | 'polishEnglish' | 'interviewerReply'                   // on-device by default
  | 'classifyApproach' | 'howToSay' | 'pickFollowUp'      // on-device by default (added 2026-11-23)
  | 'generateProblem' | 'reviewCode' | 'finalReport' | 'speak'; // cloud by default ('speak' = Gemini TTS)

export interface TaskSpec<I, O> {
  name: TaskName;
  buildPrompt(input: I, ctx: PackedContext): string;   // single-turn prompt
  schema?: object;                                     // JSON schema for structured output
  parse(raw: string): O;                               // validates; throws on bad output
  fallback?(input: I): O;                              // deterministic fallback if both fail
}

export interface AiResult<O> {
  value: O;
  source: 'on_device' | 'cloud';
  latencyMs: number;
  task: TaskName;
}

// session/timeline.ts
export type TimelineEvent =
  | { t: number; kind: 'utterance'; text: string; category?: string }
  | { t: number; kind: 'interviewer'; text: string; source: 'on_device' | 'cloud' }
  | { t: number; kind: 'code'; snapshot: string }
  | { t: number; kind: 'hint'; level: 1 | 2 | 3; text: string }
  | { t: number; kind: 'englishTip'; said: string; better: string }
  | { t: number; kind: 'howToSay'; zh: string; en: string; alts?: string[] }   // private to the candidate
  | { t: number; kind: 'run'; version: number; cases: { input: string; output: string; ok?: boolean }[] }
  | { t: number; kind: 'done'; version: number; passed: number; total: number; tooSlow: boolean;
      firstFail?: { input: string; expected: string; got: string } }
  | { t: number; kind: 'check'; item: CheckItem; state: CheckState }   // checklist item covered
  | { t: number; kind: 'move'; move: InterviewerMove };                 // what the interviewer decided

// The interviewer is NOT a linear phase machine (SPEC §4). Order is free; policy.ts re-evaluates
// the checklist on every event and decides whether to speak and what move to make.
export type CheckItem = 'clarify' | 'approach' | 'complexity' | 'edgeCases' | 'verify' | 'hiddenTests' | 'followUp';
export interface CheckState { at: number; by: 'candidate' | 'interviewer'; detail: string }
export type Checklist = Partial<Record<CheckItem, CheckState>> & { hintsUsed: number; stuckSec: number };

export type InterviewerEvent =
  | { kind: 'utterance'; text: string; category: 'question' | 'approach' | 'complexity' | 'thinking' | 'done' | 'stuck' | 'repeat' | 'timeAsk' | 'unsure' }
  | { kind: 'codeChanged' } | { kind: 'run' } | { kind: 'doneButton' } | { kind: 'tick'; elapsedSec: number };

export type InterviewerMove =
  | 'silent' | 'answer' | 'askComplexity' | 'pushOptimize' | 'askWalkthrough' | 'goAhead' | 'askApproachFirst'
  | 'checkIn' | 'hint' | 'scopeCut' | 'askFailingInput' | 'followUp' | 'secondProblem' | 'timeWarning'
  | 'selfAssess' | 'wrapUp';

export interface InterviewerStyle {
  format: 'google' | 'meta' | 'practice';          // 1 problem + follow-ups 45 min / 2 problems 40 min (P1) / untimed
  strictness: 'strict' | 'collaborative';
  allowRun: boolean;                                 // false = Google Doc style, trace by hand only
}

// content/problem.ts
export interface Problem {
  id: string; title: string; difficulty: 'easy' | 'medium' | 'hard';
  statement: string; examples: { input: string; output: string; explain?: string }[];
  entry: string;                       // e.g. 'def length_of_longest_substring(s: str) -> int'
  hidden: {
    constraints: string[]; edgeCases: string[];
    approaches: { name: string; time: string; space: string; optimal: boolean }[];  // brute force → optimal
    referenceSolution: string;         // Python; every hidden test must pass against it
    hintLadder: [string, string, string];
    tests: { args: unknown[]; expected: unknown; kind: 'example' | 'edge' | 'random' | 'large' }[];  // 10–15
    followUps: { kind: 'complexity' | 'edge' | 'testing' | 'optimize' | 'variant'; ask: string; goodAnswer: string }[];
  };
}
```

## 4. Routing config (Remote Config parameter `routing_policy`, JSON)

*v0.3: the shape below is the iteration-1 draft. The real type and defaults are `RoutingPolicy` and `DEFAULT_ROUTING` in `src/contracts/config.ts`; the v0.3 fields `deviceBrain`, `brain`, `hearing` and `floor` are in section 9.7.*

```json
{
  "answerClarification": { "mode": "PREFER_ON_DEVICE" },
  "classifyUtterance":   { "mode": "PREFER_ON_DEVICE" },
  "pickHint":            { "mode": "PREFER_ON_DEVICE", "stuckAfterSec": 90 },
  "polishEnglish":       { "mode": "PREFER_ON_DEVICE", "enabled": true, "minShowIntervalSec": 15 },
  "classifyApproach":    { "mode": "PREFER_ON_DEVICE" },
  "howToSay":            { "mode": "PREFER_ON_DEVICE" },
  "pickFollowUp":        { "mode": "PREFER_ON_DEVICE" },
  "interviewerReply":    { "mode": "PREFER_ON_DEVICE" },
  "generateProblem":     { "mode": "ONLY_IN_CLOUD" },
  "reviewCode":          { "mode": "ONLY_IN_CLOUD" },
  "speak":               { "mode": "ONLY_IN_CLOUD", "model": "gemini-3.8-flash-tts", "fallback": "speechSynthesis" },
  "finalReport":         { "mode": "ONLY_IN_CLOUD" },
  "cloudModelChain":     ["gemini-3.5-flash-lite", "gemini-3.8-flash"],
  "strongModelChain":    ["gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.5-flash-lite"],
  "onDeviceTimeoutMs":   8000,
  "interviewer":         { "format": "google", "strictness": "strict", "allowRun": true, "stuckAfterSec": 90,
                          "warnAtSecLeft": [900, 600], "maxHintLevel": 5 }
}
```
Defaults are bundled in code; Remote Config overrides them at runtime. Validate every value against an allowlist. Remote Config never decides where *private* data goes — the privacy rules in SPEC §7 are hard-coded. Cloud calls walk `cloudModelChain` on 429 / 503 / timeout.

## 5. Context packing (on-device single-turn limit)

*v0.3: on the live path `classifyUtterance`, `classifyApproach`, `answerClarification` and `interviewerReply` now run their rule only (`ruleOnly`); their model calls stay for evals and as a fallback. The measurements below are iteration 1.*

On-device inference is single-turn with a 9216-token cap, and latency grows with input size, so aim for 1–2k tokens per on-device prompt. `packer.ts` assembles: system role → problem statement → *only the hidden-note fields the task needs* → rolling summary of earlier conversation → last N utterances verbatim → current code (trimmed around the cursor if long) → task instruction. Hard budget ≤ 6k tokens (estimate as chars/4); typical calls 1–2k. Stuck detection is a cheap heuristic (seconds since last edit + recent utterance categories); Nano only *picks* a rung from the cloud-written hint ladder. Nano never judges code correctness — that is `reviewCode` in the cloud. Use `omitResponseConstraintInput` so JSON schemas don't eat the budget, and never put length limits in schemas. Never send hidden notes to tasks that speak directly to the user, except `answerClarification`, which is instructed to reveal only the asked-about fact.

### Measured on the dev machine (Linux, Chrome 158, 2026-11-22)

- Model download about 3.5 min; English on-device speech pack installed via `SpeechRecognition.install`.
- `answerClarification`: 0.9–1.0 s end to end per call, including about 0.1 s for `LanguageModel.create`. Answers were correct and did not leak the approach.
- `classifyUtterance`: 0.6–1.0 s. **Zero-shot is unreliable** ("I think I'm done." came back as a question). With 6 few-shot examples in the system prompt it scored 7/8; the miss landed in `unsure`, which only shows the Ask chip. Always use few-shot examples for on-device classifiers.
- Without `additionalProperties: false` Nano adds extra keys to the JSON, which doubles latency to about 2 s. Every schema must set it.

### Checked on the dev machine (2026-11-23)

`SpeechRecognition.available` en-US `available`, zh-CN `downloadable`; `Translator.availability` zh→en `downloadable`; `LanguageDetector` `available`; `LanguageModel.availability` with Chinese text input `unavailable`, with audio input `available` (candidate for automatic Chinese detection later, SPEC P1).

### "I'm done" pipeline (SPEC §4.4)

*v0.3: still the policy's pipeline, with two changes: a crash is never asked as "what does your code return"; the question names the crash line and asks about it (section 9.4). A stale crash (code changed since the run) is called "the last run, before your edit".*

`policy.ts` runs this whenever the candidate says they are done or presses I'm done. Each step is skipped when the checklist already covers it, so nothing is asked twice.

1. `judge.ts` runs the hidden tests silently in the Pyodide worker and saves a code version.
2. Not verified since the last edit → "Can you walk me through it with an example?"
3. A test fails → strict: "What does your code return for <shortest failing input>?" (never "wrong"); collaborative: point at the region. Back to coding.
4. All pass but suboptimal (from the `large` timing or the approach label) and time allows → "It works. Can you do better?", naming time or space.
5. Complexity not covered → ask time and space.
6. `reviewCode` (cloud, code + problem only) confirms complexity and quality; `pickFollowUp` chooses by time left: follow-up, second problem, verbal-only, or wrap-up.

Stuck handling, approach gating, scope cuts and time checkpoints are rules in the same file (SPEC §4.3, §4.5, §4.6). Unit-test them with scripted event sequences: the two walkthrough scenarios (A: straight to optimal, B: brute force first) are the first fixtures.

### Measured in the running app (2026-11-23, Chrome 158, Gemini Nano, free-tier Gemini)

- A whole interview typed instead of spoken: 20 on-device calls averaging 1.2 s, 2 cloud text calls
  (complexity review 2.5 s; the report), 91% of model calls on-device. Live sessions are slower per
  call than the evals because utterances wait for the interviewer's own line to finish.
- Prompt evals on real Nano (`?evals`): tuning set 106/106, held-out set 74/79, about 1 s per call.
  No non-question was ever classified as a question. "Should I use a sliding window?" gets "What do
  you think? Walk me through your reasoning." (deflected before the model, guarded after it).
- Free-tier cloud: `gemini-4-hydrogen` timed out at 45 s or answered 500 "high demand";
  `gemini-3.8-flash` 429 after 20 requests a day; `gemini-3.8-flash-tts` 429 "daily limit" after a
  handful of lines (the browser voice takes over); `gemini-3.5-flash-lite` answered the report in
  about 8 s with good quality. So the default `strongModelChain` starts with flash-lite and
  `strongTimeoutMs` is 30 s; switch through Remote Config once a paid quota is available.
- Cloud mode (`?cloud=1` simulates a machine without Nano): clarifying answers 1.3 s, approach
  replies 0.8 s, all marked ☁.
- Production bundle: 1.6 MB main chunk (480 KB gzipped, mostly Firebase); the editor loads with
  the room. `npm run build` checks that the App Check debug token is not in `dist/`.

### Firebase project (created 2026-11-22)

- Project `speakthrough-ce8dc` on the free Spark plan, owned by the personal Google account. Web app "Speakthrough Web", app ID `1:672549322191:web:a4f5f584c6a36b9f0fe6ba`; the public web config is in `firebase-web-config.json` at the workspace root.
- AI Logic uses the **Gemini Developer API** (free tier). Firebase has enforced App Check for AI Logic in every project since 2026-11-02, so every call needs a valid App Check token.
- App Check debug token `linux-dev` is registered; its value is only in the gitignored `.env.development.local`. The web app has **no reCAPTCHA Enterprise provider yet**; register one before deploying to Hosting.
- Turned off on purpose: Google Analytics, Gemini in Firebase, AI monitoring (privacy; can be enabled later).

### Cloud calls measured from localhost with the debug token (2026-11-22)

| Model | Result |
|---|---|
| `gemini-3.5-flash-lite` | OK, 0.8 s |
| `gemini-4-hydrogen` | OK on the free tier, but 29.6 s |
| `gemini-3.8-flash` | **500 "high demand"** after 42 s |
| `gemini-3.8-flash-tts` | OK, `audio/wav`, 3.8 s for one sentence |
| Hybrid `PREFER_ON_DEVICE` via the SDK | `on_device`, 0.8–1.0 s once warm; the **first cold call failed** ("unable to create a session") and the SDK did **not** fall back to the cloud |

Consequences: give every cloud call a timeout and walk the model chain (do not wait 40 s on a 500); interactive cloud calls start with `gemini-3.5-flash-lite`; slow strong models only for work the user is not waiting on (problem notes, final report, with a progress UI); warm the on-device model at session start and retry any on-device error in the cloud. Nothing we need requires billing, so the contest's quota account is unnecessary. *(v0.3: no longer true for the cloud brain. Free-tier calls come in good and bad minutes, see section 10.4; the quota account or billing removes this.)*

## 6. Firestore data model

```
users/{uid}                       { createdAt, displayName? }
users/{uid}/sessions/{sessionId}  { problemId, startedAt, durationSec, scores{communication,problemSolving,coding,verification},
                                    verdict, hybrid{onDevice,cloud,avgLatencyMs}, phraseTips[], transcriptSynced:false }
```
Full transcripts stay in IndexedDB unless the user turns on sync. Security rules: a user can only read and write their own documents.

## 7. Parallel workstreams (for Ultra Code)

*v0.3: iteration-1 history. The iteration-2 packages are in `docs/briefs/iter2/README.md`.*

| # | Workstream | Owns | Depends on |
|---|---|---|---|
| A | App shell, theme, routing, Setup screen, readiness + model download UX | `ui/setup`, `ui/components`, `ai/readiness.ts` | contracts |
| B | Speech in/out: on-device STT with phrase hints + auto-restart (~60 s drops), Ask hotkey (not Space), ignore STT while TTS speaks, Gemini TTS streaming + speechSynthesis fallback (one sentence at a time), hold-key Chinese help (zh-CN STT → Translator → `howToSay`) | `speech/*` | contracts |
| C | AI layer: client, router, packer, all task prompts + schemas + fixtures + prompt tests | `ai/*` | contracts |
| D | Interview room UI: editor, transcript, hints, English coach, Hybrid meter; interviewer policy engine (checklist + triggers + time) with scripted-scenario tests | `ui/room`, `session/*`, `telemetry/*` | A, B, C interfaces |
| E | Firebase plumbing: init, App Check, Remote Config, Auth, Firestore, Hosting, report + history screens | `firebase/*`, `ui/report`, `ui/history` | C (finalReport) |
| F | Content and submission: classic problem bank (20–30, statements in our own words), each with reference solution, approaches, hint ladder, 10–15 hidden tests verified against the reference in CI, follow-ups; README, architecture diagram, Devpost text, demo script | `content/*`, `README.md`, `docs/` | — |
| G | Code runner: Pyodide worker, Run panel, "I'm done" judge with timing, versions v1/v2…, test-generation check for pasted/generated problems | `runner/*` | contracts |

Rules for parallel agents: each workstream edits only the paths it owns; shared types change only through the contracts file, with a note in the PR; all code compiles with `tsc --noEmit`, and `npm test` passes before merging.

## 8. Definition of done (P0)

- Full session works end to end in cloud-only mode (any Chrome) and in on-device mode (Chrome with Nano).
- Offline toggle: the session continues on-device (including Run, the hidden-test judge and Chinese help); the report is deferred.
- "I'm done" catches the "abba" bug in the fixture solution, and the interviewer asks about that input instead of saying "wrong".
- Scenarios A and B from the walkthrough replay through `policy.ts` with no repeated questions and no request to code the brute force.
- Hybrid meter shows real counts from telemetry, not hard-coded numbers.
- App Check enforced; debug token only in local `.env.local` (gitignored); no secrets in the repo.
- Deployed to Firebase Hosting; README has setup steps, an architecture diagram and an Apache-2.0 license.

## 9. The v0.3 conversation (live path, as of wave 11, 2026-11-25)

Sources, in this order: the code; `docs/briefs/iter2/wave4.md` … `wave11.md` (a later wave wins);
`docs/iter2/decisions.md` (the section "Waves 4 to 8c" lists what is in force);
`docs/iter2/device-measurements.md`. Types: `src/contracts/**` (look for "v0.3"). Open items:
`docs/iter2/backlog.md`.

### 9.1 Three layers

Layer 1 steers, layer 2 hears, layer 3 words the replies. Layer 1 does not word a reaction to what
the candidate said while a model can be asked (wave 10, 9.2).

| Layer | What | Files | When it fails |
|---|---|---|---|
| 1. Rules | The state machine and the guard of the model's words. The turn assembler and the floor; the checklist policy; code facts from the hidden tests (first failing test with its crash: exception type, message, line number and the text of that line; expected and got; passed/total); the syntax check (`runner.check(code)`: `ast.parse` in the warm worker gives `{ ok, line, message }`); the "I'm done" veto ("let me run it first" is not done); whether a reply is owed and its goal; the rule classifier; the bank lines with variants, said only for lines that are not a reaction (9.2) | `src/session/turns.ts`, `turnText.ts`, `turnJoin.ts`, `src/shared/cutOff.ts`, `src/session/policy/**`, `src/session/codeFacts.ts`, `src/ai/tasks/cues.ts`, `spokenQuestion.ts`, `answerClarification.ts`, `src/runner/` | Nothing under it. It words replies itself only when no model engine can be asked: the rule-only client (`?fake=1`, the end-to-end test) and an interview whose engines are gone for good |
| 2. Ears | The app's own microphone track; the on-device recogniser's draft; the energy voice activity detector (VAD); Gemini Nano hearing a closed turn's clip (`hearTurn`); the English meaning of Mandarin | `src/speech/capture/` (`capture.ts`, `ring.ts`, `vad.ts`, `worklet.ts`), `src/speech/stt*.ts`, `src/session/mic.ts`, `hearing.ts`, `turnAudio.ts`, `turnWordless.ts`, `zhFlow.ts`, `src/ai/tasks/hearTurn.ts`, `src/ai/direct.ts` | The draft stands |
| 3. Brain | `interviewerTurn`: one call per closed turn, on the cloud, in every interview | `src/session/brain.ts`, `brainRequest.ts`, `turnFlow.ts`, `turnAnswerLines.ts`, `src/ai/tasks/interviewerTurn.ts`, `brainPrompt.ts`, `brainGuard.ts`, `src/session/policy/brief.ts`, `supervise.ts` | Asked again (2 attempts, each hedged); after the last, nothing is spoken, one system line, and the turn is held over (9.2) |

The device leg of the brain (Gemini Nano wording replies) is in the code but off
(`RoutingPolicy.deviceBrain: false` in `src/contracts/config.ts`). Section 9.8 says why. `?evals`
can still run it (`AiDeps.deviceBrainAllowed`, true only on the evals page).

### 9.2 The one rule for model verdicts

`onTurnEvent` in `src/session/policy/supervise.ts` (wave 8, decision 1):

- A verdict with **accepted words** is used: its words replace layer 1's line, and its
  classification (kind, approach, complexity claims, `answersPending`) counts.
- **Anything else is treated as no verdict**: no reply in time, a silent verdict (`act` is not
  `reply`, or `say` is null), bad output, or words that a guard refuses. The verdict's labels are
  not used.

The guards judge the words against the state the turn leaves, so the policy first tries the
verdict on a copy of the state (`structuredClone`) and keeps it only when the words pass.

**What "no verdict" leads to** (wave 10). The session sends `rulesMaySpeak: false` with every turn
event while a model engine can be asked (`Brain.modelAskable()`). Then:
- When layer 1 alone would be silent, the turn is decided as layer 1 decides it: silence, with its
  own state changes.
- When layer 1 alone would say a line as its reaction to the turn, the decision is `unanswered`:
  `say` is null, there are no effects, and the state is exactly as before the event.
- A silent verdict on a turn where layer 1 alone would speak is `unanswered` the first time. If the
  second attempt is silent too and the turn is not `mustReply`, the silence stands.

Layer 1 still says the lines that are not a reaction to the candidate's words. Their trigger is an
event and their content is a fact: the opening and the problem statement; clock lines (time left);
a check-in, and then the problem's next hint, after 90 s with no speech, edit or run; the line after
a run that passes every visible example; the judge's results after "I'm done" (a failing input, the
complexity question, the problem's own follow-up questions); a replay of a line already said; the
self-assessment question and the wrap-up. When such a line is the reply to a turn
(`brief.mandatory`), the model may word it and must keep its facts (9.6); with no usable words,
layer 1 says it.

**Asking again** (`src/session/turnFlow.ts`, `brain.ts`, `brainRequest.ts`). An `unanswered`
decision means nothing is spoken and "Interviewer is thinking…" stays. The session makes the next
attempt for the same turn, `routing.brain.attempts` (2) in total. The second attempt carries what
the first one said and why it was not used (`retryText` in `src/ai/tasks/brainPrompt.ts`). Each
attempt is hedged: when the cloud has not answered after `hedgeAfterMs` (1500 ms), the same request
is sent a second time, the first usable answer wins, and both end at `cloudDeadlineMs` (2800 ms). A
turn that needs no reply gets one request and no hedge. The attempts for one turn count as one miss
at most toward an engine switch. After the last attempt, one system line goes into the transcript
(`src/session/turnAnswerLines.ts`), nothing is spoken, and the turn is held over: it is read
together with the candidate's next turn (9.3, joined parts). The line is "The interviewer could not
answer in time. Carry on, or say it again." after a miss, "The interviewer has no answer to that
yet. Carry on, or say it again." after a refused or silent answer, and an offline line when the
browser is offline and no device brain can answer (then there is only one attempt). At most one
such line shows per 20 s. When the candidate starts to speak during the attempts, the attempts
stop (an abort, never a miss), and the turn is joined with the new words.

**When layer 1 words replies.** Only when no model engine can be asked at all (`rulesMaySpeak`
absent or true): the rule-only client (`?fake=1`, used by the end-to-end test) and an interview
whose engines are all gone for good (`unavailable` or `refused`). Then the turn is decided as
layer 1 decides it alone, with its own line.

Two results follow. While a model can be asked, the candidate never hears a rule-worded reaction.
And one wrong label on a silent verdict cannot move the interview. Waves 6 and 7 had special cases
for the second point (`layer1Owes`, a trial run); wave 8 replaced them with this one rule. The
replay test `src/app/evidenceReplay.wave8.test.ts` runs the evidence session with a silent or
refused verdict on every turn. It checks that no layer-1 reaction is said, that an unanswered turn
leaves the policy's view as it was, and that each such turn ends held over with one system line (or
in the silence the model gave twice). The invariant test `src/session/policy/invariants.v3.test.ts`
checks on random sessions that, with `rulesMaySpeak: false`, no turn decision says a bank line
other than the listed exceptions.

(Until wave 10 a missed or wordless verdict gave layer 1's own line for that turn. Until wave 11 a
Private mode ran layer 1 alone. Both are gone.)

When does layer 1 owe a reply (`mustReply`)? When the turn is said to the interviewer (a
question, a question about the code, "is this idea okay", "can you repeat", "I'll run it", "I'm
done", a time question); when it answers the interviewer's pending question (heard after that
question finished playing); and when it is the first non-filler turn within 20 s after any
interviewer line that ended in a question and left nothing pending (a hint's question, a question
the cloud asked; `BRAIN_QUESTION_SEC` in `policy/turnReading.ts`). Fillers, thinking aloud ("hmm,
let me think") and a turn cut off mid-sentence get no line at first (9.4).

Wave 8c added one opening (`src/session/policy/possibleQuestion.ts`): when layer 1 did not read a
turn as addressed but it may be a question ("are negative coin values allowed"), the brief
lets the cloud speak and says so in one line of the next goal. Layer 1 alone would be silent on
such a turn, so a silent or refused verdict gives silence.

### 9.3 One candidate turn, in order

```
mic track (getUserMedia once, in the Start click; echo cancellation, noise suppression, auto gain, mono)
 ├─ Chrome recogniser start(track), on-device ──► interim + finals ──► turn assembler (one growing line per turn)
 ├─ AudioWorklet ──► ring buffer (16 kHz mono PCM)                      │  floor {open:true} at the first voice or word
 └─ energy VAD ──► lastVoiceAt() ───────────────────────────────────────┤
                                                                        ▼
   silence ≥ 600 ms ──► speculative hearTurn(clip)   (aborted if the voice comes back)
   silence ≥ 1.2 / 2.5 / 4.5 s (by how the text ends); typed, Ask, Ctrl+Enter at once; 45 s cap ──► turn CLOSES
                                                                        ▼
 heard text = hearTurn text (≤ 2.5 s), else the draft ──► line text replaced, the draft kept as heardAs
 joined with the turn before? (turnJoin.ts: within 5 s, after a cut-off or a dropped reply; an unanswered turn within 60 s)
 layer-1 info = classifyUtterance [+ classifyApproach], rule only (no model call)
 facts = buildCodeFacts({ text, code, judged code, syntax: runner.check(code) })
 brief = policy.brief(...)                                              (pure)
 brain = interviewerTurn(...)                                          (hedged; a miss → null)
 decision = policy.dispatch({ kind: 'turn', ..., brain, rulesMaySpeak }) (9.2)
 unanswered? ──► attempt 2 (with the retry note); still unanswered ──► system line, turn held over
 outbox: the line waits for its quiet (9.5), plays, ends in ONE 'spoken' event (played / interrupted / dropped)
                                                                       (a pending question counts from the end of playback)
```

The pipeline is `src/session/turnFlow.ts`: one turn at a time, first in first out, through a
serial queue. Hearing runs outside the queue; everything from the classification to the dispatch
is one job, so the brief is written against the state the dispatch meets.

**When a turn closes** (`src/session/turns.ts`, `turnText.ts`). Silence is measured from the
candidate's last voiced moment (or the last change of the words), never from a recogniser final:
the on-device recogniser does not finalise the last sentence until `stop()` (10.1).
- 1.2 s when the text ends addressed to the interviewer (a question cue, "is that okay", "line N",
  a done phrase with nothing after it) or completes an answer to a pending question;
- 2.5 s after a complete sentence, and after any full sentence while an explanation is asked for
  (approach, walkthrough, optimise, follow-up, self-assessment);
- 4.5 s when the text stops in the middle of a sentence or on a filler;
- at once for typed text, the Ask button and Ctrl+Enter; 45 s is the hard cap.

**The one cut-off rule** is `cutOff(text)` in `src/shared/cutOff.ts` (wave 6, decision 1). The
turn assembler (the 4.5 s wait), the outbox ("Go on." timing) and the policy (no reaction to half a
sentence, the safety net) all call it, so they cannot disagree about where a sentence ends. A text
is cut off when it ends on an article, a conjunction, a subject pronoun, an auxiliary, "to", "which
means", "you need", or a preposition after a noun ("the size of"). It is finished when a
preposition is stranded ("what we are looking for") and after set phrases ("and so on", "or
something", "nothing to worry about"). It is cut off after "… and then", "… should be" and
"basically" at the very end. The policy-side wrapper with the safety net is
`src/session/policy/cutOff.ts`.

**A turn with voice but no words** (`src/session/turnWordless.ts`) is usually a cough, a click or
the room. It closes after 1.0 s of quiet and is dropped. Only while the interviewer's question is
pending, and with 0.3 to 3 s of voice, is it first heard by Nano (a short answer the recogniser
missed). Voice with no word for 6 s is dropped, and the next voice starts fresh. When the first
word comes late, the turn starts at that word, so its clip holds the candidate.

**Fillers** ("um", "uh", "ah", "hmm") alone never reach the interviewer and never answer anything.

**Joined parts** (`src/session/turnJoin.ts`). A spoken turn that starts within 5 s of the last close
is read together with it when the last one was cut off, or when the reply to it was dropped because
the candidate went on talking. The transcript keeps each part as it was said; the policy and the
brain read the joined text once. A turn the interviewer could not answer (9.2) is held over: the
candidate's next turn is read with it however it is closed (typed too), if it closes within 60 s
(`HOLD_MAX_MS`); the hold-over carries at most one earlier turn. When the new part is only a hold ("hmm, let me think about it"),
the turn is the earlier part alone, and its dropped reply is decided again
(`src/session/policy/resume.ts`, wave 8 decision 3).

**Typed turns.** Text from the message box is always a turn of its own (wave 4, decision 4). It never
joins a spoken draft. An open spoken turn closes first and keeps its draft as it is (no hearing, no
brain), so the typed turn is not kept waiting (wave 5, decision 5). A typed turn is answered at once,
is never read as cut off, and a voice in the room cannot stop its reply (`wordsOnly`). Hearing and
the brain's audio never apply to typed turns (there is no audio).

**Start without a microphone answer.** If Chrome's permission question is not answered within 6 s
(`MIC_WAIT_MS` in `src/session/controller.ts`), the interview starts in typed mode; the
microphone turns on when the permission arrives.

### 9.4 What layer 1 says, in short

The rules for a few common turns, all in `src/session/policy/`. Since wave 10 they decide what a
turn gets and its goal, and the model words the reaction. The quoted lines are layer 1's own
wording, which it says itself only in the cases of 9.2:
- A turn cut off mid-sentence gets no reaction to its content. At most a short "Go on." comes after
  the cut-off quiet (9.5). If nothing follows within 5 s of the close (`CUT_OFF_REPLY_SEC`), the turn
  is decided again as finished, and the reply is said (wave 5, decision 1).
- While the approach question is pending, a turn of ten or more words that sets up data or steps is
  an attempt in progress: no re-ask, at most one "Go on." (wave 8, decision 4).
- "Can I explain how I would solve it?" is an offer: "Sure, go ahead.", and the approach question
  stays pending (wave 6, decision 5).
- A stated fix ("I'll change the size to amount plus one") while the failing-input question is
  pending gets "Okay, go ahead and change it." and leaves nothing pending (wave 7).
- After an edit since the last test run, a reply may name the old crash as "the last run, before
  your edit" and offer a new run; it never quizzes that crash (wave 5, decision 6).
- A spoken question needs no question mark: an auxiliary plus a noun phrase at the start ("can coins
  repeat", "is zero allowed") is a question; typed and spoken text classify the same (wave 8,
  decision 7; wave 8c; `src/ai/tasks/spokenQuestion.ts`, `cues.ts`).
- A question about reusing an input item ("can I use the same coin twice") is answered from the
  problem statement before the approach gate can deflect it (wave 7, decision 4).
- The same line is never said twice in a row, whoever wrote it; the check ignores openers such as
  "Okay." and "So," (wave 6, decision 6; wave 8, decision 4).
- "Once more." is only for a request to repeat. A new wording of an answered question gets the
  plain fact (wave 8, decision 8).
- Every bank line has at most 2 sentences. A crash is never asked as "what does your code return";
  the question names the crash line.

### 9.5 How a reply waits for quiet, and what stops it

Files: `src/session/outbox.ts` (the queue of lines), `outboxRetry.ts` (saying a line again),
`effectsLines.ts` (each line's wait), `voice.ts`, `voiceOnset.ts`, `voiceEcho.ts` (playback,
barge-in, echo).

**Waiting.** A reply never starts while a candidate turn is open or still in the pipeline. A
waiting reply is dropped before the next real turn is briefed. On top of that:
- A reply to a short answer or a direct question needs no extra quiet: it follows the 1.2 s close.
- A reply to a spoken turn that **explains** (it answers an approach, walkthrough, optimise,
  follow-up or self-assessment question, or states something with no question pending, with 6 or
  more words) waits for 3.5 s of quiet after the candidate's last voice (`EXPLAIN_QUIET_MS`). It
  waits 5 s after the offer to explain or when a pause of 2.5 s or more was already seen inside the
  explanation. After a join it waits the longest pause seen plus 1 s, between 5 and 6.5 s
  (`explainQuietMs`, wave 8 decision 6).
- A "Go on." for a cut-off turn waits for the dangling time plus 1.5 s of quiet (6 s by default).
- Such a reply **yields**: when voice resumes before it starts, it is dropped, and the new words
  continue the same explanation (joined, 9.3). Voice with no words cannot hold a reply for more
  than 10 s (`QUIET_WAIT_CAP_MS`).
- An unprompted line (a time warning, a check-in) needs no open turn and 2.5 s of quiet, and is
  dropped after waiting 20 s. A reply to the candidate always goes before an unprompted line.
- Nothing starts after the closing line.

**When the candidate talks into a line.** Without headphones the microphone is paused while a line
plays (so it does not hear the loudspeaker), and the VAD is gated. With headphones the microphone
stays open:
- a voice onset of 300 ms or more within 1.5 s of a line's start stops the line
  (`VOICE_BARGE_WINDOW_MS`, `VOICE_BARGE_MIN_MS`); three recognised words stop it at any time
  (`BARGE_IN_MIN_WORDS`);
- a yielding line that is talked into within 1.5 s of its start counts as **dropped**, not
  interrupted: its question is not counted as asked, and the candidate's next part is read with the
  explanation (wave 7, decision 3). Without headphones the same mark comes from voice that is
  already going on when the gate reopens (`GATE_ONSET_MS`, 300 ms).

**When a noise stops a line** (wave 8, decision 5, `outboxRetry.ts`). With headphones a voice onset
stops a line before any word is recognised. If no recognised word (no interim, no final) follows
within 2.5 s, and the voice has gone quiet for 0.5 s, the line is said again from its start, once.
On the second playing only recognised words can stop it. The policy hears of the line once, with
its final outcome. The note "You started talking, so the interviewer stopped." shows only when
words followed, and never for a line that counts as dropped. On a loudspeaker an onset never stops
a line, so this path does not run there.

**Echo.** If the microphone hears the interviewer's own words while "headphones" is ticked (twice),
the session stops trusting the box and pauses the microphone during lines from then on, with a note
(`voiceEcho.ts`, `ECHO_NOTE` in `voice.ts`). Setup shows a one-line hint when the microphone or
output label looks like a headset and the box is not ticked (wave 6, decision 7). No auto-tick.

### 9.6 The brief, the prompt and the guards

**The brief** (`src/session/policy/brief.ts`, pure: layer 1 runs on a copy of the state). It holds
the phase, the pending question and its wording, `mustReply`, `maySpeak`, `addressed`, covered and
missing checklist items, the next goal as a plain sentence, the hint cap and the rung's text, time
left, strictness, plain-sentence facts (the crash, the referenced line's text), the last
interviewer line, **what comes next** (`comesNext`: hidden tests on "I'm done", how many follow-up
questions are left, that there is no second problem, the wrap-up), whether the line is
`mandatory`, and the **safety-net line**: layer 1's own decision for this turn. Since wave 10 the
cloud prompt does not show the safety-net line's words (below); the policy and the dev trace still
use it.

**The cloud call** (`src/ai/tasks/interviewerTurn.ts`, `brainPrompt.ts`, `brainFewShot.ts`). Input:
the problem notes (statement, examples, entry, limits, edge cases, known approaches; never the
reference or slow solution: `brainNotes` in `src/session/brain.ts`), the brief, the code with line
numbers, the test facts, the syntax check, the last 10 lines of conversation, and the heard turn.
Output JSON: a repaired `heard`, what the turn is (kind, approach, complexity claims, edge cases),
`act` (silent or reply), `say`, an `intent`, and `answersPending`. The prompt (wave 10, decision 4)
gives the direction and leaves the words to the model: "Next goal" is the direction, and the words
are the model's. It prints "What comes next". It never shows the safety-net line's words, except a
mandatory line, which it shows as "Facts you must include" (keep its numbers, inputs and line
references). The model never repeats its last line and never asks again for what the checklist
already covers. A second attempt also gets the first attempt's words and why they were not used
(`retryText`). When the facts say the code changed since the last run, the reply does not ask about
that run's crash.

**Content guards** (`src/ai/tasks/brainGuard.ts`, run when the output is parsed). They remove
`say` when it:
- swallowed JSON;
- says "wrong";
- speaks as the candidate ("I will add …");
- writes code;
- names a technique the candidate has not named;
- reads the notes out;
- agrees with an answer the facts contradict;
- uses a number that is not in the facts;
- asks more than one question;
- has more than 2 sentences or 35 words.

When the safety-net move is an answer to a fact question, a question after
that answer is cut off ("The amount is at most 20,000." stays, the question after it goes).

**Policy guards** (`guardReason` in `src/session/policy/supervise.ts`). They refuse the words when:
- the brief does not let the model speak;
- the turn is cut off;
- the words send the candidate to run tests that already ran on this code;
- they quiz a crash the edit removed;
- they ask for the fix the candidate just stated;
- they mention a syntax error without its line;
- they agree with a value that differs from the expected one;
- they give a hint above the cap, ask a covered item again, or ask the complexity a third time;
- they say "go ahead" without a complexity claim, or out of place;
- a "yes" opens a fact that says no;
- they repeat any of the last lines, with or without a lead word such as "Got it." (wave 8b);
- a mandatory line loses one of its numbers, its quoted code or its line references;
- they are too long.

Mandatory moves (the "I'm done" questions,
time warnings, wrap-up, follow-ups) keep their meaning; the model may only word them. With no
usable words, layer 1 says them itself (9.2).

### 9.7 Where the brain runs, and the engine switch

There is one way to run an interview (wave 11): Gemini Nano on the device hears each turn's audio,
and cloud Gemini writes each reply from the text of the turn, the code and the test facts.
`InterviewMode` is `'hybrid'` only and is not a setting: the app always starts a session with
`interviewMode: 'hybrid'`, and a stored `interviewMode` is dropped when settings load
(`src/app/services.ts`). On `SessionDeps`, an absent or null `interviewMode` is still the
iteration-1 path that old tests use. Setup has no mode choice. With a usable on-device model
nothing is asked. Without one, the user ticks the cloud-mode agreement
(`Settings.cloudModeAccepted`), and Start stays disabled until then. Engine logic: `createBrain` in
`src/session/brain.ts`.

- **The brain**: cloud `gemini-3.5-flash-lite` through Firebase AI Logic (`ONLY_IN_CLOUD`), deadline
  2.8 s per attempt (`brain.cloudDeadlineMs`), hedged after 1.5 s (`brain.hedgeAfterMs`), 2 attempts
  for a turn that needs a reply (`brain.attempts`). A miss or an unusable answer leads to the next
  attempt, then to a system line and a held-over turn (9.2).
  - 2 misses in a row (counted only on turns whose words could be said; the attempts for one turn
    count once), a 429, or going offline move **later** turns off the cloud: to the device when
    `deviceBrain` is true, else to the engine `'rules'`. The room shows a banner, for example "The
    cloud model is slow right now. If no model answers in time, the interviewer says nothing and a
    note on the screen tells you." (`engineSwitchText` in `src/ui/room/format.ts`).
  - Layer 1 does not take over while the cloud is off. With no device brain, the cloud is the only
    model left, so every turn whose words could be said, and every second attempt, still tries the
    cloud with the normal deadline. Only a turn the brief keeps silent waits for the retry time
    (60 s, `brain.cloudRetryAfterMs`).
  - Offline with no device brain: a turn gets one attempt (it fails fast) and the offline system
    line.
  - An engine that does not exist here (miss `unavailable` or `refused`) is skipped for the rest of
    the interview without a banner. When every engine is gone for good, `modelAskable()` is false
    and layer 1 words the replies. Offline does not count as gone.
  - What leaves the device per turn: the text of the conversation, the code and the test facts.
    Never audio. Each call adds a row to the privacy log.
- **Cloud mode** (no usable on-device model, after the user agrees on Setup): the brain runs in the
  cloud as above; there is no `hearTurn` (captions come from the recogniser alone); the English
  tips and the hint and follow-up choice fall back to the cloud. "How do I say this?" (`howToSay`)
  stays on the device in every state (`deviceOnly: true` on the AI call in `src/session/zhFlow.ts`).
  The candidate's audio never goes to the cloud here either.
- With `deviceBrain: true` (not the default), Nano is the second engine after the cloud, with a 4 s
  deadline.
- Removed in wave 11: Private mode, the device-only voice rule (`SpeakOpts.deviceOnly`), the
  text-only interviewer, and the lock `AiDeps.cloudBrainAllowed`. An archived record saved before
  wave 11 can still hold `interviewMode: 'private'`; wave 11 requires History and the report to open it.

Routing fields (`DEFAULT_ROUTING` in `src/contracts/config.ts`; Remote Config `routing_policy` may
override each one, every value is validated, and Remote Config never decides where private data
goes):

| Field | Default | Meaning |
|---|---|---|
| `deviceBrain` | false | May Gemini Nano word replies (9.8) |
| `brain.cloudDeadlineMs` | 2800 | Cloud deadline per attempt. A miss: the next attempt, or after the last one a system line and a held-over turn |
| `brain.hedgeAfterMs` | 1500 | A cloud attempt with no answer after this long is sent a second time; the first usable answer wins |
| `brain.attempts` | 2 | Attempts for a turn that needs a reply before it is reported unanswered |
| `brain.deviceDeadlineMs` | 4000 | Device deadline, only when `deviceBrain` is true |
| `brain.missesBeforeSwitch` | 2 | Cloud misses in a row before later turns leave the cloud (a 429 or offline switches at once) |
| `brain.cloudRetryAfterMs` | 60000 | After a switch, try the cloud again after this long |
| `brain.recentLines` | 10 | Transcript lines of context per turn |
| `hearing.deadlineMs` | 2500 | Give up hearing and keep the draft |
| `hearing.speculativeAfterMs` | 600 | Start hearing after this much silence; aborted if speech resumes |
| `hearing.maxClipMs` | 30000 | Longest clip per call; longer turns are heard in pieces |
| `hearing.padMs` | 300 | Audio kept before the first and after the last voiced moment |
| `floor.addressedMs` | 1200 | Close after this silence when addressed or answering a pending question |
| `floor.completeMs` | 2500 | … after a complete sentence |
| `floor.danglingMs` | 4500 | … after a cut-off ending or a filler |
| `floor.maxTurnMs` | 45000 | Hard cap on one turn |
| `floor.unpromptedQuietMs` | 2500 | Quiet needed before an unprompted line |
| `floor.unpromptedGiveUpMs` | 20000 | An unprompted line still waiting after this is dropped |

Task routing: `interviewerTurn` and `hearTurn` are `DIRECT_TASKS` (`src/contracts/ai.ts`). Their mode
entry is not read; the session names the engines. `interviewerTurn` is the only `HYBRID_TASKS`
entry and may always use the cloud; `hearTurn` is the only `AUDIO_TASKS` entry (never the cloud, in any state; `src/ai/direct.ts`
checks this again on every call). On the live path `classifyUtterance`, `classifyApproach`,
`answerClarification` and `interviewerReply` run their rule only (`ruleOnly`). `polishEnglish`,
`pickHint`, `pickFollowUp` and `howToSay` keep their model calls through Firebase AI Logic hybrid
inference (`PREFER_ON_DEVICE`). `reviewCode`, `finalReport`, `generateProblem` and `speak` are cloud
only.

### 9.8 Why Gemini Nano does not word the replies

Measured on the owner's laptop with the built prompt (10.3; `device-measurements.md`, 13:30):
- As the brain (14-key verdict), Nano took 3.1 s on average and up to 5.1 s, over its 4 s deadline,
  and was right in about 10 of 14 moments. Nano writes about 110 characters a second, and the
  verdict is 300 to 650 characters.
- As a rewording step (6 keys, starting from layer 1's line), it took 1.3 s and copied the prepared
  line word for word every time.
- Layer 1's line costs 0 ms and says the same thing.

So `deviceBrain` is false. (The last point was the reasoning at wave 4. Wave 10 found layer 1's
wording not good enough as a reaction, so the cloud now words every reaction (9.2). The device
result is unchanged: Nano is too slow and too often wrong for the job.) Nano keeps the jobs it measured well on: hearing each turn's audio, the
meaning of Mandarin speech, and the English coaching (plus picking the hint rung and the follow-up
from the problem's own list). The lean device leg (`DEVICE_KEYS`, `deviceSchema`,
`deviceTurnPrompt` in `src/ai/tasks/interviewerTurn.ts`) stays, so the choice can be measured again
on a faster model (`?evals&task=interviewerTurn&engine=device`).

### 9.9 Ears and Chinese

- **One microphone.** `src/speech/capture/capture.ts` opens it once, synchronously inside the Start
  click, and creates and resumes the `AudioContext` there. The track feeds the recogniser
  (`start(track)`, `processLocally`), an AudioWorklet ring buffer of 16 kHz mono PCM (`ring.ts`), and
  an energy VAD with a noise floor that follows the room (`vad.ts`). The Start click also calls
  `SpeechRecognition.install()` when the status is not `available` (the new-origin trap, 10.1).
- **The draft.** The recogniser has a phrase list (problem nouns, entry and parameter names, spoken
  DSA forms, identifiers from the live code) at boost 2 (`PHRASE_BOOST` in `src/speech/phrases.ts`;
  boost 5 turned Mandarin and background speech into "greedy"). `unspokenPunctuation` stays off.
- **Hearing** (`src/session/hearing.ts`, `src/ai/tasks/hearTurn.ts`, `src/ai/direct.ts`). A literal
  "transcribe word for word" prompt; the system prompt has the problem's first sentence and the
  likely words. Plain-text output, no JSON schema. No mention of Mandarin. The draft is never passed
  as a hint. Guards on every call: an `AbortSignal` deadline (a runaway generation blocks the single
  on-device model), and a result that is empty, too long for the clip (about 4.5 words a second plus
  6), or far shorter than the draft is refused. A refusal keeps the draft. The hearing base session
  is created in the Start click and cloned per call. The device never streams (gotcha 11).
- **Mandarin** is detected in code from Han characters in the transcript. Only then a second call on
  the same clip asks for the English meaning. Inside a turn, the transcript line shows the English
  with a "said in Chinese" tag, the coach shows a how-to-say card, and the interviewer gets the
  English meaning as the candidate's turn.
- **The hold key** (`src/session/zhFlow.ts`): the held audio goes to the same Nano call for the
  English meaning, then `howToSay` writes the interview English. The interviewer never gets held
  speech. Machines without Nano audio input use the Translator path (zh-CN recogniser, then Chrome's
  `Translator`, then `howToSay`).
- **Coach** (`src/session/coach.ts`, `polishEnglish` on Nano) runs on the heard text. It gives no live
  tip when hearing changed a word of that turn, on turns under 6 words, or on profanity.
- **Without Nano audio input** (or when hearing is refused) the draft is the turn's text. In cloud
  mode there is no hearing at all.

### 9.10 Privacy and the voice (CLAUDE.md rule 8)

- The app never sends microphone audio, in any state (cloud mode and offline included). When Chrome's on-device English speech pack
  is not ready (not installed yet, still installing, failed to install, or its state is unknown),
  Chrome's own recogniser uses its online service (`src/speech/stt.ts`). Setup says so
  (`src/ui/setup/privacy.ts`), and the privacy log records it ("Speech → text").
- What the candidate says (as text), types and their code reach the cloud only through: (a)
  `interviewerTurn`, in every interview (Setup says so before Start); (b) `reviewCode` after every hidden test passes; (c)
  `finalReport` after the user confirms the exact payload; (d) cloud mode, after consent.
- **The voice** is decided in one place, `src/session/voice.ts` (with `voiceDevice.ts`):
  - The voice the user chose reads every line, also a line that quotes the code or the candidate's
    words. "Natural voice" is Gemini TTS (`gemini-3.8-flash-tts`, through Firebase AI Logic); when
    it is not available the browser voice takes over. The "instant browser voice" may be an online
    voice, and Setup says so when the browser has no device voice (`Speaker.deviceVoice()`).
    Offline, a line uses the instant voice (`SpeakOpts.localOnly`).
  - Wave 11 removed the device-only voice rule and the text-only interviewer: they existed only for
    Private mode.
  - The speaker gets a spoken form of code (`src/session/spokenCode.ts`: `dp[i - 1]` → "dp of i
    minus 1", `n^2` → "n squared"); the transcript keeps the code as written.
- The ⚡/☁ badges and the Hybrid meter show only what telemetry recorded (`response.inferenceSource`).
  A line from layer 1 carries the plain "bank" badge (`OutLine.source` is `'bank'` in
  `src/session/effectsLines.ts`; `src/ui/components/SourceBadge.tsx`); the meter counts rule-only
  calls (source `rule`) as "by fixed rules, no model".

### 9.11 The dev trace and the frozen copies for device tests

- **Dev trace** (`src/app/devTrace.ts`). In a dev build, `src/App.tsx` wraps `services.ai.run` so that
  every model call leaves a short record: task, time, engine, model, what went in (for
  `interviewerTurn`: the turn, and the brief's `mustReply`, `maySpeak`, pending question and
  safety-net line) and what came out (kind, act, say, intent, `guardNote`), or the error. It keeps
  the last 400 records, clips strings at 200 characters, and stores them in this tab's
  `sessionStorage` (`speakthrough.devTrace`). Read it with `window.__speakthroughTrace.entries()`.
  Nothing in it is sent anywhere, and production builds never load it. It was added because a reply
  went missing in two device runs of twenty and nothing recorded why.
- **Frozen copies.** Agents keep editing the main tree while the owner tests on the device, and Vite's
  hot reload would restart a running interview. So device tests run from a git worktree of a fixed
  commit, outside the main tree (detached HEAD, `node_modules` linked to the main tree's). The
  retest copy is served on `127.0.0.1:5173` (the origin that already has the microphone permission)
  with hot reload off; the evals copy on port 5175 (`vite.evals.config.ts`, also without hot
  reload). The retest copy's Vite config is local to that worktree and not in the repository. To
  test a newer commit, move the worktree to it and restart its server.

### 9.12 Still on the iteration-1 path, or off the live path

- Off the live path (kept as rule fallbacks and for evals): the model calls of `classifyUtterance`,
  `classifyApproach`, `answerClarification` and `interviewerReply`. Their rules still run.
- `pickHint`, `pickFollowUp`, `howToSay`, `reviewCode`, `finalReport` and `speak` are as in
  iteration 1.
- With `interviewMode` null (iteration-1 fixtures and records), the session runs the iteration-1
  path with its old voice behaviour. That path is still in the tree (backlog 50).
- Cut from v0.3: cloud audio, the Live API, speculative brain calls, a spoken backchannel.

## 10. Measured on the device (2026-11-24, and 10.7 on 2026-11-25)

Chrome 158 on the owner's Linux laptop (Gemini Nano on the GPU), from
`docs/iter2/device-measurements.md` unless a line says otherwise. The speech clips were clean
synthetic speech, so the hearing numbers show what each engine can do and how fast, not how it
copes with a real accent. Only the owner's own voice can measure that. The owner's spoken retest of
the wave-9 build led to wave 10, but its hearing accuracy is not measured here, and no spoken
session has been measured on the build after waves 10 and 11.

### 10.1 Chrome's speech recogniser

- On-device, only the lowest tier is available (`command`); `dictation` and `conversation` are
  unavailable (en-US, en-GB, en-IN, cmn-Hans-CN). With `processLocally: false` all three are available.
- `recognition.start(track)` works on-device with a WebAudio track.
- Interim results stop exactly when the speech stops. **The last sentence is not finalised by
  silence**: 6 s later there was still no final; it came only after `stop()`. So the end of a turn is
  our own timer (energy VAD and interim activity).
- `unspokenPunctuation = true` works on-device, but then no final arrived before `stop()` and the final
  held only the first sentence. Left off.
- New-origin trap: on an origin that never used it, `available()` says `downloadable` and `start()`
  fails, although the pack is on disk. One `SpeechRecognition.install()` in a user gesture fixes it.
  An `AudioContext` needs `resume()` in the same gesture on an origin without microphone permission.
- Phrase boost 5 wrote a Mandarin sentence and background speech as "greedy …"; clean English came out
  the same at no boost, 2 and 5. Boost 2 is used.

### 10.2 Gemini Nano hears audio (Prompt API, audio input)

- A WAV blob (16-bit PCM mono) works next to a text part. Base session + `clone()` per call works.
- Whole clips: 0.84 s (19 s clip), 1.04 s (20 s), 1.15 s (23 s), 1.50 s (30 s); 0.8 to 1.4 s through the
  app's own code for 20 to 30 s clips. First call after create: 2.4 s. Short 4 to 8 s clips: 350 to
  660 ms. A clip plus the prompt costs about 230 to 300 tokens of the 9,216 window. `LanguageModel.create`
  with audio: 0.2 to 0.3 s warm, 4 s and once 15 s cold.
- Accuracy on the clean clips: word error rate 0.00 to 0.04; it wrote "dp of i" and digits correctly and
  kept punctuation.
- The prompt decides whether it transcribes or invents: the literal prompt never invented in 8 clips; a
  prompt that told it to expect an accent and restarts made it invent a monologue and run 6 to 8 s. Any
  mention of Mandarin, or a JSON language field, made it write English speech as Chinese.
- Mandarin: the literal prompt returns correct Chinese characters. The second "meaning in English" call
  took 0.4 to 0.8 s and gave the right meaning.
- Giving it the recogniser's draft as a hint made it copy the draft's mistakes.

### 10.3 The interviewer's reply

- **Cloud `gemini-3.5-flash-lite`**, one context-rich prompt, 10 moments rebuilt from the owner's real
  session: 8 of 10 good, 0.8 to 2.0 s each (one free-tier timeout).
- **Gemini Nano, same prompt, zero-shot**: 4 to 5 of 10 acceptable, 0.8 to 4.2 s.
- **Gemini Nano with the built prompt**: first token after 0.25 to 0.45 s, then about 110 characters a
  second. The 14-key verdict took 3.1 s on average and up to 5.1 s, and was right in about 10 of 14
  moments.
- **Gemini Nano as a rewording step** (6 keys): 13 of 14 by the checks in 1.3 s, but it copied the
  prepared line word for word every time.
- **Decision**: Nano does not word the interviewer's replies (9.8).

### 10.4 Free-tier cloud

- The cloud brain answers in 0.9 to 1.6 s per turn in a good minute. In a bad minute about half of the
  calls took longer than 3.5 s (the deadline was 3.5 s then; it is 2.8 s since wave 4). A burst of
  calls (one every 2 to 3 s) gave 3 timeouts in 7 calls and then 429 for a minute. The app's call path
  was compared with a direct SDK call and is not the cause. At wave 8c layer 1 then answered those
  turns; since wave 10 such a turn is asked again and, with no answer, held over (9.2). The project
  moved to the paid tier on 2026-11-25 (10.7).
- `gemini-3.8-flash-tts`: several 429s; about 2 to 3 requests a minute go through. The browser voice
  takes over.
- Cloud `responseSchema` rejects `additionalProperties` (the app strips it for the cloud).

### 10.5 Chrome 158 API names

`session.contextUsage`, `session.contextWindow` (9,216) and `measureContextUsage()` exist; `inputUsage`,
`inputQuota` and `measureInputUsage()` do not.

### 10.6 The built app at wave 8c (2026-11-24, evening)

Measured by the lead on the owner's laptop; not yet in `device-measurements.md`.

- A full typed interview in Hybrid mode: 12 cloud replies of 12, each in 1.0 to 1.7 s
  (`gemini-3.5-flash-lite`, free tier, in a good minute).
- Private mode: replies from the rules in about 0.3 s, with exactly one disclosed cloud call (the code
  review after every hidden test passes). (History: Private mode was removed in wave 11, 2026-11-25.)
- The brain evals on the cloud (`?evals&task=interviewerTurn&engine=cloud`): 16 of 16 moments
  (`src/ai/evidence/brainMoments.ts`; one run, free tier).
- The suite at `f6a6e44`: 4,544 unit tests and 3 end-to-end tests pass.

### 10.7 The built app after wave 10 (2026-11-25)

Measured by the lead on the owner's laptop, paid Gemini tier; not yet in `device-measurements.md`.

- A full typed interview: 12 of 12 replies written by the cloud (`gemini-3.5-flash-lite`), each in
  1.0 to 1.35 s, with no second attempt.
- The brain evals on the cloud: 21 to 22 of 23 labelled moments (the wave-10 set adds moments in
  `src/ai/evidence/brainMoments10.ts`), 1.13 s on average.
- After wave 11 (Private mode removed), a typed check of five turns: four replies written by the
  cloud in 1.1 to 1.3 s, and silence after "let me think" (the model was asked and said nothing).
- The suite after wave 11: 4,755 unit tests and 3 end-to-end tests pass.

**Not measured yet:** a spoken session on the build after waves 10 and 11. The list below (from
10.6) still holds.

**Not measured yet (10.6):** the owner's real voice and accent through the recogniser and Nano hearing on
v0.3; echo and barge-in with real audio (with and without headphones); by ear, that nothing is said
before an interviewer line any more (the cloud voice used to read its direction "Say calmly:" aloud;
fixed in `b97038f`); free-tier reliability over a whole day.
