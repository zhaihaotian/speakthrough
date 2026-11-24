# Devpost submission text (draft)

> Draft updated 2026-11-24 for v0.3 (iteration 2). Numbers come from `docs/iter2/device-measurements.md`
> and `docs/ARCHITECTURE.md` section 10. Every number marked **[measure]** must be replaced with a
> value read from the running app (Hybrid meter, report) before submitting. Nothing here may claim
> more than the submitted build does.

**Project name:** Speakthrough

**Tagline:** Practice coding interviews out loud, in English, with an AI interviewer. Your voice is heard on your own laptop.

**Track:** Web / Chrome

## Inspiration

I am an international student. I can solve the interview problem. What I am not sure about is
whether I can explain it, in English, with someone watching, while I am still thinking.

That gap is common and well documented. More than 300,000 international students study maths and
computer science in the US (IIE Open Doors 2025). When people are asked to think aloud while being
watched, their problem-solving performance drops by more than half (Behroozi et al., FSE 2020).
Interviewing.io's data from 100,000 interviews shows communication works like a pass mark: clear
it and it stops mattering, miss it and you fail. A human mock interview costs $179 to $339.

Interview tools do not teach English. English tools do not understand code. And the ones that
exist upload your voice to a server. I wanted the opposite: free, private, and built for people
who interview in their second language.

## What it does

You pick a classic problem, choose a mode, and start talking. The interviewer:

- **listens to whole turns, not fragments.** It waits until you have finished a thought, stays
  quiet while you think aloud, and always answers when you answer its own question;
- **hears you on your laptop.** Chrome's on-device recogniser shows live captions; when your turn
  ends, Gemini Nano listens to the audio of that turn and writes what you said. Your audio never
  leaves the device;
- **looks at your code.** Ask "can you check line 11?" and it answers about line 11. When a hidden
  test crashes, it knows the exception and the exact line, and asks you about that line. It never
  says "wrong";
- **follows a checklist, not a script.** Go straight to the optimal solution and it lets you code.
  Start with brute force and it asks "can you do better?". Whatever you already covered, it never
  asks again;
- **coaches your English quietly in a side panel** ("You said … → Try …"), never interrupting, never
  commenting on accent;
- **understands you when you switch to Chinese.** Say a sentence in Mandarin and the interviewer
  gets its English meaning, so the conversation goes on; the side panel shows how to say it in
  interview English. Or hold a key while you speak Chinese: the held speech goes only to the side
  panel, never to the interviewer;
- ends with a **scored report** on five dimensions, a checklist of what you did unprompted, how your
  solution evolved, and how a fluent speaker would have explained it.

On Setup you choose where the interviewer thinks:

- **Hybrid** (recommended): the interviewer's reply is written by cloud Gemini, from the text of the
  conversation, your code and the test facts. Never audio.
- **Private**: no cloud model writes the interviewer's replies; they come from its rules, at once,
  and the browser's own voice reads them. Your code goes to the cloud only for the complexity
  review after every hidden test passes, and for the final report after you approve it.

## How I built it: three layers, and each model where it measured best

The design rule: **every layer is the fallback of the one above it, so the interviewer always
answers.**

1. **Rules (deterministic code).** A turn assembler closes a whole spoken turn from silence (1.2 s
   when you asked something, 2.5 s after a complete sentence, 4.5 s after an unfinished one). A
   seven-item checklist and trigger rules, taken from 20 recorded interviews, decide what must
   happen next. The hidden tests give hard facts: the exception, the line number and the text of
   that line. A syntax check runs in the Python worker. Python runs in Pyodide in a web worker, so
   correctness is decided by tests, not by a model.
2. **Ears (on the device).** The app opens the microphone once. One audio track feeds Chrome's
   on-device recogniser (draft captions), a small ring buffer and a voice detector. When a turn is
   about to close, its clip goes to **Gemini Nano through the Prompt API with audio input**. On
   clean test clips it transcribed a 20–30 s clip in 0.8–1.5 s with a word error rate of 0–4%. If
   the transcript has Chinese characters, a second call on the same clip gives the English meaning
   (0.4–0.8 s). No Translator download is needed on machines with the audio model.
3. **Brain (one call per turn).** The rules write a brief: what is pending, what the checklist
   still misses, the next goal, the facts. Then one `interviewerTurn` call gets the problem notes,
   the brief, the numbered code, the test facts and the conversation. In Hybrid mode this is cloud
   `gemini-3.5-flash-lite` through **Firebase AI Logic**: 8 of 10 good replies in 0.8–2.0 s on
   moments rebuilt from a real session. The rules then **supervise** the reply: no code written
   for you, no fix, no technique you have not named, no "wrong", at most two sentences. If the
   cloud is later than 3.5 s, the rules answer that turn; after two misses in a row, a 429 or no
   network, the rules take over and the room shows it, and the cloud is tried again after 60 s.

**Hybrid inference with Firebase AI Logic.** The on-device text tasks (English coaching, hint and
follow-up choice, "how do I say this") go through Firebase AI Logic's `InferenceMode`; on a laptop
without an on-device model they fall back to cloud Gemini, after the user agrees. The audio call
goes to Chrome's Prompt API directly: the SDK's hybrid adapter cannot carry audio to the device,
and under `PREFER_ON_DEVICE` it would send the audio to the cloud without an error. Each reply
shows ⚡ or ☁ from `response.inferenceSource`, and a live Hybrid meter counts real calls. The cloud
also does one complexity review after every hidden test passes, the interviewer's voice (Gemini TTS,
in Hybrid and cloud mode), and the final report.

In a typical session **[measure]** on-device calls and **[measure]** cloud calls were made; the
median time from the end of a turn to the interviewer's answer was **[measure]** s.

**Firebase products:** AI Logic (hybrid inference, Gemini Developer API), App Check (enforced;
reCAPTCHA Enterprise for hosting), Remote Config (per-task routing, model chain, deadlines and turn
timing without a release), Authentication (anonymous, optional Google), Firestore (scores and
metadata only), Hosting.

**Privacy by construction:** the microphone audio never leaves the device, in any mode. What you
say (as text), type and your code reach the cloud only through the Hybrid interviewer you chose,
the complexity review after all tests pass, the final report after you approve the exact payload,
or cloud mode on a machine without an on-device model, after you agree. In Private mode the
interviewer speaks with the browser's own voice. Where private data may go is hard-coded; Remote
Config cannot change it.

## Challenges

- **Where does the small model belong?** I first planned Gemini Nano as the private brain. I
  measured it with the real prompt: it writes about 110 characters a second, so a full verdict took
  3.1 s on average and up to 5.1 s, and it was right in about 10 of 14 moments. As a rewording step
  it took 1.3 s and copied the prepared line word for word. So Nano does not word the interviewer's
  replies; in Private mode the rules' own line is said at once. Nano does what it measured well on:
  hearing (0–4% word errors on clean clips, about 1 s), Mandarin meaning, and English coaching.
- **Prompt wording decides whether a model listens or invents.** A literal "transcribe word for
  word" prompt never invented in 8 clips. A prompt that said "expect an accent and restarts" made
  Nano invent a whole monologue. Any mention of Mandarin in the prompt made it write English speech
  as Chinese. So Mandarin is detected in code, and only then a second call asks for the meaning.
  Giving it the weak recogniser's draft as a hint made it copy the draft's errors.
- **A safety net that becomes a script.** My first cloud prompt called the rules' line a "fallback"
  and told the model to use it when unsure; the model then copied it almost every time. The tuned
  prompt answers the question asked first, in its own words, and keeps the rules' question only as
  a safety net.
- **Knowing when a turn ends.** On this machine the on-device recogniser only has its lowest tier,
  and it does not finalise the last sentence until it is stopped, even after 6 s of silence. So the
  end of a turn comes from our own voice detector and timers, never from the recogniser.
- **On-device traps.** Aborting a streamed answer leaves the model busy (one wait of 76 s), so the
  app never streams on the device and gives every call an abort deadline. On a new site the speech
  pack reports "downloadable" although it is installed, until `install()` is called in a click.
- **Free-tier cloud.** Calls come in good minutes (0.9–1.6 s) and bad minutes (half over the 3.5 s
  deadline). With the deadline and the rules, the interview never waits more than 3.5 s for the cloud.
- **Running untrusted code safely and offline**, with wall-clock limits, without cross-origin
  isolation (which would break App Check).

## What I learned

Real interviewers do not follow a script. I transcribed 20 recorded interviews and found that no
interviewer ever asked a candidate to code the brute force, almost none re-asked something already
covered, and most "interviewing" is silence. That research changed the architecture from a phase
machine to a checklist.

The second lesson came from measuring instead of guessing. The same prompt and schema ran on two
engines. The cloud model was good at the open job of replying; the on-device model was fast and
accurate at hearing audio and slow at writing long replies. Hybrid did not mean "split the same
job between two models". It meant giving each model the job it measured best on, and keeping
deterministic rules underneath both.

## What's next

Two-problem formats, system design and behavioural rounds, more languages, measuring hearing on
real accents (so far only clean test clips were measured), and shadowing practice from the report.

## Built with

Firebase AI Logic, Gemini, Gemini Nano (Chrome Prompt API with audio input), Firebase App Check,
Remote Config, Authentication, Firestore, Hosting, Chrome on-device Speech Recognition, Chrome
Translator API (only on machines without Nano audio input), Pyodide, React, TypeScript, Vite,
CodeMirror, Vitest, Playwright.
