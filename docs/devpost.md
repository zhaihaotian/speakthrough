# Devpost submission text (draft)

> Draft updated 2026-11-25 for v0.3 after waves 10 and 11: the cloud model writes every reply to
> what the candidate said, and Private mode is removed. Numbers come from
> `docs/iter2/device-measurements.md`, `docs/ARCHITECTURE.md` section 10 (10.7 holds the numbers of
> 2026-11-25) and the test suite. Each **[measure]** that is left needs a value from the running app,
> with the note after it saying what to measure, before submitting. Nothing here may claim more than
> the submitted build does. No spoken session has been measured on the new build yet, and every
> sentence about hearing accuracy is measured on clean synthetic speech only, and says so.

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
  ends, Gemini Nano listens to the audio of that turn and writes what you said. The app never sends
  your audio anywhere;
- **looks at your code.** Ask "can you check line 11?" and it answers about line 11. When a hidden
  test crashes, it knows the exception and the exact line, and asks you about that line. It never
  says "wrong";
- **follows a checklist, not a script.** Go straight to the best solution and it lets you code.
  Start with brute force and it asks whether you can do better. It does not ask again about what you
  already covered;
- **coaches your English quietly in a side panel** ("You said … → Try …"). It never interrupts and
  never comments on your accent;
- **understands you when you switch to Chinese.** Say a sentence in Mandarin and the interviewer gets
  its English meaning, so the conversation goes on; the side panel shows how to say it in interview
  English. Or hold a key while you speak Chinese: that speech goes only to the side panel, never to
  the interviewer;
- ends with a **scored report**: five dimensions, a checklist of what you did without being asked,
  how your solution changed, and how a fluent speaker would have explained it.

There is one way to run an interview. Gemini Nano on your laptop hears each turn's audio. Cloud
Gemini writes each reply from the text of the conversation, your code and your test results. Never
from audio, and never with audio. Setup says this before Start. On a laptop without a usable
on-device model, the app runs in cloud mode only after you tick an agreement, and Start stays
disabled until then.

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
   rules decide whether a reply is owed, what its goal is, and whether a hint is allowed. They do
   not word a reaction to what you said.
2. **Ears (on the device).** The app opens the microphone once. One audio track feeds Chrome's
   on-device recogniser (draft captions), a ring buffer and a small voice detector. When a turn is
   about to close, its clip goes to **Gemini Nano through the Prompt API with audio input**. On
   clean synthetic test clips it transcribed a 20 to 30 s clip in 0.8 to 1.5 s with a word error rate
   of 0 to 4%. If the transcript has Chinese characters, a second call on the same clip gives the
   English meaning (0.4 to 0.8 s).
3. **Brain (cloud, one call per turn, asked again if it fails).** The rules write a brief: what is
   pending, what the checklist still misses, where the interview should go next, and the facts. One
   `interviewerTurn` call gets the problem notes, the brief, the numbered code, the test facts and
   the last 10 lines. This is cloud `gemini-3.5-flash-lite` through **Firebase AI Logic**. The model
   writes the words. The rules then **supervise** them: no code written for you, no fix, no
   technique you have not named, no "wrong", no repeat of a recent line, at most two sentences.

**Some lines are not a reaction, and the rules say them.** Their trigger is an event and their
content is a fact: the opening and the problem statement; the time left; a check-in, and then the
problem's next hint, after 90 s with no speech, edit or run; the line after a run that passes every
visible example; the judge's results after "I'm done" (a failing input, the complexity question,
the problem's own follow-up questions); a replay of a line already said; the self-assessment
question and the wrap-up.

**What happens when the cloud fails.** If the cloud reply has words that pass every guard, the
interviewer says them. Anything else (no answer within 2.8 s, a silent reply on a turn that is owed
one, words a guard refuses) means nothing is said, and the turn is not used up. The app asks again,
once, and tells the model what it said before and why that was not used. Each attempt is hedged:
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
- **Chinese help.** On a synthetic Mandarin clip, Nano gave the right English meaning, with no
  Translator download. The owner's own Mandarin is not measured yet.
- **English coaching, the hint step and the follow-up choice** (Gemini Nano through Firebase AI
  Logic hybrid inference, `PREFER_ON_DEVICE`). These read your words, so they stay on the device, except in cloud mode (below).
- **Running your code and the hidden tests** (Pyodide), the syntax check, and the rules.

**In the cloud, and why:**
- **Wording each reply.** The cloud model writes a natural reply from your code and the test
  results: it answers what you asked, about the line you named. Gemini Nano measured too slow and
  too often wrong for this job (below).
- **One complexity review** after every hidden test passes, the **final report** after you approve
  the payload, and the **natural voice** (Gemini TTS). The other choice is the instant browser
  voice.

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
  tips and the hint and follow-up choice fall back to cloud Gemini, "How do I say this?" stays on
  the device, and the captions come from Chrome's recogniser alone, without Nano hearing.
- **Nano without audio input:** the recogniser's draft is the text of the turn, and Chinese help uses
  Chrome's on-device Translator.

**Measured on my laptop, 2026-11-25 (paid Gemini tier):**
- A full typed interview: 12 replies of 12 written by the cloud (`gemini-3.5-flash-lite`), each in
  1.0 to 1.35 s, with no second attempt.
- The brain evals on the cloud: 21 to 22 of 23 labelled moments, 1.13 s on average.
- In a spoken session, **[measure]** on-device calls and **[measure]** cloud calls were made; the
  median time from the end of a spoken turn to the start of the interviewer's reply was **[measure]**
  s. (To measure: one spoken session on the current build; read the call counts from the Hybrid meter
  and the times from the dev trace, `window.__speakthroughTrace.entries()`.)

**Hybrid inference with Firebase AI Logic.** The on-device text tasks go through Firebase AI Logic's
`InferenceMode`. The audio call goes to Chrome's Prompt API directly: the SDK's hybrid adapter cannot
carry audio to the device, and under `PREFER_ON_DEVICE` it would send the audio to the cloud without an
error. Each model reply shows ⚡ or ☁ from `response.inferenceSource` (a line no model wrote shows a plain
"bank" badge), and a live Hybrid meter counts real calls.

**Firebase products:** AI Logic (hybrid inference, Gemini Developer API), App Check (enforced;
reCAPTCHA Enterprise for hosting), Remote Config (model chain, deadlines and turn timing without a
release), Authentication (anonymous, optional Google), Firestore (scores and metadata only), Hosting.

**Privacy by construction:** the app never sends your microphone audio, in any state. What you say
(as text), type and your code reach the cloud only through the interviewer's cloud brain (Setup
says so before Start), the complexity review after all tests pass, the final report after you
approve the exact payload, or cloud mode on a laptop without an on-device model, after you agree.
The interviewer's own lines may go to the cloud voice to be read aloud, and they can quote your
code. Where private data may go is hard-coded; Remote Config cannot change it.

## Challenges

- **Where does the small model belong?** I first planned Gemini Nano as the interviewer's brain, so
  that replies could stay on the laptop. I measured it with the real prompt: it writes about 110
  characters a second, so a full reply took 3.1 s on average and up to 5.1 s, and it was right in
  about 10 of 14 moments. As a rewording step it took 1.3 s and copied the prepared line word for
  word. So Nano does not word the interviewer's replies. Nano does what it measured well on: hearing
  (0 to 4% word errors on clean synthetic clips, about 1 s), Mandarin meaning, and English coaching.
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
on-device-only mode that depended on them: the rules now steer, and the model speaks.

## What's next

Measuring hearing on my own voice and accent (so far the numbers come only from clean synthetic
clips), echo and barge-in with real audio, two-problem formats, system design and behavioural
rounds, more languages, and shadowing practice from the report.

## Built with

Firebase AI Logic, Gemini, Gemini Nano (Chrome Prompt API with audio input), Firebase App Check,
Remote Config, Authentication, Firestore, Hosting, Chrome on-device Speech Recognition, Chrome
Translator API (only on machines without Nano audio input), Pyodide, React, TypeScript, Vite,
CodeMirror, Vitest, Playwright.
