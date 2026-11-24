# v0.3 brief: code runner (`check`) and the pure code-fact helpers

Owned paths: `src/runner/**` except `src/runner/harness.py` (lead); and, this iteration,
`src/session/versions.ts` + `versions.test.ts` and `src/session/codeFacts.ts` + `codeFacts.test.ts`
(pure functions the session controller calls; moved to you so the session package stays buildable
in one sitting). Do not touch any other file in `src/session/`.

Three small jobs, all pure or worker-side: the syntax check, crash facts from the judge, and the
code facts / vocabulary of a turn. Do them well, then use the rest of your time on the runner's
part of the end-to-end checks listed at the bottom.

Read: `docs/briefs/iter2/README.md`, `acceptance.md` (items 9, 12a, 12b, 14, 26), `CLAUDE.md`,
`src/contracts/runner.ts` (`SyntaxCheck`, `CodeRunner.check`), `interview.ts` (`CrashInfo`,
`JudgeSummary.shortestFail.crash` / `crashed`, `CodeFacts`), your own `client.ts`, `link.ts`,
`protocol.ts`, `pyodide.worker.ts`, `node.ts`, `node.worker.ts`; `src/session/versions.ts`,
`src/session/codeFacts.ts` (stubs with the signatures the session already calls); the fixture
`src/session/fixtures/evidenceCoinChange.ts` (`CODE_V1`, `CODE_V2`, `CODE_AT_464_NO_COLON`,
`SYNTAX_AT_464_NO_COLON`, `JUDGE_V1/V2`, `CRASH_V1/V2`, `SUMMARY_V1/V2`).

Stubs you replace: `ITER2-STUB(runner)` in `client.ts`, `src/session/versions.ts`,
`src/session/codeFacts.ts`.

## Build
- **`check(code)`**: a new worker message that runs `ast.parse(code)` (never `exec`) in Python and
  returns `{ ok: true, line: null, message: null }` or `{ ok: false, line: e.lineno, message: e.msg }`
  for `SyntaxError` / `IndentationError` / `TabError` (message without the "SyntaxError:" prefix,
  e.g. `expected ':'`). Do it inline in the worker; do not change `harness.py`.
  Never waits behind a long job: while Run or the judge is busy, use the idle spare worker when it
  is ready; otherwise queue it (the session gives up after 300 ms). Warm: ≤ 100 ms. Rejects only
  when Python is not loaded or failed to load (`RunnerError`), like `run`. Same behaviour in the
  Node runner (`createNodeRunner`) so CI tests use real Pyodide.
- **Crash facts** (`versions.ts`, `summarizeJudge(result, judgedCode?)`): fill
  `shortestFail.crash` (`CrashInfo`) and `crashed` from the harness error text
  (`"<Type>: <message>\n  line N, in f"`, up to three frames, innermost LAST; `"Timed out after N s"`
  → type `Timeout`, message '', line null); `lineText` = that line of `judgedCode`, trimmed, ≤ 120
  characters (null without `judgedCode` or a frame); `crash: null` for a wrong returned value.
  Keep `got` and every other field exactly as today (the session already passes the judged code).
- **Code facts** (`codeFacts.ts`): `parseLineRefs(text)` ("line 11", "line 11th", "11th line",
  "line eleven", "lines 10 and 11"; number words up to forty; at most 3, in order, no repeats);
  `buildCodeFacts({ text, code, judgedCode, syntax })` (named lines as they are in `code` now,
  trailing spaces trimmed, ≤ 120 characters; missing ones in `missingLines`; `codeLines`;
  `changedSinceJudge`); `buildVocabulary(problem, code)` (≤ 80, most useful first: problem nouns
  from the statement and `entry`, parameter and function names, identifiers in the code, the
  problem's `speechPhrases`, spoken DSA forms: "dp of i", "dp zero", "minus one", "line one" …
  "line forty", "index", "array", "IndexError", "time complexity", "O of n"). All pure.

## Tests (name them after the items)
`A26`: real Pyodide (Node): `CODE_AT_464_NO_COLON` → `SYNTAX_AT_464_NO_COLON`; `CODE_V1`, `CODE_V2`
→ ok; an indentation error → its line; empty code → ok; a 2,000-line file; check while a judge job
runs (spare used or queued, result correct); after `dispose()` → rejects. `A9` / `A14` (runner
part): `summarizeJudge(JUDGE_V1, CODE_V1)` equals `SUMMARY_V1`, same for V2; a timeout; a crash
outside the candidate's file (line null); the old fields unchanged for iteration-1 fixtures.
`A12a` / `A12b` (runner part): `parseLineRefs` on the evidence wording ("check the line 11th
grammar" → [11]) and the table above; `buildCodeFacts` on `CODE_AT_464_PARSES` / `_NO_COLON`.
Also confirm with real Pyodide that judging `CODE_V1` / `CODE_V2` gives exactly `JUDGE_V1` /
`JUDGE_V2` from the fixture (passed, total, labels, expected, got, error text): the fixture was made
with CPython; report any difference to the lead instead of editing the fixture.

## Do NOT
Execute the candidate's code in `check`. Edit `harness.py`, the fixture, or any other session
file (`codeWork.ts` already calls `summarizeJudge(result, code)`).

Final report: the README's format.
