# Handover: room-ui

The previous owner of this module was cut off by a usage limit before it could report.
Its changes are in the working tree, uncommitted. See them with read-only git:
Its changes were committed as a checkpoint in `HEAD`; compare with the last commit before wave 2: `git diff 91b839b HEAD -- <your paths>` (read-only git only).

It made 135 tool calls. The last 25, oldest first, show where it stopped:

1. Bash: Screenshot start, preparing, run, debug and meter panel scenes — R=<scratch>
2. Read: <scratch>
3. Read: <scratch>
4. Read: <scratch>
5. Read: <scratch>
6. Read: <scratch>
7. Bash: Write failing tests for outsider-review findings — cd src/ui/room && cat > review.test.tsx <<'EOF' // @vitest-environment happy-dom // Bugs found while reviewing the room as an outsider (wave 2). Each test faile
8. Bash: Fix the review findings and run all room tests — cd src/ui/room && python3 - <<'EOF' p='format.ts' s=open(p).read() a=s[s.index("/** True while the microphone is actually in use (for the on/off toggle). */"):s
9. Bash: Make demo scenes state their own microphone permission — cd src/ui/room && python3 - <<'EOF' p='micPermission.ts' s=open(p).read() a="""/** The current microphone permission; 'unknown' until the browser answers, and w
10. Bash: Give demo panels the right judge per version; test — cd src/ui/room && python3 - <<'EOF' p='fixtureData.ts' s=open(p).read() s=s.rstrip('\n')+''' /** * What the silent judge saw for each saved version of scenario 
11. Bash: Probe the output panel with long run results — R=<scratch>
12. Bash: Let long run results wrap; re-probe — cd src/ui/room && python3 - <<'EOF' p='room.css' s=open(p).read() a=""".room .out .row .in { overflow-wrap: anywhere; } """ b="""/* Problems that return lists g
13. Read: <scratch>
14. Bash: Prefer dropping the result under the input; re-probe — cd src/ui/room && python3 - <<'EOF' p='room.css' s=open(p).read() a=""".room .out .row .in { flex: 1 1 14ch; min-width: 14ch; overflow-wrap: anywhere; }""" b=""
15. Read: <scratch>
16. Bash: Check narrow, wide and mid-width layouts — R=<scratch>
17. Bash: Give the hint its own row on mid widths; measure across widths — cd src/ui/room && python3 - <<'EOF' p='room.css' s=open(p).read() a="""@media (max-width: 980px) { /* Stacked:""" b="""/* Below this the microphone hint no long
18. Bash: Wrap the mic bar only while a hint shows; measure — cd src/ui/room && python3 - <<'EOF' p='room.css' s=open(p).read() a="""@media (max-width: 1240px) { .room .micbar { flex-wrap: wrap; row-gap: 6px; } .room .micb
19. Bash: Measure re-render cost per keystroke with a long transcript — cd src/ui/room && cat > zz_perf_scratch.test.tsx <<'EOF' // @vitest-environment happy-dom import { cleanup } from '@testing-library/react'; import { afterEach, 
20. Bash: Show the perf measurement output — npx vitest run src/ui/room/zz_perf_scratch.test.tsx 2>&1 | grep -n "PERF" 
21. Bash: Memoise transcript, coach and problem cards; re-measure — cd src/ui/room && python3 - <<'EOF' p='Conversation.tsx' s=open(p).read() a="""import type { TranscriptLine } from '@/contracts';""" b="""import { memo } from '
22. Bash: Add a render-count guard test; run all; check file sizes — cd src/ui/room && rm zz_perf_scratch.test.tsx && cat > Conversation.memo.test.tsx <<'EOF' // @vitest-environment happy-dom // The room re-renders on every keyst
23. Bash: Mutation-check the memo guard test — R=<scratch>
24. Bash: Re-read RoomView and MicBar — cd src/ui/room && cat RoomView.tsx && sed -n 1,60p MicBar.tsx
25. Bash: Outline format.ts before splitting — cd src/ui/room && grep -n "^export\|^function\|^const\|^/\*\*\|^// " format.ts | head -80
