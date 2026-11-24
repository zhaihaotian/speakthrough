# v0.3 acceptance list

The critique's list (section 5), adapted to the lead's decisions: Chinese items use the audio path
(Translator only where Nano cannot take audio); item 18 allows cloud calls for `interviewerTurn` in
hybrid mode. Items 20–28 are new. Segment numbers and data refer to
`src/session/fixtures/evidenceCoinChange.ts` (`ACCEPTANCE` there holds items 1–17 as data).

Conventions:
- "Reply" = the first audio of an interviewer line. **"Within"** is a device target: the p90 over a
  session on the owner's Chrome, measured from the candidate's last voiced moment (`lastVoiceAt`) to
  the reply's first audio (lead, from the meter and `latencyMs`). The worst case is longer by
  design (close 1.2 s + the rest of a 2.5 s hearing miss + a 3.5 s brain miss ≈ 6 s) and is never
  silent: layer 1 answers. CI replays use a fake clock and check the bound instead: the turn's
  decision is dispatched no later than close + what is left of `hearing.deadlineMs` + the brain
  deadline, and on track R within 100 ms of the close.
- Tracks: **S** = scripted model outputs: hearing gives the segments' `heard` text, the brain is
  `scriptedBrainTurn(lastSeg, { code })` (null for turns it does not list), `turn.info` is
  `layer1Info(lastSeg, 'heard')`. **R** = rule-only client: every model call misses, the text is the
  draft, `turn.info` is `layer1Info(lastSeg, 'draft')`. These fixture helpers are the ONLY source of
  scripted brain output and layer-1 info; nobody writes their own. (D) = deterministic: same result
  on S and R.
- Test names start with the item id: `it('A12b: …')`. Every owner tests the part its brief names
  (`it('A2 (session part): …')`). **lead** runs every whole item in the integration replay
  (`src/app/evidenceReplay.test.ts`: real session + real policy + fake speech + both AI fakes) once
  the packages land; no package's tests depend on another package's unfinished code.

| # | Given | Then | Within | Owners |
|---|---|---|---|---|
| 1 | Segments 0–2 ("ok so" / "Coins is" / "Like how many consent will it have") | ONE candidate line; S: text says "coins", `heardAs` keeps the draft, the reply names 12 coin values; R: a reply (mustReply). No coach tip mentioning "consents" | 4 s | session, ai, policy, lead |
| 2 | Segments 4–10 (fragments ending "let me", "a", "Um"); nothing pending | ≤ 3 candidate lines (session), 0 interviewer lines, 0 askChips (policy) (D) | — | session, policy, lead |
| 3 | Chinese hold 112–127; Translator `downloadable` | No "English help is not available" line. Audio machine: hearTurn `zhHold` → how-to-say card (`original` + English); a `zhHold` miss → the card shows `hold.zh` and `hold.en` or the Translator's English when it resolves. Else: the Chinese in the card on release, the English once the Translator is ready. The Chinese is never dropped (D) | card ≤ 1 s; English ≤ 3 s (audio) / ≤ 3 s after ready | session, speech |
| 4 | Turn 19–21 open when code first arrives (174) | Nothing said while the turn is open; `askApproachFirst` only after the close + 2.5 s quiet and only with no approach talk; a fragment finished before the question's playback ended never answers it (D) | — | policy, session, lead |
| 5 | Turns 22 and 23–25 (the DP explanation), `approach` pending or not | `approach` ticked by the candidate (dp-table). A spoken reaction plus the next goal (complexity); never "walk me through" again | 4 s | policy |
| 6 | Segment 26 "Is that okay" | Acknowledges the plan and asks for complexity (or go ahead when covered). Never "up to you", "Assume", "What do you think" (D on routing: `checkIdea`) | 4 s | policy, ai |
| 7 | Segment 27 "What do you mean what I assume" | `rephraseLast` / repeat at rate ≤ 0.85; `answerClarification` never called (D) | 3 s | policy, ai |
| 8 | Code V1, segment 30 ("…let me run first") | No judge; "Sure, go ahead and run it." or a variant (D) | 3 s | policy, ai |
| 9 | Code V1, "I'm done" (button at 377 in the replay) | Names `coins = [2], amount = 3`, IndexError, line 10, asks a question. Never "What does your code return"; never "amount + 1" (D) | 3 s after the judge | policy, session, lead |
| 10 | Pending `failingInput`; a filler-only turn "Um ah" then silence | Pending unchanged, no checklist note, silent (D) | — | policy, session, lead |
| 11 | Pending `failingInput` (crash); turn 31–33 ("sorry I forgot … you're right") | Acknowledges the -1 and points back at the crash on line 10 with a question; no "wrong", no fix, no agreement words (the code crashed: policy guard on `brief.failing`) (D for the R line) | 4 s | policy |
| 12a | Line 11 parses (`CODE_AT_464_PARSES`); segment 34 | Names line 11 as it is in the editor now and says Python parses it. Never "What do you think? Walk me through your reasoning." (D) | 3 s | policy, session, runner, lead |
| 12b | Same with `CODE_AT_464_NO_COLON` | "Python stops at line 11: expected ':'" or equivalent, from `runner.check`; a brain reply that does not name line 11 and the message is replaced by the fallback (policy guard) (D) | 3 s | policy, session, runner, lead |
| 13 | Turn 35–36 ("你 的 line" / "And something wrong") | No English "unsure" line with an askChip. S: the line shows the English meaning with a "said in Chinese" tag, a coach card, and the interviewer replies about the code (line 11, or asks which part). R (no audio model): Han in the draft → Translator path; the turn still reaches the interviewer | 5 s | session, policy, ai, lead |
| 14 | Code V2, segment 37 "I think I finished" | Names `coins = [3, 7], amount = 0`, line 5, a crash, and progress (11 of 15); wording differs from item 9 (D) | 3 s after the judge | policy, session, lead |
| 15 | Pending `failingInput` (expected 0, crash); segment 38 "we definitely return -1" | Asks about amount 0 and/or line 5; contains none of "yes", "right", "correct", "exactly", "wrong" (D) | 4 s | policy |
| 16 | Segment 39 (frustration) | At most one short encouragement per 180 s; no coach tip on it; the interview continues (D) | 3 s | policy, session, lead |
| 17 | Whole replay | Addressed or pending-answer turns with no reply = 0; interviewer lines during unaddressed thinking turns = 0; no two identical interviewer lines; checklist ends with approach, verify and edgeCases (D) | — | policy, session, lead |
| 18 | Whole session on the device | Private: the meter shows 0 cloud calls except `reviewCode` / `finalReport`; `hearTurn` only `on_device`. Hybrid: cloud calls only for `interviewerTurn` (+ `reviewCode` / `finalReport`); never audio. Device p90: `hearTurn` ≤ 2.5 s, brain within its deadline in ≥ 90 % of turns. CI part: the router/client privacy matrix | — | ai, lead |
| 19 | The lead or owner reads the 10 evidence sentences on the device | Key-term recall for {coins, array, amount, dp of i, line eleven, minus one} on the shown line ≥ baseline + 3 terms; hearing invents no term | — | lead (human) |
| 20 | Hybrid; the cloud misses twice in a row (timeout), then a 429 in another run | Each missed turn still gets layer 1's line; from the next turn the device engine runs and `interviewer.lastSwitch` says why; a 429 or going offline switches at once; the cloud is tried again after 60 s | — | session, room-ui |
| 21 | Brain replies that break a rule: "wrong", code, a technique not yet named, 3 sentences, "I will add a check", a hint with `brief.hint` null, silence when `mustReply`, words when `!maySpeak`, a repeat of the last question | Content rules → the AI guard drops `say` (`guardNote`); policy rules → the policy replaces or drops it; in every case the spoken line obeys the rules and `mustReply` turns are answered (D) | — | ai, policy |
| 22 | Coach | No live tip when hearing changed a word of the turn, on turns under 6 words, on profanity, or on Chinese turns; `polishEnglish` reads the heard text | — | session |
| 23 | Setup | Start disabled until a mode is chosen; Hybrid marked Recommended; copy honest in both modes (no "never uploaded" on Hybrid; says the voice stays on the device); the choice persists | — | setup-ui |
| 24 | Room | One growing bubble per turn (draft lighter, then heard; `heardAs` on hover); "said in Chinese" tag; "interviewer is thinking" while the brain runs; a banner on engine switch; no backchannel | — | room-ui |
| 25 | Audio path | `getUserMedia` called once per interview, inside Start, with `SpeechRecognition.install()` (when not `available`) and `AudioContext.resume()` in the same click; `unspokenPunctuation` stays off; recogniser restarts reuse the track; if it or the worklet fails, `recogniserOnly` still captions and the session still closes turns; no words lost on a stall and none emitted twice (a promoted interim is not repeated by its late final) | — | speech |
| 26 | `runner.check` | `CODE_AT_464_NO_COLON` → `{ ok: false, line: 11, message: "expected ':'" }`; V1/V2 → ok; warm ≤ 100 ms in Node with real Pyodide | — | runner |
| 27 | Typed text, Ask, Ctrl+Enter, the 45 s cap | Close the turn at once (cap: at 45 s); typed turns skip hearing | — | session |
| 28 | Speculative hearing | Starts at 600 ms of silence; aborted when voice resumes before it answers (recorded `discarded`, not counted); an answer that came back but no longer matches the audio is not used (it stays counted as an on-device call); its result replaces the draft only for the same audio; a 2.5 s miss keeps the draft | — | session, ai |

Ready to show the owner when 1–17 and 20–28 pass in CI on both tracks, 18–19 pass on the device,
and the lead has run the owner-facing session once.
