# v0.3 brief: interview room UI

Owned paths: `src/ui/room/**`.

The room shows the conversation the way the owner experiences it: one growing bubble per turn,
what the app first heard vs what it settled on, Chinese turns tagged, a visible "thinking" state
while the brain runs, and an honest banner when the brain changes engine.

Read: `docs/briefs/iter2/README.md`, `acceptance.md` (items 20, 24), `CLAUDE.md` (rules 7, 9);
`src/contracts/session.ts` (v0.3: `TranscriptLine.open / stage / heardAs / heardBy / lang /
words`, `InterviewerView`, `SessionView.interviewer / turnOpen / zh / audio`), `telemetry.ts`;
your `Conversation.tsx`, `MicBar.tsx`, `HybridMeter.tsx`, `AppBar.tsx`, `format.ts`, `fixtures.ts`,
`demoStore.ts`. Every v0.3 field is optional in the contract; treat absent as the documented default
so iteration-1 sessions still render.

Stub you replace: `ITER2-STUB(room-ui)` in `format.ts` (labels; add both tasks to `TASK_ORDER`).

## Build
- **Growing bubble**: a candidate line with `open: true` updates in place (no new line per
  segment); `stage: 'draft'` text in a lighter tone (token-based, both themes), switching to the
  normal tone when `stage` becomes `'heard'`. `heardAs` on hover (`title` plus an accessible
  description) and inline in debug mode. Do not animate every interim change (no layout jumps;
  keep `aria-live` polite and announce only closed lines).
- **Tags**: `lang` 'zh' / 'mixed' → a "said in Chinese" tag next to the English meaning.
  Interviewer lines keep their `SourceBadge` from `source` (a brain line from the cloud shows ☁,
  from the device ⚡, a bank line the plain "bank" badge as today); nothing else claims where words
  came from.
- **Thinking**: `interviewer.thinking` → a small "Interviewer is thinking…" row under the last line
  (no sound, no spoken backchannel).
- **Engine banner**: when `interviewer.lastSwitch` changes, a small dismissible banner for 8 s,
  one true sentence per reason: `misses` → "The cloud model is slow right now, so the interviewer
  runs on this device."; `quota` → "The cloud model's free quota is used up for now, so the
  interviewer runs on this device."; `offline` → "You're offline, so the interviewer runs on this
  device."; with `to: 'rules'` the ending is "…so the interviewer uses its built-in replies.";
  `back` → "The interviewer is back on the cloud model." An engine that does not exist here
  (`?fake=1`, no Nano) never sets `lastSwitch`, so no banner. The Hybrid meter lists
  `interviewerTurn` and `hearTurn` with their real counts.
- **Chinese states** in the MicBar from `zh`: idle / downloading N % / ready / unavailable (with
  the reason); the hold button stays usable while downloading (the Chinese is kept).
- Mic pill: "listening…" while `turnOpen`; `audio.capture === 'recogniserOnly'` shows a quiet
  hint in debug only.
- Fixtures: add a v0.3 room fixture built from `EVIDENCE_SEGMENTS` (a growing line, a heard line
  with `heardAs`, a Chinese line, a brain line, a switch) for the demo route and tests.

## Tests (happy-dom; name them after the items)
`A24`: the growing bubble updates in place; draft vs heard tone classes; `heardAs` tooltip; Chinese
tag; thinking row; no backchannel text. `A20` (UI part): the banner text per reason and its 8 s
dismissal with fake timers. Old fixtures without v0.3 fields still render.

## Do NOT
Read `problem.hidden` outside debug. Write copy that is false in some mode. Edit session or setup files.

Final report: the README's format.
