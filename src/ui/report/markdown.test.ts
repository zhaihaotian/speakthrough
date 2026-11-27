import { describe, expect, it } from 'vitest';
import { CLOUD_REPORT_A, CLOUD_REPORT_B, LINES_A, LINES_B, LOCAL_REPORT_A } from './fixtures';
import { reportToMarkdown } from './markdown';

const headings = (md: string) => md.split('\n').filter((l) => l.startsWith('## ')).map((l) => l.slice(3));

describe('reportToMarkdown', () => {
  const md = reportToMarkdown(CLOUD_REPORT_B, LINES_B);

  it('has every section of a cloud report, in the order of the screen', () => {
    expect(md.startsWith('# Interview report: Longest Substring Without Repeating Characters\n')).toBe(true);
    expect(headings(md)).toEqual([
      'Scores', 'Your solutions', 'Say it better · English coaching (not scored)',
      'A model explanation of the solution', 'Phrases you asked for', 'Checklist', 'Where the AI ran',
      'Next time', 'Your self-assessment', 'Transcript',
    ]);
    expect(md).toContain('22:00 · strict interviewer · one problem in 45 minutes\n');
    expect(md).not.toMatch(/Full report written in the cloud|on-device report/);
    expect(md).toContain('Pass mark is 2 on every dimension.');
  });

  it('writes the scores as a table with evidence and time', () => {
    expect(md).toContain('| Dimension | Score | Evidence | At |');
    expect(md).toContain('| Clarify | 4 / 4 | Asked about empty input and case before coding. | 01:05 |');
    expect(md).toContain('| Solve | 3 / 4 | Started with brute force, reached O(n) after one hint. | 11:00 |');
    expect(md).toContain(CLOUD_REPORT_B.summary);
  });

  it('lists each version with its test result and code', () => {
    expect(md).toContain('### v1 · Brute force · O(n²) time (08:10)\n\n13 / 13 hidden tests passed · too slow on the large input\n\n```python\ndef length_of_longest_substring(s: str) -> int:');
    expect(md).toContain('### v2 (15:30)\n\n9 / 13 hidden tests passed · first failing case: "abba": expected 2, got 3');
    expect(md).toContain('### v3 · Sliding window · O(n) time, O(k) space (17:30)\n\n13 / 13 hidden tests passed');
    expect(md).toContain('### Follow-ups asked\n\n- What if the string came in as a stream, too large to keep in memory?');
  });

  it('carries the coaching, the phrases and the self-assessment', () => {
    expect(md).toContain('- You said: “because we only go one time” → Better: “because we scan the string once” (more natural)');
    expect(md).toContain('- 一旦遇到重复的字符，就停止往右扩展 → As soon as I hit a repeated character, I stop extending to the right. (or: I stop expanding once I see a duplicate.)');
    expect(md).toContain('> I got there in the end, but I needed one hint, and I missed "abba" at first.');
  });

  it('says who covered each checklist item', () => {
    expect(md).toContain('- [x] Clarified the problem: unprompted, 01:05 · empty input and case, before coding');
    expect(md).toContain('- [x] Time & space complexity: after being asked, 17:40 · O(n) time, O(k) space · space asked by the interviewer');
    // "Who brought it up" means nothing for the hidden tests: only the time is given.
    expect(md).toContain('- [x] Passes hidden tests: 17:30 · v3: 13 / 13');
    expect(md).toContain('Hints used: 1');
  });

  it('reports the recorded AI calls, with the voice apart from cloud inference', () => {
    expect(md).toContain('- On this device: 22 calls · avg 0.6s');
    expect(md).toContain('- In the cloud: 16 calls · avg 1.4s');
    expect(md).not.toContain('Fixed rules');
    expect(md).toContain("- Interviewer's voice, not counted as cloud inference: 14 voice lines · avg 0.8s to first audio");
    expect(md).toContain('- Per task:\n  - Hearing your words from the audio: 13 on-device, 0 cloud');
    expect(md).not.toContain('Interviewer voice: 0 on-device, 14 cloud');
    expect(md).toContain(`58% of the AI model calls ran on this device. A cloud voice read 14 of the interviewer's lines aloud; that is counted on its own, not as cloud inference.\n\n${CLOUD_REPORT_B.cloudNote}`);
  });

  it('includes the transcript with time stamps and tags', () => {
    expect(md).toContain('- `01:05` **You** (question): Can the string be empty? And is it case-sensitive?');
    expect(md).toContain('- `11:00` **Interviewer** (hint 1): Think about it this way:');
    expect(md).toContain('- `11:20` **You** (repeat request, typed): Sorry, could you say that more slowly?');
    expect(md).toContain("- `08:11` _I'm done · hidden tests ran silently in your browser_");
  });

  it('leaves out what a report saved without the cloud by an earlier version does not have', () => {
    const local = reportToMarkdown(LOCAL_REPORT_A, LINES_A);
    expect(headings(local)).toEqual([
      'Scores', 'Your solutions', 'Say it better · English coaching (not scored)', 'Phrases you asked for',
      'Checklist', 'Where the AI ran', 'Next time', 'Your self-assessment', 'Transcript',
    ]);
    expect(headings(reportToMarkdown({ ...LOCAL_REPORT_A, nextTime: ' ' }, LINES_A))).not.toContain('Next time');
    expect(local).not.toContain('Short on-device report');
    expect(local).toContain('| Communicate | 3 / 4 | You spoke in most minutes of the session. |  |');
    expect(local).toContain('- In the cloud: 1 call · avg 3.0s');
  });

  it('marks uncovered items and reports that no version was saved', () => {
    const bare = reportToMarkdown({
      ...CLOUD_REPORT_A,
      solutions: [],
      followUps: [],
      checklist: CLOUD_REPORT_A.checklist.map((row) => (row.item === 'followUp' ? { ...row, state: null } : row)),
    }, []);
    expect(bare).toContain('- [ ] Follow-up discussed: not covered');
    expect(bare).toContain('No version was saved');
    expect(headings(bare)).not.toContain('Transcript');
  });

  it('keeps table cells and code fences intact whatever the text contains', () => {
    const [first] = CLOUD_REPORT_A.solutions;
    const tricky = reportToMarkdown({
      ...CLOUD_REPORT_A,
      scores: CLOUD_REPORT_A.scores.map((s) => (s.dimension === 'code' ? { ...s, evidence: 'Used a | b\nacross two lines.' } : s)),
      solutions: [{ ...first!, code: 'x = """\n```\n"""' }],
    }, LINES_A);
    expect(tricky).toContain('| Code | 4 / 4 | Used a \\| b across two lines. | 07:40 |');
    expect(tricky).toContain('````python\nx = """\n```\n"""\n````');
  });
});
