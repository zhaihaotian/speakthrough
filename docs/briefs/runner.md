# Brief: code runner (`src/runner/**`, except `harness.py`)

You build the thing that runs the candidate's Python in the browser: Pyodide in a module worker.
It powers **Run** (visible examples + the candidate's own inputs) and the silent hidden-test
judge behind **I'm done**. No AI here; code never leaves the device; it must work offline.

Read: `CLAUDE.md`, `src/contracts/runner.ts`, `problem.ts`, `factories.ts`,
`src/runner/harness.py` (the judge logic, shared with `scripts/verify_problems.py`: read all of
it), `src/content/problems/longest-substring-without-repeating.json`, `scripts/copy-pyodide.mjs`,
`docs/ARCHITECTURE.md` section 1 (Python execution), `docs/SPEC.md` section 4.10,
`docs/walkthrough.html` (`CODE_BRUTE`, `CODE_PARTIAL`, `CODE_BUGGY`, `CODE_FULL`).

## Exports

- `src/runner/index.ts`: `createRunner: CreateRunner` (browser; talks to the worker).
- `src/runner/node.ts`: `createNodeRunner(): CodeRunner`: same engine, Pyodide from the npm package
  loaded in Node, for tests and CI. Same results as the browser runner by construction.

## Design

- `engine.ts`: environment-free core. Given a loaded Pyodide instance it installs `harness.py`
  (`import source from './harness.py?raw'` in the browser; read from disk in Node) and exposes
  `prepare`, `runCase`, `referenceFor`, `judgeTest`, `validateTest` as thin JSON calls into the
  harness functions. One call per case, so the caller can time each case out.
- `pyodide.worker.ts`: module worker. Loads Pyodide from the app's own origin:
  `${import.meta.env.BASE_URL}pyodide/` (files are copied there at install time by
  `scripts/copy-pyodide.mjs`; look at what is in `public/pyodide`). Message protocol with request ids.
- `client.ts` (main thread): owns the worker, a job queue (one job at a time) and the watchdog.
  **Timeouts are wall-clock, enforced here**: if a case does not answer within its limit
  (`RUNNER_LIMITS`), `worker.terminate()`, start a fresh worker, mark that case, and continue with
  the remaining cases. After two timeouts in one job, stop and mark the rest as not run.
- Do **not** enable cross-origin isolation headers (they break App Check's reCAPTCHA scripts), so
  no `SharedArrayBuffer` interrupts: termination is the only way to stop runaway code.
- You may add functions to `harness.py` if you need them (tell the lead), but do not change the
  behaviour of the existing ones: other agents are validating the problem bank against it right now.

## Semantics

- `run(code, problem, customInputs)`: `prepare`, then every `problem.examples[i]` (with `expected`
  and `problem.compare`), then every custom input (`argsText`, no expected). A `fatal` from
  `prepare` (syntax error, missing function) is returned in `RunResult.fatal` with no cases.
  Top-level prints during load go into the first case's stdout.
- `judge(code, problem)`: `prepare` with the reference solution, then every hidden test in order.
  Tests without `expected` take the reference's output. For the `large` test call `referenceFor`
  first (so a reference time exists even if the candidate never finishes), then `judgeTest` with
  `largeTimeoutMs`. `tooSlow` = the candidate took more than `slowFactor` × the reference **and**
  at least `slowMinMs`, or timed out. A large test that times out counts as correct-but-too-slow
  (`ok: true`, `tooSlow: true`, `got: null`). A timeout on any other test is a failure with error
  `Timed out after N s`. `shortestFail`: the failed non-large test with the shortest label
  (ties: lowest index). `allPassed` ignores `tooSlow`.
- `validate(problem)`: `prepare` with only the reference, `validateTest` for each test; collect
  the indexes that fail in `badTests`.
- `status` / `onStatus`: `'idle'` → `'loading'` → `'ready'` ⇄ `'running'`; `'error'` when Pyodide
  cannot load (message kept for the UI). `preload()` is idempotent and safe to call early.
- A new job while one is running is queued. `dispose()` terminates the worker.

## Tests

Node tests with real Pyodide (`createNodeRunner`), using the longest-substring problem:
`CODE_FULL` passes 12/12 and is not too slow; `CODE_BUGGY` fails with `shortestFail.label`
containing `abba`, expected 2, got 3; `CODE_BRUTE` passes everything else and is `tooSlow`
(the node runner needs the same timeout behaviour: run the engine in a `worker_threads` worker, or
otherwise make the large-test cap work, and say which you chose); `CODE_PARTIAL` fails;
a syntax error gives `fatal` with the line number; an infinite loop on an ordinary test is reported
as a timeout and the runner still works afterwards; `run()` with the examples and custom inputs
`""` and `s = "abcabc"` and a malformed input; stdout capture; a solution that mutates its
argument; `validate()` flags a deliberately wrong test. Unit-test the client's queue and watchdog
with a fake worker.

You may also check the real browser path: Playwright is installed; use the system Chrome
(`channel: 'chrome'`, headless) against your own Vite dev server on **port 5181** with a tiny test
page inside `src/runner/` or `e2e/runner/`. This is the one exception to the no-browser rule, and
only headless. Report whether the worker really loaded Pyodide and ran `CODE_FULL` in a browser,
and how long the cold load and a warm Run took.

Done when `npx vitest run src/runner` passes and `npx tsc --noEmit 2>&1 | grep '^src/runner/'` is empty.
