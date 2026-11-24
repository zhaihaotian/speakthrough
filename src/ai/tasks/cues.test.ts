import { describe, expect, it } from 'vitest';
import {
  asksForSlower, asksForTime, asksHowToSay, asksToRepeat, fillerShare, hasEdgeCue, isSmallTalk, probablyDone, questionCue,
  saysDone, saysStartCoding, saysStuck, soundsLikeApproach, soundsLikeTracing,
} from './cues';

const all = (fn: (u: string) => boolean, yes: string[], no: string[]): void => {
  for (const u of yes) expect(fn(u), `should match: ${u}`).toBe(true);
  for (const u of no) expect(fn(u), `should not match: ${u}`).toBe(false);
};

describe('certain cues (used by the prefilter)', () => {
  it('saysDone: an explicit announcement at the end of the utterance', () => {
    all(saysDone, [
      "I think I'm done.", "I'm done", 'im done', 'i am done', 'Okay, I think I am finished.', "ok so i think i'm done now",
      "Okay, I think this version is O(n), because we only go one time. I'm done.", "I'll only move left forward, never back. I'm done.",
      "i'm done with the code", "I've finished", 'I think I finished.', 'yeah i finished it', 'i think i am done coding', "alright i'm all done",
      'okay i think this version is o of n because we only go one time i am done',
    ], [
      "I'm not done yet", "I'm almost done", "am I done?", "I'm done?", "when I'm done with the loop I return best", "once i'm done",
      "I'm done with the first part, now the second", "after the loop finishes we are done iterating", 'the loop is done', 'I think it works',
      "if i'm done", "let me check before i say i'm finished with this part", 'done is better than perfect', '',
      "I'm done with the brute force, now let me optimize", "so when the loop is finished i'm done", 'then I am done iterating',
      'I think we are done here right', "after the last character I'm done", 'I finished the loop, now the return',
    ]);
  });

  it('asksToRepeat: only a request to the interviewer, never the word "repeat" about characters', () => {
    all(asksToRepeat, [
      'Could you repeat that?', 'sorry could you repeat the question please', 'can you repeat', 'Can you say that again?', 'say that again please',
      "Sorry, I didn't catch that", 'pardon', 'sorry what was that', 'could you repeat the last part', 'repeat that please', 'one more time please',
    ], [
      'when I see a repeat I move the left edge', 'can you repeat characters in the string', 'no repeating characters', 'the characters can repeat',
      'I will repeat this until the end', 'could you repeat that more slowly', 'so I say that again in the loop',
      'could you repeat what the function should return', "i didn't get it to work", "I didn't get that right at first",
    ]);
  });

  it('asksForSlower: about the speech, not about a slower algorithm', () => {
    all(asksForSlower, [
      'Sorry, could you say that more slowly?', 'can you speak a little slower please', 'could you slow down', 'more slowly please', 'slower please',
      "you're speaking too fast", 'that was a bit too fast', 'could you repeat that more slowly', 'please speak slowly',
    ], [
      'the brute force would be slower', 'this is slower than the hash map', 'can you accept a slower solution first', 'it is too slow for large inputs',
      'my code runs slowly', 'the window moves slowly to the right',
    ]);
  });

  it('asksForTime: time left in the interview, not running time', () => {
    all(asksForTime, [
      'How much time do I have?', 'how much time do we have left', 'how much time is left', 'how much time left', 'how many minutes are left',
      'how long do we have', 'how are we doing on time', 'how much time',
    ], [
      'how much time would this take', 'how much time does the brute force need', 'the time complexity is O(n)', 'how many times do I loop',
      'I have time to optimize', 'how long is the string', 'how long do we have to wait for the next character of the stream',
    ]);
  });

  it('asksHowToSay', () => {
    all(asksHowToSay, [
      'How do you say this in English?', 'how do you say in english when two things are next to each other', 'how to say the thing that holds key and value',
      "what's the word for going through every element", 'what is the english word for this', 'how can I say that the pointer goes out',
    ], [
      'how do you want me to handle empty input', 'I say that it is O(n)', 'how do I return it', 'what is the word count',
      'how do you call this function with two arguments',
    ]);
  });
});

describe('questionCue', () => {
  it("'direct' for questions put to the interviewer", () => {
    for (const u of [
      'Can the string be empty? And is it case-sensitive?', 'should i return the substring or only the length', 'does the string only have lowercase letters',
      'For the stream, can I assume the characters are ASCII?', 'do I need to handle uppercase', 'what is the maximum length', 'how long can the string be',
      'Unicode characters too?', 'so is it okay to use extra memory', 'um can the input be empty', 'what if it is empty, should I return zero',
    ]) expect(questionCue(u), u).toBe('direct');
  });

  it("'self' for questions the candidate asks themself", () => {
    for (const u of [
      'Hmm… what if every character is the same?', 'hmm what if every character is the same', 'I wonder if I need to handle spaces?',
      'let me think, what happens at the end?', 'what if the string is empty', 'i wonder if i need to handle spaces',
    ]) expect(questionCue(u), u).toBe('self');
  });

  it("'none' for statements, including ones with question-like words inside", () => {
    for (const u of [
      'Okay, so I need the longest stretch of the string where no character shows up twice', 'I will use a hash map to remember the place of every char.',
      'Let me trace "abba". At the second b, left moves to 2. At the last a, its last index is 0, which is before left, so left stays. Best is 2. Good.',
      'when I see a repeat, I move the left edge', 'what I do is keep a window', 'so I can use a set here', 'the answer is the length', "I think I'm done.",
      'that is how many we have', 'so what happens is the left edge moves', '',
    ]) expect(questionCue(u), u).toBe('none');
  });

  it('"like" and "what will": the evidence questions are direct, thinking aloud with the same words is not (review M2)', () => {
    for (const u of [
      'Like how many consent will it have', 'coins is like how many coins will it have', 'like what size can it be',
      'Okay so there are most 12 coin values and what will be the like maximum of the amount', 'what will the amount be',
      'what will happen if the amount is zero',
    ]) expect(questionCue(u), u).toBe('direct');
    for (const u of [
      'so dp of i is like what is the smallest number of coins that make i',
      'what will happen is dp of i becomes the min of the two',
      'so the loop goes over the coins and like what is left is i minus value',
      'it is kind of like how many ways but we want the minimum',
      'what happens is the inner loop tries every coin', 'what we do is take the min',
    ]) expect(questionCue(u), u).toBe('none');
  });
});

describe('softer cues (used by the rule and the guards)', () => {
  it('probablyDone', () => {
    all(probablyDone, ['okay that should be it', "I think that's it.", "that's all", 'the code is finished', "that's my solution"], ['is that it?', "that's it for the first loop and then", 'I think it works']);
  });

  it('saysStuck', () => {
    all(saysStuck, [
      "I'm stuck", 'i am stuck can you give me a hint', 'i have no idea how to make it faster', "I don't know how to continue", 'could I get a hint',
      "I'm not sure how to move the left side when I see a repeat.", "I can't figure out the update", 'I need a hint',
    ], ['the pointer is stuck at zero', 'I know how to do it', 'I am sure about this', 'I needed one hint', 'no hints so far']);
  });

  it('saysStartCoding', () => {
    all(saysStartCoding, [
      'let me start coding now', 'Let me code the brute force first, then improve it.', "I'll start writing the code", 'can i start to write the code',
      'I will implement it now', "i'm going to code it up", "let's jump into the code",
    ], ['the code starts at zero', 'I wrote this already', 'I think coding interviews are hard', 'I start from the left']);
  });

  it('soundsLikeTracing', () => {
    all(soundsLikeTracing, [
      'Let me trace "abba".', 'At the second b, left moves to 2.', 'let me walk through the example', "I'll do a dry run", 'it returns 3',
      'for the input a b c a we get three',
    ], ['let me walk you through my approach', 'I will use a hash map', 'Let me run the examples. Both pass, and the empty string gives 0.', "I think I'm done."]);
  });

  it('soundsLikeApproach, hasEdgeCue, isSmallTalk', () => {
    all(soundsLikeApproach, [
      'I think a sliding window works.', 'The simplest way is to try every starting point', 'I will use a hash map', 'we can use two pointers',
      "I'd keep a count for each character", 'my idea is to sort first', 'i would use two loops',
    ], ['Can the string be empty?', "I think I'm done.", 'At the second b, left moves to 2.', 'okay thank you']);
    all(hasEdgeCue, ['Like in "abba".', 'what about the empty string', 'an edge case is one character', 'for example all the same'], ['the left edge only moves forward', 'I keep the last index']);
    all(isSmallTalk, ['okay thank you', 'hi nice to meet you', 'Okay.', 'sure', 'sounds good thanks', 'got it'], ['okay so I need the longest stretch', 'thanks to the set this is fast', 'yes it is O(n)']);
  });

  it('fillerShare', () => {
    expect(fillerShare('um uh hmm so uh')).toBe(1);
    expect(fillerShare('um I think a window works here')).toBeLessThan(0.3);
    expect(fillerShare('')).toBe(0);
  });
});
