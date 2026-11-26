# Devpost submission text (draft)

> Draft updated 2026-11-26 for the model-led interviewer (commit 6727c68 and later): one cloud call
> per turn decides the reply and the next action, the app executes it and keeps the facts, and Gemini
> Nano cleans each spoken turn's text on the laptop. Numbers come from replays of the author's own
> spoken interviews (typed back into the app with the real cloud), `docs/ARCHITECTURE.md` and the
> test suite. Nothing here may claim more than the submitted build does. Hearing accuracy is measured
> on synthetic speech only and says so. The local speech server is an optional engine for the
> author's own practice; the hosted page never uses it.

**Project name:** Speakthrough

**Tagline:** Practice coding interviews out loud, in English, with an AI interviewer. The app never sends your microphone audio anywhere.

**Track:** Web / Chrome

## Inspiration

I am an international student. I can solve the interview problem. What I am not sure about is
whether I can explain it, in English, with someone watching, while I am still thinking.

That gap is common and well documented. More than 300,000 international students study maths and
computer science in the US (IIE Open Doors 2025). When people are asked to think aloud while being
watched, their problem-solving performance drops by more than half (Behroozi et al., FSE 2020).
Interviewing.io's data from 100,000 interviews shows communication works like a pass mark: clear
it and it stops mattering, miss it and you fail. A human mock interview costs $179 to $339.

Interview tools do not teach English. English tools do not understand code. Many voice tools send
your voice to a server. I wanted the opposite: free, private, and built for people
who interview in their second language.

## What it does

You pick a classic problem and start talking (or typing). The interviewer:

- **waits for whole turns, not fragments.** It waits until you have finished a thought, stays quiet
  while you think aloud, and does not talk over you;
- **hears you on your laptop.** Chrome's recogniser shows live captions; when your turn ends, the
  speech is written down on your laptop, and **Gemini Nano cleans that text** with the problem's
  vocabulary and the names in your code ("the DPI" becomes "dp[i]"). The app never sends your audio
  anywhere;
- **is a language model, not a rule engine.** Each turn, cloud Gemini reads what you said, your
  code, your test results and the conversation, and decides what a good interviewer does next: answer
  your question, push for a better approach, run the hidden tests when you say you are done, give
  the next hint when you ask for one, ask a follow-up, wrap up. The app carries out that decision and
  keeps the facts;
- **looks at your code.** Ask "is my code right?" and it judges what your lines actually do and names
  the line, even for a follow-up the hidden tests do not cover;
- **coaches your English quietly in a side panel** ("You said … → Try …"). It never interrupts and
  never comments on your accent;
- **helps when you switch to Chinese.** Hold a key and say it in Mandarin: the side panel shows how to
  say it in interview English, and a technical word the recogniser heard as a sound-alike is restored
  ("梅居" → 枚举, enumerate);
- **ends the interview like a person would**: it asks how you think it went and whether you have
  questions, then says goodbye;
- ends with a **scored report**: five dimensions, a checklist of what you did without being asked,
  how your solution changed, **English coaching for the things you said** (what you meant, and a
  more natural way to say it), and a model explanation of the solution.

## How I built it: the model decides, the app keeps the facts

1. **Ears (on the laptop).** One microphone track feeds Chrome's recogniser (live captions) and a
   small voice detector that closes a turn after silence. The finished turn's audio is written down
   on the laptop (Gemini Nano through the Prompt API with audio input; on my own computer an optional
   local Whisper server is faster). Then **Gemini Nano, through Firebase AI Logic hybrid inference
   (`ONLY_ON_DEVICE`), cleans the text** with the problem's vocabulary and the identifiers in your
   code. It runs in parallel with the interviewer's call, so it never adds to the wait.
2. **Brain (cloud, one call per turn).** One `interviewerAct` call through **Firebase AI Logic**
   gets the problem notes, the facts the app computed (time left, the last run, the hidden-test
   result, hints given, follow-ups asked), your numbered code, the recent conversation and your turn.
   It returns JSON: whether you spoke to it, whether you asked for help, its reply, and one action:
   run the hidden tests, give a hint, ask a follow-up, wrap up, or end. The app executes the action
   (Python runs in Pyodide in a web worker, so correctness comes from tests, not from a model) and,
   when the hidden tests finish, asks the model once more with the result.
3. **What the model is not given.** The notes hold the approaches by name and cost only, and only the
   next rung of the hint ladder. A model that does not hold the solution's steps cannot read them
   out. The app's checks on a reply are mechanical: no code, no markdown, no line of the reference
   solution, at most about 45 words. If a reply is unusable, the model is asked once more; the
   interviewer is never silent when you speak to it.

### The hybrid split, concretely

**On the laptop (Gemini Nano):** writing down each turn's speech, **cleaning that text** before it
goes into the transcript, the report and the coaching (Firebase AI Logic, `ONLY_ON_DEVICE`), the live
English tips and the report's English coaching when you keep the report on your laptop
(`PREFER_ON_DEVICE`). Your audio never leaves the laptop.

**In the cloud (Gemini):** the interviewer (`gemini-3.8-flash`, thinking off), the Chinese help's
sound-alike repair, one complexity review after every hidden test passes, the final report after you
approve its payload, and the natural voice (Gemini TTS).

**Measured on my computer, 2026-11-26 (paid Gemini tier),** replaying the turns of my own spoken
interviews into the app with the real cloud:
- `gemini-3.5-flash-lite` answered in about 1.1 s a turn, but sometimes called wrong follow-up code
  correct and gave the solution away. `gemini-3.8-flash` with no thinking budget answered in about
  2.5 to 3 s and judged correctly: it found that a follow-up's code still counted pairs closer than
  k ("line 5 still computes the area"), and gave hints only when asked. I chose correctness.
- "I think I've finished, is it correct?" runs the hidden tests at once and moves to the follow-ups.
- Chinese help with sound-alike words: 10 of 10 eval cases, 0.97 s on average.
- The report's English coaching on the text of my real 23-minute session: 24 of 37 turns coached in
  3.6 s, all 7 long explanations among them.

**Hybrid inference with Firebase AI Logic.** The on-device text tasks go through Firebase AI Logic's
`InferenceMode` (`ONLY_ON_DEVICE` for cleaning a turn's text, `PREFER_ON_DEVICE` for the English
tips and coaching), the interviewer and the reports through its cloud models. The audio call goes to
Chrome's Prompt API directly: the SDK's hybrid adapter cannot carry audio to the device. Each model
reply shows ⚡ or ☁ from `response.inferenceSource`, and a live Hybrid meter counts real calls.

**Firebase products:** AI Logic (hybrid inference, Gemini Developer API), App Check (enforced;
reCAPTCHA Enterprise for hosting), Remote Config (model chain, deadlines and turn timing without a
release), Authentication (anonymous, optional Google), Firestore (scores and metadata only), Hosting.

**Privacy by construction:** the app never sends your microphone audio, in any state. What you say
(as text), type and your code reach the cloud only through the interviewer's cloud brain (Setup
says so before Start), the text of a Chinese help request (Setup says so too) or of a "how do I
say …" request,
the complexity review after all tests pass, the final report and its English coaching after you
approve the exact payload.
The interviewer's own lines may go to the cloud voice to be read aloud, and they can quote your
code. Where private data may go is hard-coded; Remote Config cannot change it.

## Challenges

- **Rules or a model?** My first interviewer was a rule engine: a checklist, trigger rules and dozens
  of guards that read your words with patterns and could refuse the model's reply. Replaying my own
  spoken interviews showed the rules caused most failures, every silence among them: a paraphrase or
  a misheard word broke them, and fixing one rule broke another. I replaced it with one model call
  per turn that decides, and an app that only executes and keeps facts. Withholding what the model
  must not say (the solution's steps, later hints) worked better than guarding its words.
- **Where does the small model belong?** I first planned Gemini Nano as the interviewer's brain, so
  that replies could stay on the laptop. I measured it with the real prompt: it writes about 110
  characters a second, so a full reply took 3.1 s on average and up to 5.1 s, and it was right in
  about 10 of 14 moments. As a rewording step it took 1.3 s and copied the prepared line word for
  word. So Nano does not word the interviewer's replies. Nano does what it measured well on: hearing
  (0 to 4% word errors on synthetic clips, about 1 s), Mandarin meaning, and English coaching.
- **Rules that refused good replies.** My second spoken test (23 minutes) showed turns that ended in
  silence although the cloud model had written a fitting reply. The rules had refused it for style
  or order, or had read the turn differently: a reading that I was done, a go-ahead without a stated
  complexity, a hint the rules had not allowed yet, a demand for an answer read as thinking aloud.
  The interview also did not end by itself. So the rule changed again: the model's reply is spoken
  unless a hard rule refuses it, softer rules refuse it only once, and the model's reading of the
  turn moves the interview. Each of those silent turns is now a test, in generic words.
- **Closing a class of bugs, not one case at a time.** A real 9-minute spoken session showed the
  interviewer going silent after an answer. Four rounds of fixes each closed one way a cloud reply
  could leave the candidate without an answer (silent, mislabelled, refused…), and each check found
  the next way. The fix that held was one rule: a cloud reply without usable words counts as no
  reply. At first the rules then answered that turn. Now the app asks the cloud again, and says on
  screen when it still has no answer. A replay test checks every turn of that session against it.
- **Waiting for the end of a thought.** The same session showed the interviewer talking into a long
  explanation during a breath. Replies to explanations now wait for 3.5 to 6.5 s of quiet, depending
  on the pauses the speaker already took, and step back if the candidate goes on. With headphones, a
  line stopped by a cough is said again when no words follow.
- **Prompt wording decides whether a model listens or invents.** A literal "transcribe word for word"
  prompt never invented in 8 clips. A prompt that said "expect an accent and restarts" made Nano invent
  a whole monologue. Any mention of Mandarin in the prompt made it write English speech as Chinese. So
  Mandarin is detected in code, and only then a second call asks for the meaning.
- **A safety net that becomes a script.** My first cloud prompt showed the model the rules' own line
  as a "fallback", and the model copied it almost every time. A later prompt kept that line only as
  a safety net, and in my spoken test the cloud replies that had one still copied it. Now the prompt
  never shows the rules' line. It says where the interview should go next, and the model writes the
  words. Only facts from the judge are passed on word for word, as "Facts you must include".
- **Knowing when a turn ends.** On my laptop the on-device recogniser only has its lowest tier, and it
  does not finalise the last sentence until it is stopped, even after 6 s of silence. So the end of a
  turn comes from our own voice detector and timers, never from the recogniser.
- **On-device traps.** Aborting a streamed answer leaves the model busy (one wait of 76 s), so the app
  never streams on the device and gives every call an abort deadline. On a new site the speech pack
  reports "downloadable" although it is installed, until `install()` is called in a click.
- **Free-tier cloud.** Calls came in good minutes (0.9 to 1.6 s) and bad minutes (about half took
  more than 3.5 s). So each attempt gets at most 2.8 s, and a second copy of the request goes out
  after 1.5 s. The project now runs on the paid tier, where 12 of 12 replies came in 1.0 to 1.35 s.
- **Running untrusted code safely and offline**, with time limits, without cross-origin isolation
  (which would break App Check).

## What I learned

Real interviewers do not follow a script. I transcribed 20 recorded interviews and found that no
interviewer ever asked a candidate to code the brute force, almost none asked again about something
already covered, and most of "interviewing" is silence. That research changed the architecture from
a phase machine to a checklist.

The second lesson came from measuring instead of guessing. The same prompt and schema ran on two
engines. The cloud model was good at the open job of replying; the on-device model was fast and
accurate at hearing audio and cleaning text, and slow at writing long replies. Hybrid did not mean
"split the same job between two models". It meant giving each model the job it measured best on.

The third lesson came from my own spoken tests: do not put rules between the user and a language
model. Rules that read speech broke on every paraphrase and misheard word, and their interactions
left the candidate in silence. The interviewer is now the model's decision, and the app keeps only
facts (tests, time, what was asked) and mechanical checks.

## What's next

Measuring hearing on my own voice and accent (so far the numbers come only from synthetic clips),
live captions from the local speech engine, echo and barge-in with real audio, two-problem formats,
system design and behavioural rounds, more languages, and shadowing practice from the report.

## Built with

Firebase AI Logic, Gemini, Gemini Nano (Chrome Prompt API with audio input), Firebase App Check,
Remote Config, Authentication, Firestore, Hosting, Chrome on-device Speech Recognition, Pyodide, React, TypeScript, Vite,
CodeMirror, Vitest, Playwright; for the optional local speech engine on my own computer,
faster-whisper with Whisper large-v3-turbo.
