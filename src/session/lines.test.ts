import { describe, expect, it } from 'vitest';
import * as lines from './lines';

describe('canonical wording (docs/walkthrough.html and the brief)', () => {
  it('opens with the length, the problem and the invitation', () => {
    const spoken = 'given a string, find the length of the longest substring with no repeating characters.';
    expect(lines.openingLine(spoken, 45 * 60)).toBe(
      "Hi, thanks for joining. We have 45 minutes. Here's the problem: given a string, find the length of the longest "
      + 'substring with no repeating characters. Feel free to ask questions, and think out loud as you go.',
    );
    expect(lines.openingLine(spoken, 40 * 60)).toContain('We have 40 minutes.');
    expect(lines.openingLine(spoken, null)).toBe(
      "Hi, thanks for joining. Here's the problem: given a string, find the length of the longest substring with no "
      + 'repeating characters. Feel free to ask questions, and think out loud as you go.',
    );
  });

  it('ends the problem with exactly one full stop, whatever the bank wrote', () => {
    expect(lines.openingLine('reverse a linked list', null)).toContain("Here's the problem: reverse a linked list. Feel free");
    expect(lines.openingLine('  is it a palindrome?  ', null)).toContain("Here's the problem: is it a palindrome? Feel free");
    expect(lines.openingLine('  ', 2700)).toBe(
      'Hi, thanks for joining. We have 45 minutes. The problem is on your screen. Feel free to ask questions, and think out loud as you go.',
    );
  });

  it.each([
    [lines.goAheadLine(), 'Sounds good. Go ahead and code it.'],
    [lines.goAheadSureLine(), 'Sure, go ahead.'],
    [lines.askApproachFirstLine(), 'Before you code, can you walk me through your approach?'],
    [lines.pushOptimizeLine(), 'That works. Can you do better?'],
    [lines.askWalkthroughIdeaLine(), 'Can you walk me through that with the example?'],
    [lines.askWalkthroughCodeLine(), 'Can you walk me through it with an example?'],
    [lines.checkInLine(), "Want to talk me through where you're stuck?"],
    [lines.hintOnTrackLine(), "You're on the right track."],
    [lines.scopeCutLine(), "Let's get something working first, maybe the simpler approach."],
    [lines.askFailingInputLine('"abba"'), 'Let\'s try one input. What does your code return for "abba"?'],
    [lines.pushSlowLine('100,000 characters'), "It's correct. With up to 100,000 characters, how long would this take? Can you do better?"],
    [lines.askComplexityLine('space', true), 'Good. And the space complexity?'],
    [lines.challengeComplexityLine('time'), 'Are you sure about the time complexity? Walk me through how you got that.'],
    [lines.ackFollowUpLine(), "Good. That's enough, you don't have to code it."],
    [lines.timeWarningLine(600), 'We have about 10 minutes left.'],
    [lines.timeAnswerLine(1200), 'We have about 20 minutes left.'],
    [lines.selfAssessLine('finished'), "That's all I had. How do you think it went?"],
    [lines.selfAssessLine('endPressed'), "Okay, let's stop here. How do you think it went?"],
    [lines.wrapUpLine(), 'Thanks. Do you have any questions for me before we wrap up?'],
    [lines.closingLine(), 'Thanks for your time. Your report is next.'],
    [lines.doneNote(), "I'm done · hidden tests ran silently in your browser"],
    [lines.askOtherCasesLine(), "Any other cases you'd test?"],
    [lines.noCodeYetLine(), "I don't see any code yet. Take your time."],
  ])('%s', (actual, expected) => {
    expect(actual).toBe(expected);
  });
});

describe('variants', () => {
  it('asks only for the missing part of the complexity', () => {
    expect(lines.askComplexityLine('both', false)).toBe('What would be the time and space complexity?');
    expect(lines.askComplexityLine('time', false)).toBe('And the time complexity?');
    expect(lines.askComplexityLine('both', true)).toBe("Good. What's the time and space complexity?");
    expect(lines.askComplexityLine('time', true)).toBe('Good. And the time complexity?');
  });

  it('names the wasted work on a second push when the notes have it', () => {
    expect(lines.pushAgainLine('You sort everything first. Do you need the order?')).toBe('That works too. You sort everything first. Do you need the order?');
    expect(lines.pushAgainLine(null)).toBe('That works too. Is there a way to do less work?');
    expect(lines.pushStillSlowLine('You rescan the window')).toBe("It's still slow on a large input. You rescan the window.");
    expect(lines.pushNotOptimalLine('space', 'ignored when space is the issue')).toContain('How much extra space');
    expect(lines.pushNotOptimalLine('time', null)).toBe('It works. Can you do better on the running time?');
    expect(lines.pushNotOptimalLine(null, null)).toBe('It works. Can you do better?');
    expect(lines.pushSlowLine('  ')).toBe("It's correct. How long would this take on a very large input? Can you do better?");
  });

  it('points at a failing input more directly each time, always naming it', () => {
    expect(lines.pointAtBugLine('"abba"', '2')).toBe('Take a look at "abba". I\'d expect 2 there. What does your code do?');
    expect(lines.pointAtBugAgainLine('"abba"', '2', '3')).toBe('For "abba", your code returns 3 and I\'d expect 2. Can you trace that input line by line?');
    expect(lines.pointAtBugAgainLine('"abba"', '2', null)).toBe('For "abba", I\'d still expect 2. Can you trace that input line by line?');
    expect(lines.stillFailingLine('"abba"')).toContain('"abba"');
    expect(lines.someInputFailsLine(false)).not.toBe(lines.someInputFailsLine(true));
  });

  it('reads out an error only when there is one to read', () => {
    expect(lines.doesNotRunLine(null)).toBe("I don't think this runs as written. Can you check it?");
    expect(lines.doesNotRunLine('NameError: name "x" is not defined')).toBe('I don\'t think this runs as written. Here\'s the error: NameError: name "x" is not defined.');
    const again = [lines.stillDoesNotRunLine('E', 0), lines.stillDoesNotRunLine('E', 1), lines.stillDoesNotRunLine(null, 0), lines.stillDoesNotRunLine(null, 1)];
    expect(new Set(again).size).toBe(4);
  });

  it('tells the time, or that there is no limit', () => {
    expect(lines.timeAnswerLine(null)).toBe("There's no time limit in practice mode. Take your time.");
    expect(lines.timeAnswerLine(0)).toBe("We're out of time.");
    expect(lines.timeWarningLine(30)).toBe('We have less than a minute left.');
    expect(lines.selfAssessLine('timeUp')).toBe("We're out of time, so let's stop here. How do you think it went?");
  });

  it('leads into a follow-up, saying when it is talk only', () => {
    expect(lines.followUpLeadIn('Right', false)).toBe('Right.');
    expect(lines.followUpLeadIn("Nice, that's clean.", false)).toBe("Nice, that's clean.");
    expect(lines.followUpLeadIn('Good.', true)).toBe("Good. We're short on time, so just talk me through this one. No need to code it.");
  });

  it('writes big-O for the checklist card', () => {
    expect(lines.prettyBigO('O(n^2)')).toBe('O(n²)');
    expect(lines.prettyBigO('O(n^3)')).toBe('O(n³)');
    expect(lines.prettyBigO('O(n log n)')).toBe('O(n log n)');
  });
});

describe('house rules', () => {
  const everyLine: string[] = [
    lines.openingLine('find the thing.', 2700), lines.goAheadLine(), lines.goAheadSureLine(), lines.askApproachFirstLine(),
    lines.askComplexityLine('both', false), lines.askComplexityLine('time', false), lines.askComplexityLine('space', false),
    lines.askComplexityLine('both', true), lines.askComplexityLine('time', true), lines.askComplexityLine('space', true),
    lines.challengeComplexityLine('time'), lines.challengeComplexityLine('space'), lines.pushOptimizeLine(),
    lines.pushAgainLine(null), lines.takeYourTimeLine(), lines.askWalkthroughIdeaLine(), lines.checkInLine(),
    lines.hintOnTrackLine(), lines.noMoreHintsLine(), lines.noCodeYetLine(), lines.doneNote(), lines.askWalkthroughCodeLine(),
    lines.askFailingInputLine('"a"'), lines.pointAtBugLine('"a"', '1'), lines.pointAtBugAgainLine('"a"', '1', '2'),
    lines.pointAtBugAgainLine('"a"', '1', null), lines.stillFailingLine('"a"'), lines.someInputFailsLine(false),
    lines.someInputFailsLine(true), lines.doesNotRunLine(null), lines.doesNotRunLine('SyntaxError'),
    lines.stillDoesNotRunLine(null, 0), lines.stillDoesNotRunLine(null, 1), lines.stillDoesNotRunLine('SyntaxError', 0),
    lines.stillDoesNotRunLine('SyntaxError', 1), lines.pushSlowLine('a million items'), lines.pushSlowLine(''),
    lines.pushStillSlowLine(null), lines.pushNotOptimalLine('time', null), lines.pushNotOptimalLine('space', null),
    lines.pushNotOptimalLine(null, null), lines.pushNotOptimalAgainLine('time'), lines.pushNotOptimalAgainLine('space'),
    lines.pushNotOptimalAgainLine(null), lines.askOtherCasesLine(), lines.verbalOnlyClause(), lines.oneMoreFollowUpLine(),
    lines.followUpOpener('confirmed'), lines.followUpOpener('neutral'), lines.followUpOpener('pleased'),
    lines.ackFollowUpLine(), lines.leaveFollowUpLine(), lines.scopeCutLine(), lines.timeWarningLine(600),
    lines.timeAnswerLine(null), lines.timeAnswerLine(0), lines.selfAssessLine('finished'), lines.selfAssessLine('endPressed'),
    lines.selfAssessLine('timeUp'), lines.wrapUpLine(), lines.closingLine(),
  ];

  it('no line says "wrong", "incorrect" or "mistake"', () => {
    for (const line of everyLine) expect(line).not.toMatch(/wrong|incorrect|mistake/i);
  });

  it('no line asks for the brute force to be written, or even names it', () => {
    for (const line of everyLine) expect(line).not.toMatch(/brute/i);
  });

  it('every line is a finished sentence with no stray spaces', () => {
    for (const line of everyLine) {
      expect(line).toBe(line.trim());
      expect(line).not.toMatch(/ {2,}|\.\.|\?\./);
      if (line !== lines.doneNote()) expect(line).toMatch(/[.?!]$/);
    }
  });

  it('no line names a site or a company', () => {
    for (const line of everyLine) expect(line).not.toMatch(/leetcode|hackerrank|google|meta|amazon|coderpad/i);
  });
});

describe('speakable: text that comes from the notes, the review or the runner', () => {
  it('passes ordinary text through, tidied', () => {
    expect(lines.speakable('  Have you thought about\n a sliding window?  ')).toBe('Have you thought about a sliding window?');
    expect(lines.speakable('"abba"')).toBe('"abba"');
  });

  it('refuses anything that would break the house rules or cannot be said', () => {
    expect(lines.speakable('That is wrong.')).toBeNull();
    expect(lines.speakable('TypeError: Wrong number of arguments')).toBeNull();
    expect(lines.speakable('Just write the brute force first.')).toBeNull();
    expect(lines.speakable('Can you code a brute-force version?')).toBeNull();
    expect(lines.speakable('')).toBeNull();
    expect(lines.speakable('   ')).toBeNull();
    expect(lines.speakable(null)).toBeNull();
    expect(lines.speakable(undefined)).toBeNull();
    expect(lines.speakable(42 as unknown as string)).toBeNull();
    expect(lines.speakable('x'.repeat(300))).toBeNull();
    expect(lines.speakable('x'.repeat(50), 40)).toBeNull();
  });

  it('still lets a hint mention the brute force as an idea', () => {
    expect(lines.speakable('How does the brute force waste work?')).toBe('How does the brute force waste work?');
  });
});

describe('v0.3: the crash ladder never says "what does your code return"', () => {
  const v1: lines.CrashFacts = {
    input: 'coins = [2], amount = 3', expected: '-1', type: 'IndexError', line: 10,
    lineText: 'dp[i] = min(dp[i] , dp[i - value] + 1)',
  };

  it('rung 1 names the input, the exception and the line, and asks', () => {
    expect(lines.crashLine(v1, 1, false)).toBe(
      "Let's try coins = [2], amount = 3. Your code raises an IndexError on line 10 there. Can you see why?",
    );
  });

  it('rung 2 adds the line text; rung 3 stays on it; collaborative names the expected value', () => {
    expect(lines.crashLine(v1, 2, false)).toBe(
      'On coins = [2], amount = 3, line 10, `dp[i] = min(dp[i] , dp[i - value] + 1)`, raises an IndexError. What do the values look like there?',
    );
    expect(lines.crashLine(v1, 3, false)).toBe("Let's stay on coins = [2], amount = 3. Where does line 10 stop doing what you expect?");
    expect(lines.crashLine(v1, 1, true)).toBe(
      "Let's try coins = [2], amount = 3. I'd expect -1, but your code raises an IndexError on line 10 there. Can you see why?",
    );
  });

  it('a timeout and a crash outside their file are said plainly', () => {
    expect(lines.crashLine({ ...v1, type: 'Timeout' }, 1, false)).toContain("Your code doesn't finish there.");
    expect(lines.crashLine({ ...v1, type: 'KeyError', line: null, lineText: null }, 1, false)).toContain('Your code raises a KeyError there.');
  });

  it('every rung on every input is free of "return", "wrong" and fixes', () => {
    for (const rung of [1, 2, 3] as const) {
      for (const withExpected of [false, true]) {
        const line = lines.crashLine(v1, rung, withExpected);
        expect(line).not.toMatch(/what does your code return|wrong|amount \+ 1/i);
        expect(line.trim().endsWith('?')).toBe(true);
      }
    }
  });

  it('progress first after a fix', () => {
    expect(lines.progressLine(11, 15)).toBe('Most tests pass now, 11 of 15.');
    expect(lines.progressLine(3, 15)).toBe('More tests pass now, 3 of 15.');
    expect(lines.withArticle('IndexError')).toBe('an IndexError');
    expect(lines.withArticle('ValueError')).toBe('a ValueError');
  });
});
