# Devpost submission text (draft)

> Draft written 2026-11-23, before the app was measured end to end. Every number marked **[measure]**
> must be replaced with a value read from the running app (Hybrid meter, report) before submitting.
> Nothing here may claim more than the deployed build does.

**Project name:** Speakthrough

**Tagline:** Practice coding interviews out loud, in English, with an AI interviewer that lives on your laptop.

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

You pick a classic problem and start talking. The interviewer:

- **listens the whole time and stays quiet while you think aloud.** It only speaks when you ask it
  something, when you are stuck, or when a real interviewer would;
- **answers clarifying questions in about a second**, from hidden notes it reveals only when asked;
- **follows a checklist, not a script.** Go straight to the optimal solution and it says "go ahead".
  Start with brute force and it asks "can you do better?". Whatever you already covered, it never
  asks again;
- **runs hidden tests in your browser when you say "I'm done"**, and if one fails it does not say
  "wrong". It asks: *What does your code return for "abba"?*
- **coaches your English quietly in a side panel** ("You said … → Try …"), never interrupting, never
  commenting on accent;
- **lets you say it in Chinese when you blank on a word.** Hold a key, say it in Chinese, and the
  side panel shows how to say it in interview English. The interviewer does not hear that part;
- **keeps working when you pull the network cable**;
- ends with a **scored report** on five dimensions, a checklist of what you did unprompted, how your
  solution evolved, and how a fluent speaker would have explained it.

## How I built it: hybrid inference with Firebase AI Logic

The design rule: **do the hard thinking once in the cloud, ahead of time; do the frequent, private,
latency-sensitive work on the device.**

- Each problem carries hidden notes written in advance: constraints, known approaches with their
  complexity, a hint ladder, follow-ups, a reference solution and hidden tests. During the
  interview, **Gemini Nano only classifies, picks and rewords**: is this utterance a question for
  me, which known approach did they describe, which fact answers this question. Small, constrained,
  JSON-schema outputs with few-shot prompts: exactly what a small model is good at.
- **What the interviewer does next is not AI at all.** It is a deterministic policy: a seven-item
  checklist plus trigger rules distilled from 20 recorded interviews, covered by scripted-scenario
  and invariant tests.
- **Correctness is decided by tests, not by a model.** Python runs in Pyodide in a web worker;
  a hidden large input timed against a reference solution tells optimal from brute force.
- **The cloud is used for what needs it**: one complexity review after every hidden test passes,
  the interviewer's voice (Gemini TTS), and the final report on a strong model.
- Every task goes through one router built on Firebase AI Logic's `InferenceMode`. On a laptop
  without an on-device model, `PREFER_ON_DEVICE` falls back to cloud Gemini and the whole product
  still works. Each reply shows ⚡ or ☁ from `response.inferenceSource`, and a live Hybrid meter
  counts real calls.

In a typical session **[measure]** on-device calls and **[measure]** cloud calls were made; the
median time from the end of a question to the interviewer's answer was **[measure]** s.

**Firebase products:** AI Logic (hybrid inference, Gemini Developer API), App Check (enforced;
reCAPTCHA Enterprise in production), Remote Config (per-task routing, model chain and thresholds
without a release), Authentication (anonymous, optional Google), Firestore (scores and metadata
only), Hosting.

**Privacy by construction:** speech is transcribed on-device, what you say and your code go only to
the on-device model, and the two moments that touch the cloud are shown to you first. Where private
data may go is hard-coded; Remote Config cannot change it.

## Challenges

- **Small-model reliability.** Zero-shot, Gemini Nano classified "I think I'm done" as a question.
  Few-shot examples, strict JSON schemas with `additionalProperties: false` (without it latency
  doubled), a deterministic prefilter for the unambiguous cases and an "unsure" class that only
  shows a button made it dependable.
- **Knowing when not to talk.** An interviewer that answers every sentence is unusable. Most
  utterances are thinking aloud; the product's quality is mostly the decision to stay silent.
- **A model that cannot read Chinese.** The on-device model reports Chinese input as unavailable,
  so Chinese help goes Chrome speech recognition → Chrome Translator → Nano for the final wording.
- **Hybrid edge cases.** A cold on-device session can fail and the SDK does not fall back by
  itself; cloud models answer 500 under load. Every call has a timeout, a model chain and a
  deterministic last resort.
- **Running untrusted code safely and offline**, with wall-clock limits, without cross-origin
  isolation (which would break App Check).

## What I learned

Real interviewers do not follow a script. I transcribed 20 recorded interviews and found that no
interviewer ever asked a candidate to code the brute force, almost none re-asked something already
covered, and most "interviewing" is silence. That research changed the architecture from a phase
machine to a checklist.

## What's next

Two-problem formats, system design and behavioural rounds, more languages, automatic detection of
"I switched to Chinese", and shadowing practice from the report.

## Built with

Firebase AI Logic, Gemini Nano (Chrome Prompt API), Gemini, Firebase App Check, Remote Config,
Authentication, Firestore, Hosting, Chrome on-device Speech Recognition, Chrome Translator API,
Pyodide, React, TypeScript, Vite, CodeMirror, Vitest, Playwright.
