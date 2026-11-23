# Brief: problem bank (`src/content/problems/*.json`)

You write problems for the built-in bank: classic interview problems, in our own words, each with
everything the AI interviewer needs (hidden notes) and everything the judge needs (reference
solution, tests). The on-device model only classifies and picks from what you write here, so the
quality of these files is the quality of the interviewer.

Read: `CLAUDE.md`, `src/contracts/problem.ts` (every field is documented),
`src/content/problems/longest-substring-without-repeating.json` (**the model to follow**: same
depth, same style), `src/runner/harness.py` (how tests run and how results are compared),
`scripts/verify_problems.py` (the checks your files must pass), `docs/SPEC.md` sections 4.3–4.5
and 4.10, `docs/interview-research.md` (how real interviewers hint and follow up).

## Rules

- One file per problem: `src/content/problems/<id>.json`. Do not touch any other file.
- **Our own wording.** Write the statement, examples and explanations from scratch; do not copy
  text from any website, and do not mention any site or company. Classic titles are fine.
- Function-only problems, plain JSON values in and out (numbers, strings, booleans, null, lists,
  dicts). No classes, no in-place mutation as the answer (return the result), no linked lists or
  trees as objects. If an answer could be reported in several valid orders, choose the `compare`
  mode that accepts them all, or restate the problem so the answer is unique. Never write a test
  whose correct answer is ambiguous.
- `statement`: precise and short, like a real interviewer's prompt: leave the constraints out on
  purpose (empty input, duplicates, sizes, negative numbers…) so the candidate has to ask. Put them
  in `hidden.constraints` (6 or so), each with keywords a candidate would use when asking.
- `spoken`: how the interviewer says it aloud after "Here's the problem:". One or two sentences,
  starts lowercase.
- `hidden.approaches`: every approach a candidate plausibly proposes, brute force → optimal, with
  honest complexities in canonical form (`O(n^2)`, `O(n log n)`, `O(n*m)`, `O(1)`), a one-sentence
  `summary`, at least 6 spoken-style keywords each, and a `nudge` on each non-optimal one: a
  spoken sentence that names the wasted work without giving the technique away.
- `hidden.edgeCases`: the cases a good candidate raises, each with keywords as they would be said.
  Include the one classic trap of the problem and give it a test.
- `hidden.hints`: four rungs that escalate: a leading question → a narrower question or either/or →
  naming the technique → the key step in plain words. Rung 2 must not reveal what rung 4 says.
- `hidden.tests`: 10–15. One `example` test per visible example, at least 3 `edge`, a few `random`
  (hand-checked values), and exactly one `large` written with `argsPy` (use `rng` and `string`) that
  is **adversarial for the slow approach**.
- `hidden.slowSolution`: a correct brute-force solution. The check requires it to pass every
  ordinary test and to be at least 10× slower than the reference (and at least 400 ms) on the large
  test, while the reference stays well under 1.5 s in CPython. Tune the large input until both hold.
- `hidden.followUps`: 4–5, mixed kinds (a variant, a changed constraint, scale / streaming,
  testing), each with what a good answer covers. They are discussed out loud, not coded.
- `speechPhrases`: 8–12 technical phrases a candidate would say for this problem.
- `starterCode`: the signature plus `pass`. Type hints in the signature.

## Verify

`python3 scripts/verify_problems.py <id> [<id> ...]` must print `ok` for each of your problems.
Also solve each problem a second time yourself, independently of the reference (different
algorithm where possible), and confirm that it agrees with every test; and write one plausible
buggy solution per problem and confirm that at least one test catches it. Use the scratch folder
`<scratch>/2fc3a508-5629-486c-9061-ba2b7d6b2253/scratchpad/bank/<your-batch>/` for these experiments (create it), not the repo.

Final report: per problem, the id, the test count, the slow-vs-reference timing on the large test,
and which test catches which classic bug.
