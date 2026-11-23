# Speakthrough

**Practice coding interviews out loud, in English, with an AI interviewer that lives on your laptop.**

You solve a Python problem while thinking aloud. The interviewer listens, answers your clarifying
questions, stays quiet while you think, nudges you when you are stuck, asks follow-ups, and quietly
coaches your English phrasing. Afterwards you get a scored report.

Built for the Google Firebase **#BuildHybridAI 2026** hackathon (Web / Chrome track).

## Why

Most people who fail coding interviews can solve the problem. They fail to explain it under
pressure, and doing that in a second language is harder still. Human mock interviews cost
$179–$339 each. Interview tools do not teach English, and English tools do not understand code.

Speakthrough is free, open source, and private by design: during the interview your voice and your
code stay on your computer.

## Hybrid inference: who does what

The hard thinking happens once, in the cloud, ahead of time (the problem's hidden notes, hint
ladder and tests). The frequent, latency-sensitive, private work happens on the device.

| Task | Per session | Runs on | Why |
|---|---|---|---|
| Speech to text | continuous | ⚡ device (Chrome on-device speech) | Audio never leaves the laptop; technical-phrase biasing |
| Is this a question for me? (utterance classifier) | 50–150 | ⚡ Gemini Nano | High frequency; decides whether the interviewer speaks at all |
| Which approach is this? | a few | ⚡ Gemini Nano | Matches what you said against the problem's known approaches |
| Answer a clarifying question | 5–15 | ⚡ Gemini Nano | Must be instant; the answer is in the hidden notes |
| Reword the interviewer's line, fit a hint | 20–40 | ⚡ Gemini Nano | Short rewrites of prewritten lines |
| English phrasing tips | 50–150 | ⚡ Gemini Nano | Your words are never uploaded |
| "How do I say this?" (Chinese → interview English) | a few | ⚡ Chrome Translator + Gemini Nano | Private, works offline |
| What the interviewer does next | every event | fixed rules, no AI | A checklist and trigger rules: stable and testable |
| Running your code and the hidden tests | every Run / "I'm done" | ⚡ Pyodide in a worker | Tests decide correctness, not a model |
| Complexity and code-quality review | once, after all tests pass | ☁ Gemini | Small models are unreliable code judges |
| Interviewer voice | every line | ☁ Gemini TTS, browser voice offline | Reads AI-written text, not your data |
| Final report | 1 | ☁ Gemini (strong model) | Long context, real reasoning; sent only after you approve the exact payload |

On a machine without an on-device model the same tasks fall back to cloud Gemini through Firebase
AI Logic's `PREFER_ON_DEVICE` mode, after you agree on the Setup screen. Every AI reply carries a
⚡ or ☁ badge taken from `response.inferenceSource`, and the Hybrid meter counts real calls.

Routing lives in Firebase Remote Config (`routing_policy`), so models and thresholds can change
without a release. Where private data may go is hard-coded and cannot be changed remotely.

## The interviewer is not a script

We studied 20 recorded interviews ([research notes](docs/interview-research.md)). Real interviewers
follow a checklist, not a sequence: candidates clarify, propose, code, test and analyse in any
order. So the interviewer here keeps a seven-item checklist and a table of triggers:

- Go straight to the optimal approach and it says "Sounds good, go ahead". Nobody asks for a brute
  force first.
- Start with a brute force and it asks "Can you do better?", naming the wasted work.
- Say you are done and it silently runs hidden tests in your browser. If one fails it never says
  "wrong": it asks "What does your code return for "abba"?"
- Anything you already covered is never asked again. Hints escalate one rung at a time. It watches
  the clock.

The decision is deterministic code with scripted-scenario tests; AI only classifies what you said
and phrases the line.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Chrome (your laptop)"]
    Mic[Microphone] --> STT[On-device speech recognition]
    STT --> Ctl[Session controller]
    Editor[Code editor] --> Ctl
    Ctl --> Policy[Interviewer policy<br/>checklist + triggers, no AI]
    Ctl --> AI[AI client<br/>task router]
    AI -->|PREFER_ON_DEVICE| Nano[Gemini Nano<br/>Prompt API]
    Ctl --> Py[Pyodide worker<br/>Run + hidden tests]
    Ctl --> Zh[Chrome Translator<br/>zh → en]
    Ctl --> UI[Room UI<br/>Hybrid meter, privacy log]
    Ctl --> IDB[(IndexedDB<br/>full transcripts)]
  end
  subgraph Firebase
    Logic[AI Logic<br/>Gemini Developer API]
    AppCheck[App Check]
    RC[Remote Config<br/>routing_policy]
    Auth[Auth<br/>anonymous / Google]
    FS[(Firestore<br/>scores only)]
    Host[Hosting]
  end
  AI -->|review, report, voice| Logic
  AppCheck -.protects.-> Logic
  RC -.routing.-> AI
  Ctl --> FS
  Auth -.-> FS
```

Source layout: `src/contracts` (every cross-module type), `src/ai` (tasks, routing, on-device and
cloud calls), `src/session` (policy and controller), `src/runner` (Pyodide worker and the Python
judge harness), `src/speech`, `src/firebase`, `src/storage`, `src/content` (problem bank),
`src/ui`.

## Privacy

- Speech is transcribed by Chrome's on-device recognizer; audio is not uploaded.
- What you say and your code go only to the on-device model during the interview.
- Your code runs in your browser. Chinese help is translated on the device.
- Two things reach the cloud, and the app shows both: your code plus the problem, once all hidden
  tests pass (complexity review); and the session record for the final report, after you approve
  the exact payload. You can decline and get a shorter on-device report.
- Firestore stores scores and metadata only. Transcripts and code stay in IndexedDB on your device.
- Without an on-device model the interviewer needs the cloud; the app says so and asks first.

## Run it locally

Requirements: Node 20.19+, Python 3.10+ (only for the problem-bank check), and a recent desktop
Chrome (developed and tested on Chrome 158). On-device inference needs Chrome's built-in Gemini Nano;
without it the app falls back to cloud Gemini.

```bash
npm install          # also copies the Pyodide runtime into public/pyodide
npm run dev          # http://127.0.0.1:5173
npm test             # unit tests
npm run verify:problems   # every problem: reference solution vs hidden tests
npm run build
```

The app talks to the Firebase project in `firebase-web-config.json`. To use your own project:
create a Firebase project, enable AI Logic (Gemini Developer API), App Check, Authentication
(anonymous), Firestore and Remote Config, replace the web config, register an App Check debug token
and put it in `.env.development.local` as `VITE_APPCHECK_DEBUG_TOKEN=...` (this file is gitignored).
For hosting, register a reCAPTCHA Enterprise key and set `VITE_RECAPTCHA_ENTERPRISE_KEY`.

Add `?fake=1` to the URL to run with the rule-only AI client (no model calls), which is what the
end-to-end tests use.

## Docs

- [Product spec](docs/SPEC.md) (Chinese)
- [Architecture and build plan](docs/ARCHITECTURE.md)
- [Interaction walkthrough](docs/walkthrough.html): open in Chrome and step through it
- [How real coding interviews flow](docs/interview-research.md) (Chinese)

## License

[Apache-2.0](LICENSE)
