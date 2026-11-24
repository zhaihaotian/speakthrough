# Iteration 2, wave 5 (2026-11-24): the last open items before the owner's spoken retest

Read first: `docs/briefs/iter2/wave4.md` (its decisions hold) and the two re-check reports of
wave 4 (outside the repository, `<scratch>` is in your prompt):
- `<scratch>/iter2/wave4/verify-acceptance-replay.md` (NM1, NM2, NM3, m1 … m8; the replay read)
- `<scratch>/iter2/wave4/verify-turn-taking-privacy.md` (M1, m1, m2, "Still open from the package reviews")
Their probes are in `<scratch>/iter2/wave4/v-acc`, `v-tt`, `v-vt` (read, do not edit).

The owner's first complaint was "I answer the interviewer's question and it says nothing". Every
item below that can end in silence after a finished answer comes first.

## Decisions by the lead
1. **Reply-always beats the half-sentence rule.** A turn read as unfinished never ends the
   matter: if no new turn opens within about 5 s of its close, the policy decides it again as a
   finished turn (on its `tick` event) and the reply is said. The detector itself is narrowed to
   clear cut-offs (ends on a conjunction, an article, "which means", "you need", "to" + nothing);
   a preposition after a verb or after what/that/one, "that" and "then" at the end are finished.
2. **A wordless turn is short-lived.** Voice without any word for more than about 6 s is
   discarded and the next voice starts fresh; when the first word arrives late, the turn starts
   at that word (minus the recogniser's lag), so its clip holds the candidate, not the room.
   A wordless turn is only heard by Nano when the interviewer's question is pending and the voice
   lasted 0.3-3 s (the missed short answer); otherwise it is dropped without a model call.
3. **No sound, no playback machinery.** A line that makes no sound (text-only private mode, a
   muted voice) does not pause the microphone, does not arm any echo rule and does not delay VAD
   opens.
4. **A short answer is never an echo unless the loudspeaker could be heard:** the echo tail rule
   applies only when a line's sound played while the microphone was open (headphones mode).
5. **Typed text is answered at once.** An open spoken turn that a typed message closes keeps its
   draft (no hearing, no brain) and does not delay the typed turn.
6. **A stale crash is not quizzed.** After an edit since the last test run, a reply about the code
   may say that the last run crashed there before the edit, and offers to run the tests again; it
   asks no question about that crash.
7. **Private-mode copy about replies** says what is true: during the interview the replies come
   from built-in rules; after the code passes every hidden test the cloud reviews the code once
   (already disclosed) and its one sentence of comment can open the follow-up, which Gemini Nano
   picks from the problem's list.

## Packages (paths are exclusive; nobody edits `src/contracts/**`)

### session (owns `src/session/**` except `src/session/policy/**` and `src/session/fixtures/**`)
1. M1 (decision 3) and decision 4, with the "bottom up" probe as a test in both text-only and
   device-voice form.
2. m1 (decision 2).
3. Decision 5 (flow-review m1 / m2, turns-review m5).
4. N-m3, N-m4: the closing line and the 1.2 s wordless hold look at voice that is still going
   on; a question that cuts into the closing line is not lost. N-m6: the 45 s cap never closes a
   turn during a Chinese hold. turns-review m2 (late-final check) and m3 (an unprompted line
   queued during the wordless start of a turn).
5. Spoken code (`spokenCode.ts`): `n^2` → "n squared", `^` → "to the power of", `{}` → "an empty
   dictionary", `[]` → "an empty list", `1e9` → "one billion", `nums[i:j]` → "nums from i to j",
   `s[::-1]` → "s reversed", parenthesised groups keep their grouping by a pause or "the sum of",
   "Line 10 sets dp of i to …" for assignments; and inputs outside backticks
   (`coins = [3, 7], amount = 0` → "coins 3 and 7, amount 0"). The transcript text is unchanged.
6. speech-review m1 is yours only on the session side: do not wait for the voice list on every
   private line (ask `deviceVoice()` once per interview).

### policy (owns `src/session/policy/**`)
1. NM1 (decision 1): the safety net and the narrowed detector, with the eight probe phrases and
   scenario E and F as tests (an answer within 6 s of the close).
2. m7 / the rest of N5 (decision 6). m3: a deferral ("later", "come back to it") gets "Sure, we
   can come back to it." and lets the question go.
3. NM2, policy side: nothing to change unless the copy cannot be made true; see ui.

### ai (owns `src/ai/**`, `src/shared/**`)
1. NM3: a label directly before a value binds to that value ("time is O(n*k), space is O(n)",
   "time O(n) space O(1)", "time O of n, space O of one"). m6: "O of two to the n", a claim
   without "O of" after "the time complexity is …", "O of s times n where s is the amount".
2. N9: the rule in `answerClarification` answers "how many coins will it have" with the one
   fact about the number of coin values, not all three limits.

### ui (owns `src/ui/**`)
1. NM2 (decision 7) in Setup and wherever the room repeats it.
2. m4: the MicBar does not show the voice as on in text-only private mode. m5: "Without a ready
   on-device model, …" where the model is only not ready. The open copy minors of the wave-4
   ui-copy review (m2 … m5 there: `<scratch>/iter2/wave4/ui-copy-review.md`).
Keep rule 9: every sentence true in private, hybrid and cloud mode, with and without Nano, with
and without a device voice.

## Rules
- Every change with a test that fails before it. Do not weaken or delete tests.
- Never open `.env*` files, never read the browser console, no dev servers, no `pkill -f`.
