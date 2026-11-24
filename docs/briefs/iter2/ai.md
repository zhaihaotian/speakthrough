# v0.3 brief: AI layer (the brain, the ears' model call, engines, privacy, layer-1 cues)

Owned paths: `src/ai/**`.

You build the two v0.3 tasks on two engines, the engine-order options, the privacy locks for them,
the layer-1 cue categories, and the evals from the evidence.

Read: `docs/briefs/iter2/README.md`, `acceptance.md`, `CLAUDE.md`; contracts marked v0.3 in
`ai.ts` (`DIRECT_TASKS`, `interviewerTurn`, `hearTurn`, `BrainNotes`, `RunOpts.ruleOnly / engines /
deadlineMs / speculative`, `MissReason`, `AiMissError`, `AiClient.prepareInterview`,
`Readiness.onDeviceAudio`), `interview.ts` (`TurnBrief`, `BrainVerdict`, `BrainIntent`,
`LAYER1_CATEGORIES`, `FILLER_WORDS`), `config.ts` (`HYBRID_TASKS`, `AUDIO_TASKS`,
`routing.brain / hearing`), `factories.ts` (`AiDeps.cloudBrainAllowed`), `telemetry.ts`
(`speculative`, `discarded`); `src/types/chrome.d.ts` (LanguageModel audio, `clone`); the fixture
`src/session/fixtures/evidenceCoinChange.ts`. Measured facts (lead, Chrome 158):
- Nano takes a WAV Blob (16-bit PCM mono) as `{ type: 'audio', value: blob }` next to a text part,
  with `expectedInputs: [{type:'audio'}, {type:'text', languages:['en']}]`; a base session +
  `clone()` per call works; 0.84–1.5 s for 19–30 s clips, 2.4 s on the first call after create;
  word error rate 0.00–0.04 on clean speech; it writes "dp of i" and digits. **Passing the draft
  as a hint makes it copy the draft's errors: never pass it.**
- **Hearing prompts (device-measurements.md, addendum 11:15: read it before writing `hearTurn`)**:
  a 16 kHz mono WAV of 4–8 s is transcribed in 350–660 ms. The wording decides whether Nano
  transcribes or invents. GOOD: system "You transcribe what a candidate says in a coding interview.
  … <problem one-liner>. Words likely to come up: <vocabulary>." + user "Transcribe this audio word
  for word. Output only the words that are spoken in the audio, nothing else." BAD: "expect an
  accent, hesitations…" (it invented a monologue and ran 6–8 s); ANY mention of Mandarin/Chinese or
  a `lang` field (it wrote English speech as Chinese); `responseConstraint` with audio (schema text
  transcribed, slow). With the GOOD prompt Mandarin comes back as correct Han characters.
- The Firebase SDK cannot carry audio to the device and silently sends an audio request to the
  cloud under PREFER_ON_DEVICE (diag-ai (c)): audio goes only through a direct Prompt API call.
- One context-rich prompt: cloud `gemini-3.5-flash-lite` 8/10 good replies in 0.8–2.0 s; Nano
  zero-shot 4–5/10 in 0.8–4.2 s. Nano's weak spots: chatting during thinking aloud, role confusion
  ("I will add a check…"), misreading which statement is on a line, copying the whole conversation
  into `heard`. Cloud's: replying mid-explanation, inventing what a garbage fragment said.
  Cases and raw outputs (read-only; they hold the owner's words: copy only CLEANED excerpts, no
  profanity, no personal data, into `src/ai/evidence/` for your parse tests): `<scratch>/59b180dd-a147-4b73-901b-2a4f5c2f6e87/scratchpad/records/`
  (`brain-cases.json`, `lab-brain1.json` = Nano, `lab-brain1cloud.json` = cloud; synthetic clips
  `clip-*.wav` for `hearTurn` evals).
- The cloud `responseSchema` rejects `additionalProperties` (`toCloudSchema` strips it).

Stubs you replace: `ITER2-STUB(ai)` in `tasks/interviewerTurn.ts`, `tasks/hearTurn.ts`,
`tasks/index.ts`, `tasks/classifyUtterance.ts`, `client.ts`, `fake.ts`, `readiness.ts`,
`schema.test.ts`, `evals.test.ts`.

## Build
**`interviewerTurn`** (`tasks/interviewerTurn.ts` + e.g. `brainPrompt.ts`, `brainGuard.ts`):
- System prompt (static, ≤ 1.2k tokens): a friendly, concise senior engineer running a mock coding
  interview in English with a non-native speaker; the draft comes from speech recognition and may
  contain misheard words (fix only misheard words, keep their grammar, never invent a sentence for
  a fragment); obey the brief (`mustReply`, `maySpeak`, `hint`, `nextGoal`, `mandatory` +
  `fallback`); at most 2 sentences / 35 words, one question at most; never the fix, never code,
  never "wrong", never a technique they have not named, no "I will…" about their code; quote the
  facts exactly (inputs, line numbers, exception names, line text). JSON only.
- `buildPrompt`: notes (statement, examples, facts, edge cases, approaches; never the reference
  solution), the brief as plain text, the code numbered (`"  7| for value in coins :"`, ≤ 80
  lines; when clipping keep the lines named in the facts), the recent lines, the draft and the heard
  text. Same prompt and schema on both engines; the device leg adds 4–6 few-shot examples from
  **longest-substring**, not coin-change (thinking aloud → silent; constraint question → answer;
  "is that okay" after an approach → confirm + next goal; "line N" syntax question → answerCode;
  "let me run it first" → ack; wrong value for a crashing input → probe).
- Schema (closed, every enum listed) for the raw output: `heard, kind, also, answersPending,
  approachId, approachQuality, time, space, edgeIds, answerValue, lineRefs, act, say, intent`.
- `parse` → `BrainVerdict` plus the CONTENT guards (`guardNote` + `say: null` when one fires):
  technique words the candidate has not used (reuse `approachGuard`), code blocks or assignments,
  "wrong", agreement words when `answerValue` ≠ the expected value in the facts, more than 2
  sentences or 35 words, role confusion (`\bI(?:'ll| will| am going to) (?:add|fix|change|write)`),
  numbers or inputs not in the facts, code or notes. Agreement words (yes, right, correct, exactly,
  sure, good) are banned when `brief.failing` is set and `answerValue` ≠ `failing.expected` or
  `failing.crashed` (structured: never parse the facts' prose). Quoting a line's text exactly as a
  fact gives it (in backticks) is not "code". `heard` that differs from `turn.heard` (the text the
  brain was given) by more than 40 % of words → `heard = turn.heard`; skip this check when
  `turn.lang !== 'en'` (the draft of Mandarin is noise). Only the session uses `heard` (as the line
  text when hearing did not run); the policy never reads it. Unparseable output → miss `'badOutput'`.
**`hearTurn`** (`tasks/hearTurn.ts`), plain-text output, no `responseConstraint`:
1. Transcribe with the GOOD prompts above (problem one-liner + vocabulary in the hearing base
   session's system prompt; the user part is the literal "Transcribe this audio word for word…"
   next to the audio). Never mention Mandarin. Never pass the draft.
2. Detect Mandarin in code: Han characters in the transcript → `lang` 'zh' (mostly Han) or 'mixed'
   (Han and English words); `original` = the transcript. Then a SECOND call on the same clip:
   "The speaker is talking in Mandarin Chinese, maybe with English terms. Write in English what the
   speaker means, as one line of plain text, and nothing else. Do not answer the speaker." → `text`.
   Never use that prompt on English. `purpose 'zhHold'` always makes both calls.
3. English: `text` = the transcript, `lang` 'en', `original` null.
4. Guards on every call: the `signal` reaches the model call (a runaway generation blocks the one
   device model for everything; a JS-only timeout does not stop it); reject output longer than
   4.5 words per second of audio + 6 words, or empty → miss. Both calls fit in
   `hearing.deadlineMs` (measured 0.35–0.8 s each).
**Engines** (`sdk.ts`, `port.ts`, `client.ts`, new e.g. `deviceSession.ts`):
- Device leg: direct Prompt API. `prepareInterview(notes)` creates the brain base session
  (`initialPrompts`: system + notes + few-shot) and the hearing base session
  (`expectedInputs` audio + text en); each call `clone({ signal })` and destroys the clone after;
  brain calls use `responseConstraint` + `omitResponseConstraintInput`, hearing calls none; recreate a base on error or context
  overflow; lazy create when `prepareInterview` was not called. Calls go through the single device
  queue (interactive priority; a speculative `hearTurn` is abortable and never blocks the brain).
- Cloud leg (`interviewerTurn` only): Firebase AI Logic `ONLY_IN_CLOUD`, the first model of
  `cloudModelChain`, one try within the deadline (no chain walk, no retry). Never PREFER.
- `run` for `DIRECT_TASKS`: walk `opts.engines` (default `['device']`) within `opts.deadlineMs`
  (default `routing.brain.cloudDeadlineMs` / `deviceDeadlineMs`, `routing.hearing.deadlineMs`);
  reject `AiMissError` with the last engine and reason (`timeout`, `quota` for 429, `offline`,
  `unavailable`, `badOutput`, `refused`, `error`); abort → `AiAbortedError`. Record telemetry
  honestly (`on_device` / `cloud`, `speculative`; a speculative call the caller aborts before it
  answered → `discarded: true`, `ok: false`; one that answered counts as a normal call even if the
  session then does not use it).
- `ruleOnly`: prefilter + rule, no model, source `'rule'`.
- `Readiness.onDeviceAudio()`: availability with audio + text en inputs, same timeout as `onDevice`.
**Privacy locks**: `'cloud'` is refused for `AUDIO_TASKS` always and for `HYBRID_TASKS` unless
`deps.cloudBrainAllowed?.()` or `deps.cloudAllowedForPrivate()`; every other task routes as today.
**Layer-1 cues** (`tasks/cues.ts`, `classifyUtterance` prefilter/rule only): `codeQuestion`
(`line \d+(st|nd|rd|th)?`, "line eleven", "my code", "this line", syntax/grammar/compile/"why does
it crash"), `checkIdea` ("is that okay/ok/right/fine", "does that make sense", "sounds good?"),
`clarifyLast` ("what do you mean", "sorry, what", "I don't understand the question"), `willRun`
("let me run (it) first", "before that", "I'll test it first") and the **done veto** (a done phrase
followed by a trailing intent is `willRun`, not `done`), filler-only → `smallTalk` with no
side effects. Keep the model schema without `LAYER1_CATEGORIES`. Remove the "Good question.
Assume" formula from `answerClarification` and add the echo guard ("Assume you'd assume").
**Fake client**: stays rule-only; `DIRECT_TASKS` miss with `'unavailable'`; `ruleOnly` is a no-op.
**Evals** (`?evals`): `interviewerTurn` cases from the fixture (one per acceptance moment, each with
must/never regexes, as in diag-ai (f)) on both engines (two columns), in `runEvals`; `hearTurn` on
the synthetic clips above: export `runHearEvals(clips: { name: string; audio: Blob; script: string;
mustContain: string[] }[], ai)` from `src/ai/evals.ts` (word error rate + must-contain terms; clips
stay out of git). The lead adds the file input to `src/app/Evals.tsx` (lead-owned) and calls it.
Hold out half.

## Tests (name them after the items)
Layer 1: for every evidence turn, `classifyUtterance` (+ `classifyApproach` where the row has an
approach) with `ruleOnly` on `turnText(seg, 'heard')` and on `turnText(seg, 'draft')` gives
exactly `layer1Info(seg, …)` (category, also, approach, edgeIds, time, space; skip the draft where
it is null). Acceptance 6–8 (cue routing part), 18 (CI part: the privacy matrix of every task × hybrid /
private / cloud mode / offline × engines option, audio never to the cloud), 21 (content-guard
table), 28 (abort → `discarded`; an answered speculative call counted); `hearTurn` on a fake
`LanguageModel`: English → one call, Han → two calls with `original`, the runaway guard, no
Mandarin wording in the first prompt; recorded raw outputs of both engines through `parse`;
`prepareInterview` / clone / destroy with a fake `LanguageModel`; deadline → `timeout`; 429 →
`quota`; the device queue keeps hearing ahead of `polishEnglish`. Keep `evals.test.ts` green.

## Do NOT
Send audio through the Firebase SDK or to the cloud. Make speculative brain calls. Put the
reference solution in any prompt. Change policy decisions (the policy owns them).

Final report: the README's format.
