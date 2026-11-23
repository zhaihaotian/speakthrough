# Handover: policy

The previous owner of this module was cut off by a usage limit before it could report.
Its changes are in the working tree, uncommitted. See them with read-only git:
Its changes were committed as a checkpoint in `HEAD`; compare with the last commit before wave 2: `git diff 91b839b HEAD -- <your paths>` (read-only git only).

It made 71 tool calls. The last 25, oldest first, show where it stopped:

1. Bash: Update fixtures and test kit for the new contract — python3 - <<'EOF' p='src/session/fixtures/scenarioKit.ts' s=open(p).read()
2. Bash: Update policy tests for versions and heardAt — python3 - <<'EOF' import re def sub(p, pairs, regex=()): s=open(p).read() 
3. Bash: Rework invariants generator and run tests — python3 - <<'EOF' p='src/session/policy/ending.test.ts' s=open(p).read() a
4. Bash: Fix invariant bookkeeping and rerun — python3 - <<'EOF' p='src/session/policy/invariants.test.ts' s=open(p).read
5. Bash: Check controller progress on prefetch and heardAt — grep -rn "prefetch\|from './lines'" src/session/*.ts | grep -v "^src/sessi
6. Bash: Read controller's prefetch file and judge dispatch — cat src/session/prefetch.ts 2>/dev/null | head -80; sed -n 40,100p src/ses
7. Bash: Check runner time limits against judge wait — grep -n "RUNNER_LIMITS" -A 12 src/contracts/runner.ts | head -30; grep -n 
8. Bash: Read runner contract — sed -n 1,94p src/contracts/runner.ts; sed -n 10,20p src/session/codeWork.t
9. Write: src/session/policy/replies.test.ts
10. Bash: Run the new reply tests to see which fail — npx vitest run src/session/policy/replies.test.ts 2>&1 | grep -E "✓|×|FAIL
11. Write: src/session/policy/replies.test.ts
12. Bash: Run the new reply tests to see which fail — npx vitest run src/session/policy/replies.test.ts 2>&1 | grep -E "✓|×|FAIL
13. Bash: Fix the reply-handling bugs and rerun tests — python3 - <<'EOF' p='src/session/policy/utterance.ts' s=open(p).read() def
14. Bash: Add reply invariants to random sessions — python3 - <<'EOF' p='src/session/policy/ending.test.ts' s=open(p).read() a
15. Bash: Fix invariant ordering and rerun — python3 - <<'EOF' p='src/session/policy/invariants.test.ts' s=open(p).read
16. Bash: Dump the failing random session steps — mkdir -p "$TMPDIR" 2>/dev/null; python3 - <<'EOF' p='src/session/policy/in
17. Bash: Refine complexity invariant and rerun — python3 - <<'EOF' p='src/session/policy/invariants.test.ts' s=open(p).read
18. Bash: Add tests for null judge results and stale reviews — python3 - <<'EOF' p='src/session/policy/after-done.test.ts' s=open(p).read
19. Write: src/session/policy/research.test.ts
20. Bash: Run the research-findings tests — npx tsc --noEmit 2>&1 | grep -E '^src/session/(policy|lines|clock|fixtures
21. Write: src/session/policy/research.test.ts
22. Bash: Run the research-findings tests — npx tsc --noEmit 2>&1 | grep -E '^src/session/(policy|lines|clock|fixtures
23. Bash: Correct the half-time expectation and rerun all — python3 - <<'EOF' p='src/session/policy/research.test.ts' s=open(p).read()
24. Bash: Read controller's done action — grep -n "done()" -B 3 -A 22 src/session/controller.ts | sed -n 1,60p
25. Bash: Add failing test for a repeated spoken done — python3 - <<'EOF' p='src/session/policy/replies.test.ts' s=open(p).read() 
