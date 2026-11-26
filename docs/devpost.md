# Devpost submission text (draft)

> Draft updated 2026-11-26 for v0.3 after waves 12 and 12b: the model's reply is spoken unless a
> hard rule refuses it, the interviewer ends the interview, the report coaches each turn, and the
> Chinese help's text goes to the cloud first (waves 10 and 11 before them: the cloud model writes
> every reply, and Private mode is removed). Numbers come from `docs/iter2/device-measurements.md`,
> `docs/ARCHITECTURE.md` section 10 (10.7 holds the numbers of 2026-11-25, 10.8 those of
> 2026-11-26) and the test suite. Each **[measure]** that is left needs a value from the running app,
> with the note after it saying what to measure, before submitting. Nothing here may claim more than
> the submitted build does. No spoken session has been measured on the wave-12 build yet, and every
> sentence about hearing accuracy is measured on synthetic speech only (clean, or with a synthetic
> accent), and says so. The local speech server (wave 12b) is an optional engine for the author's
> own practice: the app uses it only on a page served from the author's own computer, so judges and
> the hosted page never use it, and nothing here may present it as part of the hosted app.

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

- **waits for whole turns, not fragments.** It waits until you have finished a thought. It stays
  quiet while you think aloud. It waits longer after a long explanation, and if you go on talking
  before it starts, it does not talk over you. When you answer its own question, a reply is owed:
  if none comes in time, a note on the screen says so;
- **hears you on your laptop.** Chrome's on-device recogniser shows live captions. When your turn
  ends, Gemini Nano listens to the audio of that turn and writes what you said. The cloud model then
  reads both texts against your code and the conversation, and its reading, when it is plausible,
  becomes the line in the transcript. The app never sends your audio anywhere;
- **looks at your code.** Ask "can you check line 11?" and it answers about line 11. When a hidden
  test crashes, it knows the exception and the exact line, and asks you about that line;
- **follows a checklist, not a script.** Go straight to the best solution and it lets you code.
  Start with brute force and it asks whether you can do better. It knows what you already covered.
  When you ask for help, it gives the next step of the problem's hint ladder, one step at a time;
- **coaches your English quietly in a side panel** ("You said … → Try …"). It never interrupts and
  never comments on your accent;
- **understands you when you switch to Chinese.** Say a sentence in Mandarin and the interviewer gets
  its English meaning, so the conversation goes on; the side panel shows how to say it in interview
  English. Or hold a key while you speak Chinese: that speech goes only to the side panel, never to
  the interviewer. The text of that Chinese goes to cloud Gemini with the problem's vocabulary, so a
  technical word the recogniser heard as a sound-alike can be restored (Gemini Nano answers when the
  cloud does not);
- **ends the interview like a person would.** In the wrap-up it asks how you think it went and
  whether you have questions for it, then says goodbye and ends the interview;
- ends with a **scored report**: five dimensions, a checklist of what you did without being asked
  (each item with one plain sentence that explains it), how your solution changed, **English
  coaching for the things you said** (what you meant, and a more natural way to say it, with the
  time to jump to in the transcript), and a model explanation of the solution.

There is one way to run an interview. Gemini Nano on your laptop hears each turn's audio. Cloud
Gemini writes each reply from the text of the conversation, your code and your test results. Never
from audio, and never with audio. The text of a Chinese help request goes to cloud Gemini too.
Setup says this before Start. On a laptop without a usable on-device model, the app runs in cloud
mode only after you tick an agreement, and Start stays disabled until then. The report's English
coaching goes to the cloud only together with the report, after you approve its payload; otherwise
Gemini Nano writes it on your laptop.

## How I built it: three layers, and each model where it measured best

The design rule: **each layer has one job. The rules decide where the interview goes, Gemini Nano
hears, and cloud Gemini words the reply.**

1. **Rules (plain code).** A turn assembler closes a whole spoken turn after silence (1.2 s when you
   asked something or answered a question, 2.5 s after a complete sentence, 4.5 s after an
   unfinished one). One function decides whether a sentence was cut off. The turn timer, the reply
   timing and the rules all use it. A seven-item checklist and trigger rules, taken from 20 recorded
   interviews, decide what must happen next. The hidden tests give hard facts: the exception, the
   line number and the text of that line. A syntax check runs in the Python worker. Python runs in
   Pyodide in a web worker, so correctness is decided by tests, not by a model. On every turn the
   rules write notes for the model: whether a reply looks owed, where the interview could go next,
   which hint is allowed, and the facts. They keep the clock, the hidden tests, the hint ladder and
   the hard limits. They do not word a reaction to what you said.
2. **Ears (on the device).** The app opens the microphone once. One audio track feeds Chrome's
   on-device recogniser (draft captions), a ring buffer and a small voice detector. When a turn is
   about to close, its clip goes to **Gemini Nano through the Prompt API with audio input**. On
   clean synthetic test clips it transcribed a 20 to 30 s clip in 0.8 to 1.5 s with a word error rate
   of 0 to 4%. If the transcript has Chinese characters, a second call on the same clip gives the
   English meaning (0.4 to 0.8 s).
3. **Brain (cloud, one call per turn, asked again if it fails).** One `interviewerTurn` call gets
   the problem notes, the rules' notes, the numbered code, the test facts, the last 10 lines and
   the turn as both recognisers wrote it. This is cloud `gemini-3.5-flash-lite` through **Firebase
   AI Logic**. The model decides whether you spoke to it, labels the turn, and writes the words.
   **Its words are spoken unless a hard rule refuses them**: no code written for you, no fix, no
   hidden notes read out, no technique you have not named, never speaking as you, never agreeing
   with a value the tests contradict. Softer rules (at most two sentences, no repeat of a recent
   line, no "wrong", no question about something you already covered) refuse the words once and
   tell the model why; on the last attempt its words are used (unless they are the very line said
   just before). **Its reading of the turn moves the
   interview**: when it reads that you are done, the hidden tests run; when it wants to give a hint
   the rules had not allowed yet, the rules allow the next step of the hint ladder; in the wrap-up
   its goodbye ends the interview.

**For my own practice, an optional local speech engine.** On my own computer I also run a small
speech server from the repository (`tools/speech-server/`: faster-whisper with Whisper
large-v3-turbo on my GPU, listening on 127.0.0.1 only). The app contacts it only from a page served
from that same computer: then each finished turn's audio goes to it first over the loopback
interface, and Gemini Nano is the fallback. On accented synthetic test clips it wrote 20 s of speech
in about 0.3 s with every word right, where Gemini Nano got 0 to 4% of the words wrong in about 1 s.
A model inside the page would not do this here: Chrome on my Linux machine gives web pages no
WebGPU adapter, so models in the page run on the CPU (Whisper base took 3 s for a 9 s clip). The
hosted app, and so every judge, never uses the server: there Gemini Nano hears each turn.

**Some lines are not a reaction, and the rules say them.** Their trigger is an event and their
content is a fact: the opening and the problem statement; the time left; a check-in, and then the
problem's next hint, after 90 s with no speech, edit or run; the line after a run that passes every
visible example; the judge's results after "I'm done" (a failing input, the complexity question,
the problem's own follow-up questions); a replay of a line already said; the self-assessment
question and the wrap-up.

**What happens when the cloud fails.** If the cloud reply has words that no rule refuses, the
interviewer says them. Anything else (no answer within 2.8 s, a silent reply on a turn that is owed
one, words a rule refuses) means nothing is said, and the turn is not used up. The app asks again,
once, and tells the model what it said before and why that was not used. That second attempt is the
last one, so the softer rules no longer refuse its words. Each attempt is hedged:
after 1.5 s without an answer, the same request goes out a second time, and the first usable answer
wins. If the second attempt fails too, one line appears in the transcript ("The interviewer could
not answer in time. Carry on, or say it again."). Nothing is spoken, and the turn is read again
together with your next one. A replay test runs a real spoken session with a silent or refused cloud
reply on every turn, and checks that no rule reaction is ever said in its place.

### The hybrid split, concretely

**On the device, and why:**
- **Hearing each turn's audio** (Gemini Nano, Prompt API audio input). Audio is the most private
  thing the candidate gives. The app never sends it anywhere, in any state. The one exception is
  Chrome's own recogniser: without its on-device English speech pack, it uses Chrome's online
  service, and Setup says so. Hearing starts after 600 ms of silence. On clean synthetic 4 to 8 s
  clips it took 0.35 to 0.66 s, so the text can be ready by the time the turn closes.
- **Chinese help, the listening part.** The held audio is heard on the laptop. On a synthetic
  Mandarin clip, Nano gave the right English meaning, with no Translator download. The owner's own
  Mandarin is not measured yet.
- **Live English tips, the hint step and the follow-up choice** (Gemini Nano through Firebase AI
  Logic hybrid inference, `PREFER_ON_DEVICE`). These read your words, so they stay on the device,
  except in cloud mode (below).
- **The report's English coaching when you keep the report on your laptop** (Gemini Nano, a few
  turns per call).
- **Running your code and the hidden tests** (Pyodide), the syntax check, and the rules.

**In the cloud, and why:**
- **Wording each reply.** The cloud model writes a natural reply from your code and the test
  results: it answers what you asked, about the line you named. Gemini Nano measured too slow and
  too often wrong for this job (below).
- **Chinese help, the words part** (`howToSay`, Firebase AI Logic `PREFER_IN_CLOUD`). The
  recogniser's Chinese can hold sound-alike errors for technical words. The cloud model gets it with
  the problem's title and vocabulary and guesses the word you meant; Gemini Nano answers when the
  cloud does not. Only the text goes, never audio, and Setup says so.
- **One complexity review** after every hidden test passes, the **final report** after you approve
  the payload, the **report's English coaching** with that same approval (`coachTurns`, one call for
  the whole interview), and the **natural voice** (Gemini TTS). The other choice is the instant
  browser voice.

**When one side is missing:**
- **The cloud is slow or out of quota** (two misses in a row, or a 429): the room shows a banner.
  The cloud is still the only model that words replies, so a turn that is owed a reply still asks
  it. If no answer comes, the interviewer says nothing and a note on the screen says so. Each
  attempt gets at most 2.8 s.
- **Offline:** each turn gets one attempt, and the transcript says "You are offline, so the
  interviewer cannot answer. It will answer again when the connection is back." Run, the hidden
  tests and the rules still work on the laptop.
- **Gemini Nano not ready on the laptop** (missing, not downloaded yet, or not answering): the app
  runs in "cloud mode", after you agree on Setup. The brain runs in the cloud as usual, the English
  tips and the hint and follow-up choice fall back to cloud Gemini, the Chinese help has no
  on-device fallback, the report's coaching is written only if you approve the report upload, and
  the captions come from Chrome's recogniser alone, without Nano hearing.
- **Nano without audio input:** the recogniser's draft is the text of the turn, and Chinese help uses
  Chrome's on-device Translator.

**Measured on my laptop, 2026-11-25 (paid Gemini tier):**
- A full typed interview: 12 replies of 12 written by the cloud (`gemini-3.5-flash-lite`), each in
  1.0 to 1.35 s, with no second attempt.
- The brain evals on the cloud: 21 to 22 of 23 labelled moments, 1.13 s on average.

**Measured on my computer, 2026-11-26 (paid Gemini tier), after the changes of my second spoken
test:**
- The brain evals on the cloud with the new prompt: 13 of 15 tuning moments and 15 of 15 held-out
  moments, 1.06 to 1.07 s on average, at most 1.36 s.
- Chinese help with sound-alike words: 10 of 10 eval cases, 0.97 s on average. On three sound-alike
  renderings of the Chinese word for "enumerate", it restored the word in 2 of 3.
- The report's English coaching: 3 of 3 eval cases in about 1.06 s each. On the text of my real
  23-minute session it coached 24 of 37 turns in 3.6 s, all 7 long explanations among them.
- In a spoken session, **[measure]** on-device calls and **[measure]** cloud calls were made; the
  median time from the end of a spoken turn to the start of the interviewer's reply was **[measure]**
  s. (To measure: one spoken session on the current build; read the call counts from the Hybrid meter
  and the times from the dev trace, `window.__speakthroughTrace.entries()`.)

**Hybrid inference with Firebase AI Logic.** The on-device text tasks go through Firebase AI Logic's
`InferenceMode`: `PREFER_ON_DEVICE` for the live English tips and the hint and follow-up choice,
`PREFER_IN_CLOUD` for the Chinese help, whose fallback is Gemini Nano. The audio call goes to
Chrome's Prompt API directly: the SDK's hybrid adapter cannot carry audio to the device, and under
`PREFER_ON_DEVICE` it would send the audio to the cloud without an error. Each model reply shows ⚡
or ☁ from `response.inferenceSource` (a line no model wrote shows a plain "bank" badge), and a live
Hybrid meter counts real calls.

**Firebase products:** AI Logic (hybrid inference, Gemini Developer API), App Check (enforced;
reCAPTCHA Enterprise for hosting), Remote Config (model chain, deadlines and turn timing without a
release), Authentication (anonymous, optional Google), Firestore (scores and metadata only), Hosting.

**Privacy by construction:** the app never sends your microphone audio, in any state. What you say
(as text), type and your code reach the cloud only through the interviewer's cloud brain (Setup
says so before Start), the text of a Chinese help request (Setup says so too) or of a "how do I
say …" request,
the complexity review after all tests pass, the final report and its English coaching after you
approve the exact payload, or cloud mode on a laptop without an on-device model, after you agree.
The interviewer's own lines may go to the cloud voice to be read aloud, and they can quote your
code. Where private data may go is hard-coded; Remote Config cannot change it.

## Challenges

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
accurate at hearing audio and slow at writing long replies. Hybrid did not mean "split the same job
between two models". It meant giving each model the job it measured best on, and keeping plain rules
in charge of where the interview goes.

The third lesson came from my own spoken test. A rule can decide what a reply must do, but it cannot
word a good reaction to what someone just said. So I removed the built-in rule replies and the
on-device-only mode that depended on them: the rules now steer, and the model speaks. My second
spoken test went one step further: rules that judge style and order refused good replies, so the
rules now keep the facts and the hard limits, and the model's reading of the turn moves the
interview.

## What's next

Measuring hearing on my own voice and accent (so far the numbers come only from synthetic clips),
live captions from the local speech engine, echo and barge-in with real audio, two-problem formats,
system design and behavioural rounds, more languages, and shadowing practice from the report.

## Built with

Firebase AI Logic, Gemini, Gemini Nano (Chrome Prompt API with audio input), Firebase App Check,
Remote Config, Authentication, Firestore, Hosting, Chrome on-device Speech Recognition, Chrome
Translator API (only on machines without Nano audio input), Pyodide, React, TypeScript, Vite,
CodeMirror, Vitest, Playwright; for the optional local speech engine on my own computer,
faster-whisper with Whisper large-v3-turbo.
