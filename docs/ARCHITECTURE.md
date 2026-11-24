# Speakthrough — Architecture & parallel build plan (v0.2, updated for v0.3)

> 2026-11-24, v0.3 (iteration 2): the conversation was rebuilt in three layers (rules, ears, brain). **Sections 9 and 10 describe the live path and the device measurements; read them first.** Sections 1–8 are the iteration-1 plan. They stay for history and for the parts v0.3 did not change (stack, Firebase gotchas, App Check, runner, Firestore). Where they describe the old conversation path, a "v0.3" note says so. The decisions behind v0.3 are in `docs/iter2/decisions.md` (the afternoon addendum wins) and `docs/iter2/device-measurements.md`.

> 2026-11-23: the contracts in section 3 now live in `src/contracts/` (one folder, lead-owned) and are the source of truth; where this document and the code differ, the code wins. Agent rules and the ownership table are in the root `CLAUDE.md`. Changes from the draft: `Approach.tier` replaces `optimal`, hints are a 4-rung object (level 1 is generic), tests may use `argsPy`, every problem carries a `slowSolution`, Pyodide is served from our own origin (`public/pyodide`, copied at install), and the judge logic is one Python file (`src/runner/harness.py`) shared by the browser worker and the bank check.

Audience: the coding agents that will build the app in parallel. Product requirements live in [SPEC.md](SPEC.md); the visual target is [mockup.html](mockup.html). UI text must be English.

## 1. Stack

Matches the official Chrome sample and the strongest other entries.

- Vite 8 + React 19 + TypeScript (strict; pin TS 5.9 if TS 7 tooling causes trouble), single-page app, deployed to Firebase Hosting with an SPA rewrite.
- **Firebase JS SDK `firebase@13.4.0`**: `firebase/app`, `firebase/ai`, `firebase/app-check`, `firebase/remote-config`, `firebase/auth`, `firebase/firestore`.
- Code editor: **CodeMirror 6** via `@uiw/react-codemirror` + `@codemirror/lang-python`. It is small, needs no worker setup, and an interview pad doesn't want autocomplete. Monaco is about 100 MB and needs worker setup.
- Python execution (**P0** since 2026-11-23): Pyodide in a module worker, pinned version from jsDelivr, preloaded during Setup and cached so it works offline. **Run** executes the visible examples plus user-added inputs (stdout, return value, traceback). **I'm done** (button or spoken) runs the hidden tests silently with a per-test timeout; the `large` test is timed against the reference solution in the same worker (more than 10x slower = "too slow"). Kill runaway code with `worker.terminate()` and restart the worker. **Do not** enable cross-origin isolation headers: they can break the reCAPTCHA scripts that App Check needs.
- Speech: Web Speech API `SpeechRecognition` with `processLocally = true` (on-device) when available; `speechSynthesis` for the interviewer voice. *v0.3: the app owns the microphone and feeds the recogniser with `start(track)`; Gemini Nano hears each closed turn (section 9).*
- *v0.3: the Translator path below is kept only for machines without Nano audio input. Elsewhere the held audio goes to Nano's audio input, which gives the English meaning (section 9.5). The note "never send Chinese text to Nano" still holds; Nano now hears Mandarin audio instead.* Chinese help ("How to say it", SPEC §4.1 rule 7): while the hold-key is down, stop the `en-US` recognizer and start a `zh-CN` one (`processLocally = true`; one recognizer at a time); on release, translate with the Chrome **`Translator`** API (zh → en, on-device), then `howToSay` on Nano rewrites it as spoken interview English with 1–2 alternatives. **Never send Chinese text to Nano**: `LanguageModel.availability` returns `unavailable` for `languages: ['zh']`. Install the `zh-CN` speech pack and the zh→en translator during Setup (`Translator.create()` needs a user gesture). Typed Chinese goes through `LanguageDetector` first. The result never reaches the interviewer prompt.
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

*v0.3: this is the iteration-1 plan. The v0.3 conversation lives mainly in `src/session/turns.ts` (turn assembler), `hearing.ts`, `turnFlow.ts`, `brain.ts` (engine switching), `voice.ts`, `zhFlow.ts`, `codeFacts.ts`, `src/session/policy/**` (brief and supervisor), `src/ai/direct.ts`, `src/ai/sdk.ts`, `src/ai/tasks/{hearTurn,interviewerTurn,brainPrompt,brainGuard,cues}.ts` and `src/runner` (`check`).*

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

*v0.3: the draft below is history. The real contracts are in `src/contracts/`. `TaskName` there adds `interviewerTurn` and `hearTurn`; `InterviewMode` is `'hybrid' | 'private'`; `AiSource` adds `'rule'` (answered by deterministic code).*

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

*v0.3: the shape below is the iteration-1 draft. The real type and defaults are `RoutingPolicy` and `DEFAULT_ROUTING` in `src/contracts/config.ts`; the v0.3 fields `brain`, `hearing` and `floor` are in section 9.3.*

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

*v0.3: still the policy's pipeline, with two changes: a crash is never asked as "what does your code return"; the question names the crash line and asks about it (section 9.1). A stale crash (code changed since the run) is called "the last run, before your edit".*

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

## 9. The v0.3 conversation (live path)

Sources: `docs/iter2/decisions.md` (the afternoon addendum wins over the earlier sections), `docs/briefs/iter2/README.md`, `docs/briefs/iter2/fixwave.md`. Types: `src/contracts/**` (look for "v0.3").

### 9.1 Three layers

Each layer is the fallback of the one above, so **the app always answers**.

| Layer | What | Where it runs | Fallback |
|---|---|---|---|
| 1. Rules | Turn assembler and floor; checklist policy; code facts from the hidden tests (first failing test with its crash: exception type, message, line number and the text of that line; expected and got; passed/total); syntax check (`runner.check(code)`: `ast.parse` in the warm worker → `{ ok, line, message }`); "I'm done" veto ("let me run it first" is not done); reply-always (an answer to the interviewer's own question always gets words; no agreement words when the answer differs from the expected value); rule classifier (`cues`) and lines with variants | deterministic code (`src/session`, `src/session/policy`, `src/ai/tasks/cues.ts`, `src/runner`) | none: it is the floor. It is the whole interviewer in `?fake=1` and in Private mode |
| 2. Ears | One app-owned microphone; draft captions from Chrome's on-device recogniser; `hearTurn`: Gemini Nano hears the turn's audio and writes the text the interviewer reads; Mandarin meaning | device only; audio never leaves it | the draft stands |
| 3. Brain | `interviewerTurn`: one call per closed turn. Input: problem and hidden notes (never the reference solution), the policy's brief, the code with line numbers, the test facts, the syntax check, the last 10 lines of conversation, the heard turn. Output JSON: repaired `heard`, what the turn is (category, approach, complexity claims, edge cases, so the checklist keeps working), `act` (silent or reply), `say`, and an `intent` the policy can count | Hybrid: cloud `gemini-3.5-flash-lite` through Firebase AI Logic. Private: not used (see 9.4) | layer 1's line for that situation |

The policy is the **supervisor** of the brain. Before the call it writes the brief: phase, the pending question and its wording, `mustReply`, `maySpeak`, covered and missing checklist items, the next goal as a plain sentence, the hint cap and the rung's text, time left, strictness, and plain-sentence facts (the crash, the referenced line's text). After the call it applies the classification to the checklist and enforces `mustReply` / `maySpeak`, the hint cap, repeat and cooldown rules, and content guards: no code written for the candidate, no fix, no technique they have not named, no "wrong", at most 2 sentences, no role confusion ("I will add..."). It accepts, trims or replaces `say`. Mandatory moves (the "I'm done" questions, time warnings, wrap-up, follow-ups) keep their meaning; the brain may only word them with the real facts.

The cloud prompt treats layer 1's line as a **safety net**, not a line to read out. Three cases: a question about the problem gets the one fact asked for and no question back; a question about the code is answered about that line first; otherwise one short reaction in the model's own words, then the safety-net question with its facts unchanged. (The first prompt called it the "fallback line"; flash-lite then copied it in nearly every moment.)

Other rules on the v0.3 path: a crash is never phrased as "what does your code return"; a crash question never names one subscript unless a fact says which one overflowed ("How long is `dp` there, and which index on that line reaches past its end?"); a different failure after a fix says the progress first; the complexity question is asked at most twice before coding, then parked until the code passes or the wrap-up; "Good question." is gone.

### 9.2 One candidate turn, in order

```
mic track (getUserMedia once, in the Start click; echo cancellation, noise suppression, auto gain, mono)
 ├─ Chrome recogniser start(track) ──► interim + finals ──► turn assembler (one growing line per turn)
 ├─ AudioWorklet ring buffer (16 kHz mono PCM)                     │  floor {open:true} at the first voice or word
 └─ energy VAD ──► lastVoiceAt() ──────────────────────────────────┤
                                                                   ▼
   silence ≥ 600 ms ──► speculative hearTurn(clip)   (dropped if the voice comes back)
   silence ≥ 1.2 / 2.5 / 4.5 s (by how the text ends), typed / Ask / Ctrl+Enter at once, 45 s cap ──► turn CLOSES
                                                                   ▼
 heard text = hearTurn text (≤ 2.5 s), else the draft  ──► line text replaced, draft kept as heardAs
 layer-1 info = classifyUtterance [+ classifyApproach] with ruleOnly (no model call)
 facts = buildCodeFacts({ text, code, judged code, syntax: runner.check(code) })
 brief = policy.brief(...)                                            (pure)
 brain = brief asks for it and an engine is up ? interviewerTurn(...) : null   (a miss → null THIS turn)
 decision = policy.dispatch({ kind: 'turn', ..., brain })            (guards; rejected or missing → layer 1's line)
 speak decision.say ──► at the end of playback: policy.dispatch({ kind: 'spoken', ... })
                        (a pending question counts from HERE)
```

- A turn closes after silence measured from the candidate's **last voiced moment**, never from a recogniser final (the on-device recogniser does not finalise the last sentence until `stop()`, see 10.1). 1.2 s when the text ends addressed to the interviewer (a question cue, "is that okay", "line N", a done phrase with nothing after it) or completes an answer to a pending question; 2.5 s after a complete sentence; 4.5 s after a dangling ending or a filler. While a complexity question is pending, a turn closes at 2.5 s unless its text has complexity words.
- Filler-only turns ("um", "uh", "ah", "hmm") are discarded: no reply, and they never answer anything. A turn the VAD opened with no words closes and is discarded after about 1.0 s without voice.
- While a turn is open, the interviewer's unprompted lines wait (`floor` event), then need 2.5 s of quiet; a line still waiting after 20 s is dropped.
- `spoken` event: a pending question counts from the END of its playback. Words heard before that never answer it.
- Hearing and the brain never run on typed turns' audio (there is none).
- Speculative brain calls are not made (cloud quota). `hearTurn` is the only speculative call.

### 9.3 Routing fields (defaults from `DEFAULT_ROUTING` in `src/contracts/config.ts`)

Remote Config (`routing_policy`) may override them; every value is validated, and Remote Config never decides where private data goes.

| Field | Default | Meaning |
|---|---|---|
| `brain.cloudDeadlineMs` | 3500 | Cloud brain deadline per turn (Hybrid). A miss: layer 1 answers this turn |
| `brain.deviceDeadlineMs` | 4000 | Device brain deadline per turn, when the device leg is on (off by default, see 9.4) |
| `brain.missesBeforeSwitch` | 2 | Cloud misses in a row before later turns leave the cloud (a 429 or offline switches at once) |
| `brain.cloudRetryAfterMs` | 60000 | After a switch, try the cloud again after this long |
| `brain.recentLines` | 10 | Transcript lines of context per turn |
| `hearing.deadlineMs` | 2500 | Give up hearing and keep the draft |
| `hearing.speculativeAfterMs` | 600 | Start hearing after this much silence; dropped if speech resumes |
| `hearing.maxClipMs` | 30000 | Longest clip per call; longer turns are heard in pieces |
| `hearing.padMs` | 300 | Audio kept before the first and after the last voiced moment |
| `floor.addressedMs` | 1200 | Close after this silence when the turn is addressed to the interviewer or answers a pending question |
| `floor.completeMs` | 2500 | ...after a complete sentence |
| `floor.danglingMs` | 4500 | ...after a dangling ending or a filler |
| `floor.maxTurnMs` | 45000 | Hard cap on one turn |
| `floor.unpromptedQuietMs` | 2500 | Quiet needed (no open turn) before an unprompted line |
| `floor.unpromptedGiveUpMs` | 20000 | An unprompted line still waiting after this is dropped |

Task routing: `interviewerTurn` and `hearTurn` are `DIRECT_TASKS`. Their mode entry is not read; the engine order comes from the session (`RunOpts.engines`), never from Remote Config. `interviewerTurn` is the only `HYBRID_TASKS` entry (the user may send it to the cloud by choosing Hybrid); `hearTurn` is the only `AUDIO_TASKS` entry (never the cloud, in any mode). `polishEnglish`, `pickHint`, `pickFollowUp` and `howToSay` keep their model calls through Firebase AI Logic hybrid inference (`PREFER_ON_DEVICE`); `reviewCode`, `finalReport`, `generateProblem` and `speak` stay cloud only.

### 9.4 Where the brain runs, and the engine switch rules

`Settings.interviewMode` is `'hybrid' | 'private' | null`. It is null until the user picks on Setup; Start is disabled until then; Hybrid is marked Recommended.

- **Hybrid**: cloud `gemini-3.5-flash-lite` through Firebase AI Logic (`ONLY_IN_CLOUD`), deadline 3.5 s.
  - A miss gives layer 1's line for **this** turn.
  - 2 misses in a row, a 429, or going offline: later turns use layer 1, and the room shows a banner. The cloud is tried again after 60 s.
  - What leaves the device: the text of the conversation, the code and the test facts, per turn. Never audio.
- **Private**: the reply is layer 1's own line, at once (0 ms). No model words it. Setup says so.
- **Cloud mode** (no on-device model on this machine, after consent): the brain runs in the cloud; captions come from the draft recogniser only (no `hearTurn`).
- **The device leg of the brain is off by default.** Gemini Nano does not word the interviewer's replies (measured, 10.3). The lean device leg (six keys) stays in the code and in `?evals`, so the choice can be measured again on a faster model. `decisions.md` names the switch `routing.deviceBrain: false`. *(At the time of writing `RoutingPolicy.brain` in `src/contracts/config.ts` has no `device` field; check the code for the current name.)* Earlier text in `decisions.md` and `docs/briefs/iter2/README.md` that sends Private mode or a Hybrid switch to "the on-device brain" is superseded.

### 9.5 Ears and Chinese

- **Hearing prompt** (measured, 10.2): a literal transcription prompt with the problem nouns, the entry and parameter names, spoken DSA forms and the identifiers in the candidate's code as vocabulary. Plain-text output (no JSON schema with audio). No mention of Mandarin in the prompt. The draft is never passed as a hint (Nano then copies its errors).
- **Guards on every hearing call**: an `AbortSignal` deadline (a runaway generation blocks the single on-device model for every other task); reject output longer than about 4.5 words per second of audio + 6 words; reject empty output; reject a result with far fewer words than the draft. Any rejection keeps the draft.
- **Mandarin** is detected in code from Han characters in the transcript. Only then a second call on the same clip asks for the English meaning. That prompt is never used on English speech (it paraphrases).
- **Mandarin inside a turn, without the key**: the transcript line shows the English meaning with a "said in Chinese" tag, the coach shows a how-to-say card, and the interviewer gets the English meaning as the candidate's turn.
- **The hold key**: the held audio goes to the same Nano audio call ("meaning in English"), then `howToSay` writes the interview English; the candidate then says it in English (that is the practice). The interviewer does not get held speech. A hold inside an open turn keeps the English said before it.
- **Machines without Nano audio input** keep the iteration-1 Translator path (zh-CN recogniser → Chrome Translator → `howToSay`), warmed up in the Start click.
- The draft recogniser stays on-device (`processLocally`), with a phrase list (problem nouns, entry and parameter names, spoken DSA forms, identifiers from the live code). `unspokenPunctuation` stays off (10.1); punctuation comes from the hearing pass.
- **Coach** (`polishEnglish`, Nano) runs on the heard text and gives no live tip when hearing changed a word of that turn, on turns under 6 words, or on profanity.

### 9.6 Privacy and the voice (CLAUDE.md rule 8)

- The microphone audio never leaves the device, in any mode. The app never sends audio itself.
- What the candidate says (as text), types and their code reach the cloud only through: (a) `interviewerTurn` in Hybrid mode, which the user chose on Setup; (b) `reviewCode` after every hidden test passes; (c) `finalReport` after the user confirms the exact payload; (d) cloud mode on a machine without an on-device model, after consent.
- Only where Chrome has no on-device English speech pack (`install()` failed) does Chrome's own recogniser use its online service. Setup says so and the privacy log records it ("Speech → text").
- **Voice**: in Private mode no interviewer line is given to the cloud voice; the device voice reads the whole interview, Replay and prefetch included. In Hybrid and cloud mode the cloud voice may read every line, also one that quotes the candidate's code or words, and Setup says so. One place enforces it: `src/session/voice.ts`. No per-line content sniffing is left on the v0.3 path. The speaker never gets a backtick (backticks are for the transcript).
- The ⚡/☁ badges and the Hybrid meter show only what telemetry recorded (`response.inferenceSource`); a reply from layer 1 is recorded as `rule`.

### 9.7 Still on the iteration-1 path, or off the live path

- Off the live path (kept as rule fallbacks and for evals): the model calls of `classifyUtterance`, `classifyApproach`, `answerClarification` and `interviewerReply`. Their rules still run.
- `pickHint`, `pickFollowUp`, `howToSay`, `reviewCode`, `finalReport` and `speak` are as in iteration 1.
- With `interviewMode` null (iteration-1 fixtures and records), the session runs the iteration-1 path; it keeps its old voice behaviour.
- Cut from v0.3: cloud audio, the Live API, speculative brain calls. There is no spoken backchannel.

## 10. Measured on the device (2026-11-24)

Chrome 158 on the dev machine (Gemini Nano on the GPU), from `docs/iter2/device-measurements.md`. The speech clips were clean synthetic speech, so the hearing numbers show what each engine can do and how fast, not how it copes with a real accent. Only the user's own voice can measure that.

### 10.1 Chrome's speech recogniser

- On-device, only the lowest tier is available (`command`); `dictation` and `conversation` are unavailable (en-US, en-GB, en-IN, cmn-Hans-CN). With `processLocally: false` all three are available.
- `recognition.start(track)` works on-device with a WebAudio track.
- Interim results stop exactly when the speech stops (a precise "still talking" signal). **The last sentence is not finalised by silence**: 6 s later there was still no final; it came only after `stop()`. So the end of a turn is our own timer (energy VAD + interim activity).
- `unspokenPunctuation = true` works on-device, but then no final arrived before `stop()` and the final held only the first sentence. Left off.
- New-origin trap: on an origin that never used it, `available()` says `downloadable` and `start()` fails, although the pack is on disk. One `SpeechRecognition.install()` in a user gesture fixes it; the Start click calls it whenever the status is not `available`. An `AudioContext` needs `resume()` in the same gesture on an origin without microphone permission.

### 10.2 Gemini Nano hears audio (Prompt API, audio input)

- A WAV blob (16-bit PCM mono) works next to a text part. Base session + `clone()` per call works.
- Whole clips: 0.84 s (19 s clip), 1.04 s (20 s), 1.15 s (23 s), 1.50 s (30 s); 0.8–1.4 s through the app's own code for 20–30 s clips. First call after create: 2.4 s. Short 4–8 s clips: 350–660 ms. A clip plus the prompt costs about 230–300 tokens of the 9,216 window. `LanguageModel.create` with audio: 0.2–0.3 s warm, 4 s and once 15 s cold, so the base session is created in the Start click and kept.
- Accuracy on the clean clips: word error rate 0.00–0.04; it wrote "dp of i" and digits correctly and kept punctuation.
- The prompt decides whether it transcribes or invents: a literal "transcribe word for word" prompt never invented in 8 clips; a prompt that told it to expect an accent and restarts made it invent a monologue and run 6–8 s. Any mention of Mandarin, or a JSON language field, made it write English speech as Chinese. JSON output with audio leaked the schema into the text.
- Mandarin: the literal prompt returns correct Chinese characters (better than the zh on-device recogniser, which got two characters wrong on the same clip). The second "meaning in English" call took 0.4–0.8 s and gave the right meaning.
- Giving it the recogniser's draft as a hint made it copy the draft's mistakes.

### 10.3 The interviewer's reply

- **Cloud `gemini-3.5-flash-lite`**, one context-rich prompt, 10 moments rebuilt from a real session: 8 of 10 good, 0.8–2.0 s each (one free-tier timeout). Weak spots: it replied once in the middle of an explanation, and invented what was heard for a garbage fragment.
- **Gemini Nano, same prompt, zero-shot**: 4–5 of 10 acceptable, 0.8–4.2 s. It did not repair a misheard question, chatted during thinking aloud, confused roles ("I will add a check"), and misread which statement is on a line.
- **Gemini Nano with the built prompt** (`?evals&task=interviewerTurn` plus direct runs): Nano writes about 110 characters a second; the first token comes after 0.25–0.45 s. The 14-key verdict (300–650 characters) took 3.1 s on average and up to 5.1 s, over the 4 s deadline, and was right in about 10 of 14 moments (it asked to clarify a question the notes answer, invented a detail, stayed silent after a finished explanation). Without `heard` as the first key it got worse.
- **Gemini Nano as a rewording step** (6 keys, start from the prepared line): 13 of 14 by the checks in 1.3 s, but it copied the prepared line word for word every time; one output broke its JSON.
- **Decision**: Nano does not word the interviewer's replies. Layer 1's line costs 0 ms and says the same thing. Nano keeps hearing, Mandarin meaning and English coaching.

### 10.4 Free-tier cloud

- The cloud brain answers in 0.9–1.6 s per turn in a good minute; in a bad minute half of the calls miss the 3.5 s deadline. A burst of calls (one every 2–3 s) gave 3 timeouts in 7 calls and then 429 for a minute. The app's call path was compared with a direct SDK call and is not the cause. Hybrid mode then runs on layer 1 for those turns. A real interview sends one call per turn (every 5–20 s); the quota account (or billing) removes the limit.
- `gemini-3.8-flash-tts`: several 429s; about 2–3 requests a minute go through. The browser voice takes over.
- Cloud `responseSchema` rejects `additionalProperties` (the app strips it for the cloud).

### 10.5 Chrome 158 API names

`session.contextUsage`, `session.contextWindow` (9,216) and `measureContextUsage()` exist; `inputUsage`, `inputQuota` and `measureInputUsage()` do not.
