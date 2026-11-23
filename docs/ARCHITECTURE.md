# Speakthrough — Architecture & parallel build plan (v0.2)

> 2026-11-23: the contracts in section 3 now live in `src/contracts/` (one folder, lead-owned) and are the source of truth; where this document and the code differ, the code wins. Agent rules and the ownership table are in the root `CLAUDE.md`. Changes from the draft: `Approach.tier` replaces `optimal`, hints are a 4-rung object (level 1 is generic), tests may use `argsPy`, every problem carries a `slowSolution`, Pyodide is served from our own origin (`public/pyodide`, copied at install), and the judge logic is one Python file (`src/runner/harness.py`) shared by the browser worker and the bank check.

Audience: the coding agents that will build the app in parallel. Product requirements live in [SPEC.md](SPEC.md); the visual target is [mockup.html](mockup.html). UI text must be English.

## 1. Stack

Matches the official Chrome sample and the strongest other entries.

- Vite 8 + React 19 + TypeScript (strict; pin TS 5.9 if TS 7 tooling causes trouble), single-page app, deployed to Firebase Hosting with an SPA rewrite.
- **Firebase JS SDK `firebase@13.4.0`**: `firebase/app`, `firebase/ai`, `firebase/app-check`, `firebase/remote-config`, `firebase/auth`, `firebase/firestore`.
- Code editor: **CodeMirror 6** via `@uiw/react-codemirror` + `@codemirror/lang-python`. It is small, needs no worker setup, and an interview pad doesn't want autocomplete. Monaco is about 100 MB and needs worker setup.
- Python execution (**P0** since 2026-11-23): Pyodide in a module worker, pinned version from jsDelivr, preloaded during Setup and cached so it works offline. **Run** executes the visible examples plus user-added inputs (stdout, return value, traceback). **I'm done** (button or spoken) runs the hidden tests silently with a per-test timeout; the `large` test is timed against the reference solution in the same worker (more than 10x slower = "too slow"). Kill runaway code with `worker.terminate()` and restart the worker. **Do not** enable cross-origin isolation headers: they can break the reCAPTCHA scripts that App Check needs.
- Speech: Web Speech API `SpeechRecognition` with `processLocally = true` (on-device) when available; `speechSynthesis` for the interviewer voice.
- Chinese help ("How to say it", SPEC §4.1 rule 7): while the hold-key is down, stop the `en-US` recognizer and start a `zh-CN` one (`processLocally = true`; one recognizer at a time); on release, translate with the Chrome **`Translator`** API (zh → en, on-device), then `howToSay` on Nano rewrites it as spoken interview English with 1–2 alternatives. **Never send Chinese text to Nano**: `LanguageModel.availability` returns `unavailable` for `languages: ['zh']`. Install the `zh-CN` speech pack and the zh→en translator during Setup (`Translator.create()` needs a user gesture). Typed Chinese goes through `LanguageDetector` first. The result never reaches the interviewer prompt.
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

### App Check

- Hosted: **reCAPTCHA Enterprise** (score-based Website key, challenges off, domains `<proj>.web.app` and `<proj>.firebaseapp.com`, never localhost). Call `initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(KEY), isTokenAutoRefreshEnabled: true })` before anything else.
- Local: `self.FIREBASE_APPCHECK_DEBUG_TOKEN = import.meta.env.VITE_APPCHECK_DEBUG_TOKEN ?? true`, only when `import.meta.env.DEV` is true. The token lives in a gitignored `.env.development.local`. A build check fails if `dist/` contains the token.
- Judges simply open the URL; on machines without Nano the app falls back to the cloud, so the judge path must be tested in a fresh Chrome profile.

### Reference code to copy patterns from

- `GoogleChromeLabs/web-ai-demos/firebase-ai-logic/src/main.js` (the only official hybrid sample). The same repo also has `prompt-api-session-compacting`, `speech-api-playground` and `streaming-markdown-html`.
- `firebase/agent-skills` → `skills/firebase-ai-logic-basics/references/usage_patterns_web.md`.
- Strong entries: LoheshM/buildhybridai-2026 (judge-path testing, dist token check), UBayouski/kept (fallback tests, availability states), palashpawar/verbatim (per-task mode table, Remote Config model chain).

## 2. Directory layout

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

On-device inference is single-turn with a 9216-token cap, and latency grows with input size, so aim for 1–2k tokens per on-device prompt. `packer.ts` assembles: system role → problem statement → *only the hidden-note fields the task needs* → rolling summary of earlier conversation → last N utterances verbatim → current code (trimmed around the cursor if long) → task instruction. Hard budget ≤ 6k tokens (estimate as chars/4); typical calls 1–2k. Stuck detection is a cheap heuristic (seconds since last edit + recent utterance categories); Nano only *picks* a rung from the cloud-written hint ladder. Nano never judges code correctness — that is `reviewCode` in the cloud. Use `omitResponseConstraintInput` so JSON schemas don't eat the budget, and never put length limits in schemas. Never send hidden notes to tasks that speak directly to the user, except `answerClarification`, which is instructed to reveal only the asked-about fact.

### Measured on the dev machine (Linux, Chrome 158, 2026-11-22)

- Model download about 3.5 min; English on-device speech pack installed via `SpeechRecognition.install`.
- `answerClarification`: 0.9–1.0 s end to end per call, including about 0.1 s for `LanguageModel.create`. Answers were correct and did not leak the approach.
- `classifyUtterance`: 0.6–1.0 s. **Zero-shot is unreliable** ("I think I'm done." came back as a question). With 6 few-shot examples in the system prompt it scored 7/8; the miss landed in `unsure`, which only shows the Ask chip. Always use few-shot examples for on-device classifiers.
- Without `additionalProperties: false` Nano adds extra keys to the JSON, which doubles latency to about 2 s. Every schema must set it.

### Checked on the dev machine (2026-11-23)

`SpeechRecognition.available` en-US `available`, zh-CN `downloadable`; `Translator.availability` zh→en `downloadable`; `LanguageDetector` `available`; `LanguageModel.availability` with Chinese text input `unavailable`, with audio input `available` (candidate for automatic Chinese detection later, SPEC P1).

### "I'm done" pipeline (SPEC §4.4)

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

Consequences: give every cloud call a timeout and walk the model chain (do not wait 40 s on a 500); interactive cloud calls start with `gemini-3.5-flash-lite`; slow strong models only for work the user is not waiting on (problem notes, final report, with a progress UI); warm the on-device model at session start and retry any on-device error in the cloud. Nothing we need requires billing, so the contest's quota account is unnecessary.

## 6. Firestore data model

```
users/{uid}                       { createdAt, displayName? }
users/{uid}/sessions/{sessionId}  { problemId, startedAt, durationSec, scores{communication,problemSolving,coding,verification},
                                    verdict, hybrid{onDevice,cloud,avgLatencyMs}, phraseTips[], transcriptSynced:false }
```
Full transcripts stay in IndexedDB unless the user turns on sync. Security rules: a user can only read and write their own documents.

## 7. Parallel workstreams (for Ultra Code)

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
