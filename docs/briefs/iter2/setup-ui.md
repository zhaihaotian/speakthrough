# v0.3 brief: Setup UI (interviewer mode, Chinese row, mic check)

Owned paths: `src/ui/setup/**`, `src/ui/components/**`.

The user chooses where the interviewer's brain runs, with honest copy, before the first interview.
Chinese help needs no install on machines where Gemini Nano takes audio. A mic check (P1) shows
what the app hears.

Read: `docs/briefs/iter2/README.md`, `acceptance.md` (item 23), `CLAUDE.md` (rules 8 and 9, the new
rule 8 text); `src/contracts/app.ts` (`Settings.interviewMode`, `Services.createMicCheck`),
`ai.ts` (`Readiness.onDeviceAudio`), `speech.ts` (`MicCheck`, `ZhHelp.warmUp / readiness`),
`interview.ts` (`InterviewMode`); your `InterviewerOptions.tsx`, `StartBar.tsx`, `privacy.ts`,
`readiness/OtherRows.tsx`, `readiness/useZhPack.ts`, `fakeServices.ts`.

Stubs you replace: `ITER2-STUB(setup-ui)` in `fakeServices.ts`.

## Build
- **Mode chooser**: two cards, Hybrid first with a "Recommended" badge. `settings.interviewMode`
  null → no card selected and Start disabled with the hint "Choose how the interviewer runs.";
  the choice is saved with `services.updateSettings({ interviewMode })`. Copy (keep it true):
  - **Hybrid** — "A larger Gemini model in the cloud writes the interviewer's replies. For each
    thing you say, the text of it, your code and your test results are sent to Google. Your voice
    is never sent: it is heard on this device. If the cloud is slow or offline, the interviewer
    continues on this device." (without an on-device model the last sentence becomes "…continues
    with simpler built-in replies.")
  - **Private** — "The interviewer runs on this device with Gemini Nano. What you say and type stays
    here. Your code is sent once for a complexity check after it passes every hidden test, and the
    final report is sent only if you confirm." Disabled, with the reason, when the on-device model
    is not `available`.
  - Without an on-device model only Hybrid is offered, and choosing it is also the cloud-mode
    consent (`cloudModeAccepted: true`); the existing cloud-mode consent text moves into that card.
  - Never write "never uploaded" or "nothing leaves this device" on the Hybrid card.
- **Chinese row**: `readiness.onDeviceAudio()` `available` → "Chinese help: ready (understood on this
  device)", no button. Otherwise the Translator path: call `zh.warmUp()` on the first click anywhere
  on Setup and show `zh.readiness()` progress; no "optional" install button.
- **Mic check (P1)**: a "Check your microphone" button → `services.createMicCheck()`, Start/Stop,
  shows the live draft, then "Recogniser heard: …" and "Gemini Nano heard: …" (or the `problem`);
  dispose on unmount.
- Update `privacy.ts` (the Setup privacy summary) to the new rule 8 wording.

## Tests (happy-dom; name them after the items)
`A23`: Start disabled until a mode is chosen; the choice persists through `updateSettings`; Hybrid
copy says the voice stays on the device and contains no "never uploaded"; Private disabled without
the model; no-model machines offer only Hybrid and set `cloudModeAccepted`; the Chinese row in both
audio states; the mic check states with a fake `MicCheck`.

## Do NOT
Start an interview without a mode. Make any model call from Setup except the mic check's
`hearTurn` (device). Edit room, session or speech files.

Final report: the README's format.
