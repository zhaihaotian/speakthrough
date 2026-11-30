# Devpost submission text (draft)

> Draft updated 2026-11-28 for the final build (wave 13): the model-led interviewer, one speech
> engine chosen in Setup (Whisper on your GPU or Gemini Nano), the browser's own voice, and no fallback paths.
> Numbers come from replays of the author's own spoken interviews (typed back into the app with the
> real cloud), a hearing test on 130 real recordings from a public accent corpus, `docs/ARCHITECTURE.md`
> and the test suite. Nothing here may claim more than the submitted build does.

**Project name:** Speakthrough

**Tagline:** Practice coding interviews out loud, in English, with an AI interviewer that listens, reads your code and coaches your English.

**Track:** Web / Chrome

## Inspiration

I am an international student. I can solve the interview problem. What I am not sure about is
whether I can explain it, in English, with someone watching, while I am still thinking.

That gap is common and well documented. More than 300,000 international students study maths and
computer science in the US (IIE Open Doors 2025). When people are asked to think aloud while being
watched, their problem-solving performance drops by more than half (Behroozi et al., FSE 2020).
Interviewing.io's data from 100,000 interviews shows communication works like a pass mark: clear
it and it stops mattering, miss it and you fail. A human mock interview costs $179 to $339.

Interview tools do not teach English. English tools do not understand code. I wanted a free
interviewer you can talk to, built for people who interview in their second language.

## What it does

You pick a classic problem and start talking. The interviewer:

- **waits for whole turns, not fragments.** It waits until you have finished a thought, stays quiet
  while you think aloud, and does not talk over you;
- **hears you on your computer.** You choose how once, in Setup: Whisper on your own GPU (one
  command starts it) or Gemini Nano in Chrome. Captions follow you as you speak, and **Gemini Nano
  cleans each turn's text** with the problem's vocabulary and the names in your code ("the DPI"
  becomes "dp[i]");
- **is a language model, not a rule engine.** Each turn, Gemini reads what you said, your code, your
  test results and the conversation, and decides what a good interviewer does next: answer your
  question, push for a better approach, run the hidden tests when you say you are done, give the next
  hint when you ask for one, ask a follow-up, wrap up. The app carries out that decision and keeps the
  facts;
- **looks at your code.** Ask "is my code right?" and it judges what your lines actually do and names
  the line, even for a follow-up the hidden tests do not cover;
- **coaches your English quietly in a side panel** (Gemini Nano: "You said … → Try …"). It never
  interrupts and never comments on your accent;
- **helps when you switch to Chinese.** Hold a key and say it in Mandarin: the side panel shows how to
  say it in interview English, and a technical word heard as a sound-alike is restored from the
  context (枚举 → enumerate);
- **ends the interview like a person would**: it asks how you think it went and whether you have
  questions, then says goodbye;
- ends with a **scored report**: five dimensions, a checklist of what you did without being asked,
  how your solution changed, **coaching for every turn** (what you meant, and a more natural way to
  say it), and a model explanation of the solution.

## How I built it: the model decides, the app keeps the facts

![How Speakthrough runs a spoken coding interview](flow.png)

1. **Setup gets everything ready first.** Gemini Nano is downloaded with its audio capability, the
   microphone is allowed, Python is loaded, the connection to Gemini answers, and the speech engine
   you chose responds. Start opens only then. There is one path through the app and no fallback mode.
2. **Ears (on your computer).** One microphone track feeds a small voice detector. While you speak,
   the engine you chose re-hears the growing turn for live captions; when you pause, its last caption
   is the turn's text. Then **Gemini Nano, through Firebase AI Logic hybrid inference
   (`ONLY_ON_DEVICE`), cleans the text** with the problem's vocabulary and the identifiers in your
   code, in parallel with the interviewer's call, so it never adds to the wait.
3. **Brain (cloud, one call per turn).** One `interviewerAct` call through **Firebase AI Logic**
   (`ONLY_IN_CLOUD`, `gemini-3.8-flash`) gets the problem notes, the facts the app computed (time
   left, the last run, the hidden-test result, hints given, follow-ups asked), your numbered code, the
   recent conversation and your turn. It returns JSON: whether you spoke to it, whether you asked for
   help, its reply, and one action: run the hidden tests, give a hint, ask a follow-up, wrap up, or
   end. The app executes the action (Python runs in Pyodide in a web worker, so correctness comes from
   tests, not from a model) and, when the hidden tests finish, asks the model once more with the result.
4. **What the model is not given.** The notes hold the approaches by name and cost only, and only the
   next rung of the hint ladder. A model that does not hold the solution's steps cannot read them
   out. The app's checks on a reply are mechanical: no code, no markdown, no line of the reference
   solution, at most about 45 words. An unusable reply means the same call is made once more; if it
   still fails, the screen says so. The app never puts its own words in the interviewer's mouth.
5. **Voice.** Every interviewer line is spoken by the browser's own speech synthesis; a "Slower"
   button replays it at 0.8×.

### The hybrid split, concretely

**On your computer:** hearing each turn (Whisper on your GPU, or Gemini Nano through Chrome's Prompt
API with audio input), **cleaning that text** and the **live English tips** (Gemini Nano through
Firebase AI Logic, `ONLY_ON_DEVICE`), running your Python (Pyodide).

**In the cloud (Gemini through Firebase AI Logic, `ONLY_IN_CLOUD`):** the interviewer
(`gemini-3.8-flash`, thinking off), the Chinese help, one complexity review after every hidden test
passes, the final report with its per-turn coaching, problem generation.

**In the browser, not AI:** the interviewer's voice (`window.speechSynthesis`).

Every task runs in exactly one place with exactly one model. Each model reply shows an on-device
or a cloud badge from `response.inferenceSource`, and a live meter counts the real calls.

### Measured

**Hearing, on real accented speech.** 130 recorded utterances from the Edinburgh International
Accents of English Corpus (EdAcc, CC BY-SA 4.0), 70 of them from speakers whose first language is
Mandarin, plus US English, Vietnamese and Hindi speakers. Conversational recordings, harder than a
headset. Word error rate ignoring stutters and fillers:

| Engine | All 130 | Mandarin speakers (70) | Median time per utterance | Sentences invented or lost |
|---|---|---|---|---|
| Whisper large-v3-turbo on an RTX 3060 Ti | 14 % | 14 % | 0.25 s | 2 of 130 |
| Gemini Nano in Chrome (Prompt API, audio) | 19 % | 21 % | 0.74 s | 7 of 130 |

Whisper is the better ear when you have a GPU; Gemini Nano works in any Chrome that has it, with no
setup. Many of the remaining "errors" are the corpus writing every stutter and filler word, which an
interviewer does not need.

**The interviewer, on replays of my own spoken interviews** (paid Gemini tier, 2026-11-26):
- `gemini-3.5-flash-lite` answered in about 1.1 s a turn, but sometimes called wrong follow-up code
  correct and gave the solution away. `gemini-3.8-flash` with no thinking budget answered in about
  2.5 to 3 s and judged correctly: it found that a follow-up's code still counted pairs closer than
  k, and gave hints only when asked. I chose correctness.
- "I think I've finished, is it correct?" runs the hidden tests at once and moves to the follow-ups.
- Chinese help with sound-alike words: 10 of 10 eval cases, 0.97 s on average.

**Firebase products:** AI Logic (hybrid inference, Gemini Developer API), App Check (enforced;
reCAPTCHA Enterprise), Remote Config (model names and turn timing without a release),
Authentication (anonymous, optional Google), Firestore (scores and history), Hosting.

## Challenges

- **Rules or a model?** My first interviewer was a rule engine: a checklist, trigger rules and dozens
  of guards that read your words with patterns and could refuse the model's reply. Replaying my own
  spoken interviews showed the rules caused most failures, every silence among them: a paraphrase or
  a misheard word broke them, and fixing one rule broke another. I deleted it and replaced it with one
  model call per turn that decides, and an app that only executes and keeps facts. Withholding what
  the model must not say (the solution's steps, later hints) worked better than guarding its words.
- **Fallbacks hide problems.** The early app had a backup for everything: a second recogniser, a
  second voice when the first was late, a rule-written report offline, a cheaper model when
  the good one was slow. Each backup made the app behave differently in ways I could not test, and
  the backups were where the worst moments came from. The final build has one path: Setup gets
  everything ready, each task has one model in one place, and a failure is retried once and then
  shown.
- **A daily quota is a single point of failure.** The cloud voice model allowed 100 requests a day on
  my tier, about eight interviews for everyone using the app. During judging week that would be a
  silent interviewer by noon, so the final build reads lines with the browser's own speech synthesis.
- **Where does the small model belong?** I first planned Gemini Nano as the interviewer's brain. I
  measured it with the real prompt: about 110 characters a second, so a full reply took 3.1 s on
  average and up to 5.1 s, and it was right in about 10 of 14 moments. So Nano does what it measured
  well on: hearing, cleaning each turn's text, and short English tips.
- **Which ear?** On real accented speech Whisper on a GPU made fewer errors and was three times
  faster than Nano, and Nano occasionally wrote a sentence nobody said on very short clips. Chrome's
  built-in recogniser on my laptop was far worse than both. So the user picks Whisper or Nano once,
  and that one engine does all the hearing, captions included.
- **Prompt wording decides whether a model listens or invents.** A literal "transcribe word for word"
  prompt never invented in my clean clips. A prompt that said "expect an accent and restarts" made
  Nano invent a whole monologue. Any mention of Mandarin in the prompt made it write English speech
  as Chinese. Naming the problem in the hearing prompt made Nano answer a short clip by reciting the
  problem; without it, and with 0.6 s of silence added after each clip, invented captions went from
  8 in 39 short clips to 0. The text clean-up needed the opposite: with the problem's opening
  sentences it kept 20 of 20 correct sentences unchanged; without them it turned "two lines" into
  "two container".
- **Waiting for the end of a thought.** Replies to explanations wait for 3.5 to 6.5 s of quiet,
  depending on the pauses the speaker already took, and step back if the candidate goes on.
- **On-device traps.** Aborting a streamed answer leaves the model busy (one wait of 76 s), so the app
  never streams on the device and gives every call an abort deadline.
- **A local server from a hosted page.** Chrome now asks before a website may talk to a server on
  your own computer. The Whisper card's Connect button makes the first request, so Chrome's question
  appears exactly when you chose Whisper.
- **Running untrusted code safely and offline**, with time limits, without cross-origin isolation
  (which would break App Check).

## What I learned

Real interviewers do not follow a script. I transcribed 20 recorded interviews and found that no
interviewer ever asked a candidate to code the brute force, almost none asked again about something
already covered, and most of "interviewing" is silence.

The second lesson came from measuring instead of guessing. The cloud model was good at the open job
of replying; the on-device model was fast at hearing and cleaning text, and slow at writing long
replies. Hybrid did not mean "split the same job between two models". It meant giving each model
the job it measured best on.

The third lesson came from my own spoken tests: do not put rules or backups between the user and a
language model. Rules that read speech broke on every paraphrase and misheard word, and backups made
the app behave in ways nobody tested. The interviewer is now the model's decision, and the app keeps
only facts (tests, time, what was asked) and mechanical checks.

## What's next

Streaming hearing for faster captions, two-problem formats, system design and behavioural rounds,
more languages, and shadowing practice from the report.

## Built with

Firebase AI Logic, Gemini, Gemini Nano (Chrome Prompt API with audio input), Firebase App Check,
Remote Config, Authentication, Firestore, Hosting, Pyodide, React, TypeScript, Vite, CodeMirror,
Vitest, Playwright, and for the optional GPU ear, faster-whisper with Whisper large-v3-turbo.
