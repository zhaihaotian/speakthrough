# Handover: ai

The previous owner of this module was cut off by a usage limit before it could report.
Its changes are in the working tree, uncommitted. See them with read-only git:
Its changes were committed as a checkpoint in `HEAD`; compare with the last commit before wave 2: `git diff 91b839b HEAD -- <your paths>` (read-only git only).

It made 91 tool calls. The last 25, oldest first, show where it stopped:

1. Bash: Export technique lists and add termsNamed helper — python3 - <<'EOF' import re p='src/ai/text.ts' s=open(p).read() s=s.replac
2. Write: src/ai/tasks/approachGuard.ts
3. Bash: Fix the bare-answer threshold in approachGuard — python3 - <<'EOF' p='src/ai/tasks/approachGuard.ts' s=open(p).read() old="
4. Bash: Rewrite answerClarification with facts, avoid and the guard — python3 - <<'EOF' p='src/ai/tasks/answerClarification.ts' s=open(p).read()
5. Bash: Restructure the guarded answer path and typecheck it — python3 - <<'EOF' p='src/ai/tasks/answerClarification.ts' s=open(p).read()
6. Bash: Update fixtures and test inputs for the new contract — python3 - <<'EOF' p='src/ai/fixtures.ts' s=open(p).read() old=s[s.index("e
7. Write: src/ai/evalCasesHeldOut.ts
8. Bash: Extend the tuning eval cases — python3 - <<'EOF' p='src/ai/evalCases.ts' s=open(p).read() # utterance add
9. Bash: Rewrite evals with tuning and held-out sets — python3 - <<'EOF' p='src/ai/evalCases.ts' s=open(p).read() s=s.replace(" /
10. Write: src/ai/tasks/approachGuard.test.ts
11. Bash: Run the approach guard tests — npx vitest run src/ai/tasks/approachGuard.test.ts 2>&1 | grep -v "^$" | he
12. Bash: Tighten hidden-term rule in answers and rerun tests — python3 - <<'EOF' p='src/ai/tasks/approachGuard.ts' s=open(p).read() old="
13. Bash: Add question-opener, restatement and tracing cues — python3 - <<'EOF' p='src/ai/tasks/cues.ts' s=open(p).read() # 1. question 
14. Bash: Check the inserted tracing support regex — grep -n "tracing: new RegExp" -A6 src/ai/tasks/cues.ts && grep -n "NUMBER_
15. Bash: Rework classifyUtterance prefilter, guard and prompt — python3 - <<'EOF' p='src/ai/tasks/classifyUtterance.ts' s=open(p).read() #
16. Bash: Read the parse tests for classifyUtterance — sed -n 100,183p src/ai/tasks/classifyUtterance.test.ts
17. Bash: Adjust question fallback, few-shot and tests — python3 - <<'EOF' p='src/ai/tasks/cues.ts' s=open(p).read() old="""const A
18. Bash: Fix the unsure ordering in the guard — python3 - <<'EOF' p='src/ai/tasks/classifyUtterance.ts' s=open(p).read() o
19. Bash: Update evals tests for the two sets and run them — python3 - <<'EOF' p='src/ai/evals.test.ts' s=open(p).read() s=s.replace(""
20. mcp__claude-in-chrome__browser_batch: 
21. mcp__claude-in-chrome__browser_batch: 
22. Bash: Tighten polishEnglish tip quality and view its tests — python3 - <<'EOF' p='src/ai/tasks/polishEnglish.ts' s=open(p).read() old=s
23. mcp__claude-in-chrome__javascript_tool: 
24. mcp__claude-in-chrome__javascript_tool: 
25. mcp__claude-in-chrome__javascript_tool: 
