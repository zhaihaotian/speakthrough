# Brief: AI layer (`src/ai/**`)

You build the layer that runs every AI task, on Gemini Nano on-device or on cloud Gemini, through
the Firebase AI Logic Web SDK (`firebase/ai`, hybrid inference). This is the part of the app the
hackathon judges look at most closely.

Read: `CLAUDE.md`, `src/contracts/ai.ts`, `config.ts`, `factories.ts`, `telemetry.ts`, `interview.ts`,
`problem.ts`, `report.ts`; `docs/ARCHITECTURE.md` sections 1, 4, 5 (gotchas and measured facts);
`docs/SPEC.md` sections 5 and 7; `docs/cloud-check.html` and `docs/nano-setup.html` (working calls,
measured on this machine); `node_modules/@firebase/ai/dist/ai-public.d.ts` (the real SDK types:
check every option name against it, do not trust memory);
`github.com/firebase/agent-skills/skills/firebase-ai-logic-basics/` (official patterns).

## Exports

- `src/ai/index.ts`: `createAiClient: CreateAiClient`, `createReadiness: CreateReadiness`.
- `src/ai/fake.ts`: `createFakeAiClient: CreateFakeAiClient` (rules and prefilters only, source `'rule'`;
  used by tests and by the app's `?fake=1` demo mode; `speakStream` throws `AiUnavailableError`).
- `src/ai/evals.ts`: `runEvals(client: AiClient, onProgress?): Promise<EvalReport>`: a labelled set
  (at least 40 utterances for `classifyUtterance` covering every category, 12 approach statements
  for `classifyApproach` against the longest-substring problem, 8 clarifying questions, 8
  `polishEnglish` inputs, 4 `howToSay` inputs) that reports accuracy and latency per task and every
  miss. The lead runs it in real Chrome with Gemini Nano to tune prompts. Use the lines of
  `STEPS_A` / `STEPS_B` in `docs/walkthrough.html` plus your own, in the voice of a non-native speaker
  whose speech went through speech recognition (no punctuation sometimes, "O of n", "hash map").

## Structure

- `sdk.ts`: the only file that imports `firebase/ai` (dynamic `import()`), behind a small port:
  `ModelPort { generate(req): Promise<{ text: string; source: 'on_device' | 'cloud'; model?: string }>;
  ttsStream(req): AsyncIterable<SpeechChunk>; onDeviceAvailability(): Promise<AvailabilityStatus | 'unsupported'>;
  ... }`. Everything else takes a `ModelPort`, so tests inject a fake one.
- `tasks/<task>.ts`: one `TaskSpec` per task: a short system prompt with few-shot examples,
  `buildPrompt(input)`, a JSON schema, `parse(raw)` (validates, throws on bad output),
  `rule(input)` (deterministic fallback; required for every on-device task) and optionally
  `prefilter(input)` (deterministic shortcut that skips the model when the answer is certain).
- `packer.ts`: trims `recent` turns and code so a prompt stays near 1–2k tokens (hard cap 6k,
  estimate chars / 4). On-device calls are single-turn; the system prompt is re-read every call.
- `router.ts`: resolves the effective mode and model chain for a task.
- `client.ts`: `run()`. `readiness.ts`: `Readiness`.

## `run()` rules

1. `prefilter` hit → answer with source `'rule'`.
2. Effective mode: tasks in `CLOUD_ONLY_TASKS` are always cloud. For the rest, start from
   `routing().tasks[task].mode`. **Privacy clamp:** when the task is in `PRIVATE_TASKS` and
   `deps.cloudAllowedForPrivate()` is false, the call must not reach the cloud: check
   `'LanguageModel' in self` yourself (SDK bug: `ONLY_ON_DEVICE` silently uses the cloud when the
   API is missing) and use `ONLY_ON_DEVICE`; any failure falls to the rule. When it is true, use
   `PREFER_ON_DEVICE` (the SDK falls back to the cloud when the model is unavailable) and, on an
   on-device error or timeout, retry `ONLY_IN_CLOUD` down `cloudModelChain`, then the rule.
3. `opts.deviceOnly` forces the clamp; `opts.forceCloud` skips on-device (ignored for private tasks
   when the clamp applies). Offline (`deps.online()` false): no cloud attempt at all.
4. Every on-device call gets `onDeviceTimeoutMs` and an `AbortSignal`; every cloud call gets
   `cloudTimeoutMs` (`strongTimeoutMs` for `finalReport` and `generateProblem`, which use
   `strongModelChain`). Walk the chain on 429 / 5xx / timeout; do not retry 4xx other than 429.
5. Cloud-only tasks reject with `AiUnavailableError` when offline or when the whole chain fails.
   On-device tasks never reject: the rule answers.
6. Record one `CallRecord` per `run()` via `deps.meter.record` (`t: deps.sessionClock()`), with the
   source that actually answered. `source` comes from `response.inferenceSource`, nothing else.
7. `warmUp()`: one tiny on-device prompt, errors swallowed. The first cold call is known to fail
   ("unable to create a session"), and the SDK does not fall back by itself.

## SDK facts to honour (ARCHITECTURE section 1)

- With `mode` set, top-level `model` / `systemInstruction` / `generationConfig` are ignored: cloud
  settings go in `inCloudParams`, on-device ones in `onDeviceParams` (`createOptions.initialPrompts`
  holds the system prompt, `promptOptions.responseConstraint` the JSON schema).
- Pass text-only `expectedInputs` / `expectedOutputs` (`[{ type: 'text', languages: ['en'] }]`) or
  Chrome reports the model unavailable and everything silently goes to the cloud.
- Every schema sets `additionalProperties: false` at every object level (without it Nano adds keys
  and latency doubles) and has no length limits. Check how the cloud side wants its schema
  (`responseSchema` / `Schema` builder vs JSON schema) in the SDK typings and convert if needed.
- Zero-shot classification on Nano is unreliable ("I think I'm done." came back as a question);
  with 6 few-shot examples it scored 7/8. Every on-device classifier needs few-shot examples.
- `getAI(app, { backend: new GoogleAIBackend(), useLimitedUseAppCheckTokens: true })` is done by the
  backend workstream; you receive the instance through `deps.getAi()`.
- TTS: `getGenerativeModel(ai, { model: routing.ttsModel, generationConfig: { responseModalities:
  ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } } } })`. Measured
  3.8 s for one sentence non-streaming, which is why `speakStream` uses `generateContentStream` and
  yields chunks as they arrive (if the model returns a single chunk, yield that one).

## Task notes

- `classifyUtterance`: prefilter the certain cases (explicit "I'm done" forms, "could you repeat",
  "more slowly", "how much time", "how do you say"). After the model, fill `time` / `space` with
  `normalizeBigO` from `@/shared/bigO` when the text states them, and add `edgeIds` by keyword. An
  utterance that answers `pending` is `'answer'`. When torn between `question` and `thinking`,
  choose `unsure` (it only shows a chip; a wrong `question` makes the interviewer interrupt).
- `classifyApproach`: prompt lists id, name, summary, tier. `quality` follows the matched tier
  (`brute` / `better` / `optimal`); `wrong` only when the idea clearly cannot work; else `unclear`.
  Rule: keyword scoring.
- `answerClarification`: answers only what was asked, from `facts`; one or two spoken sentences;
  never the approach, never a hint. If the notes do not cover it: a reasonable assumption
  ("Good question. Assume …") or "That's up to you. Tell me what you'd assume." Rule: best keyword
  match among facts, else that fallback line.
- `interviewerReply`: keep the canonical meaning, at most the same number of sentences, no new
  information, no technique names that are not in the canonical line; otherwise return the
  canonical line. `pickHint`: same idea for a hint rung; never go beyond the rung.
- `polishEnglish`: only when there is a clear, small improvement a learner can reuse; `said` must
  be a substring of the utterance; nothing about accent or pronunciation; nulls when it is fine or
  too short. Include thinking-time phrases when the input is a long hesitation.
- `howToSay`: natural spoken interview English plus 1–2 short alternatives. Input is already English.
- `reviewCode`: complexity must be canonical big-O; `optimal` true only when time and space match
  an optimal approach of the problem.
- `finalReport`: all five dimensions exactly once, scores clamped to 1–4, evidence tied to a
  transcript time. English coaching is never scored and never mentions accent.
- `generateProblem`: full `Problem` JSON (hidden notes, reference solution, slow solution, 10–15
  tests, follow-ups) in our own wording; `source` is `'pasted'` or `'generated'`. `parse` checks the
  structure; the caller validates the tests with the runner.

## Tests (mocked `ModelPort`, no network)

Routing and fallback matrix (on-device ok; throws; times out; cloud allowed or not; offline; chain
walk on 429/503; cloud-only offline rejects), the privacy clamp (a private task never calls the
cloud port when not allowed, under any routing value), telemetry records, schema hygiene (walk
every schema: `additionalProperties: false`, no `maxLength`), `parse` robustness (code fences,
leading text, bad enum), prefilters and rules on the walkthrough lines, packer budgets.

Done when `npx vitest run src/ai` passes and `npx tsc --noEmit 2>&1 | grep '^src/ai/'` is empty.
