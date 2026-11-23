import { describe, expect, it } from 'vitest';
import type { TaskIO } from '@/contracts';
import { REPHRASE_BUDGET_MS, acceptableRewording } from './effects';
import { answered, defer } from './testkit/fakes';
import { setup } from './testkit/harness';

describe('carrying out a decision: the interviewer line', () => {
  it('rewords a reply on-device and keeps the real source and latency', async () => {
    const h = setup();
    await h.start();
    h.policy.on('utterance', { move: 'goAhead', say: 'Sounds good. Go ahead and code it.', rephrase: 'reply' });
    h.ai.on('interviewerReply', () => answered({ text: 'Sounds good to me. Go ahead.' }, { source: 'on_device', latencyMs: 480 }));

    await h.hear('I will use a sliding window.');

    expect(h.ai.callsOf('interviewerReply')[0]?.input).toMatchObject({
      move: 'goAhead', canonical: 'Sounds good. Go ahead and code it.', strictness: 'strict',
      recent: [{ who: 'you', text: 'I will use a sliding window.' }],
    });
    expect(h.view().lines.at(-1)).toMatchObject({
      who: 'interviewer', text: 'Sounds good to me. Go ahead.', source: 'on_device', latencyMs: 480, hintLevel: null,
    });
    expect(h.speaker.texts()).toEqual(['Sounds good to me. Go ahead.']);
  });

  it('never rewords a line whose exact words matter', async () => {
    const h = setup();
    h.policy.on('start', { move: 'opening', say: 'We have 45 minutes.', rephrase: 'none' });
    await h.start();
    expect(h.ai.tasks()).not.toContain('interviewerReply');
    expect(h.view().lines[0]).toMatchObject({ text: 'We have 45 minutes.', source: 'bank', latencyMs: null });
  });

  it('falls back to the canonical line when the rewording takes longer than the budget', async () => {
    const h = setup();
    await h.start();
    h.policy.on('utterance', { move: 'pushOptimize', say: 'That works. Can you do better?', rephrase: 'reply' });
    const slow = defer<TaskIO['interviewerReply']['out']>();
    h.ai.on('interviewerReply', () => slow.promise);

    h.speech.final('Try every start.');
    await h.settle();
    expect(h.view().mic).toBe('thinking');
    expect(h.interviewerLines()).toHaveLength(0);

    await h.clock.advance(REPHRASE_BUDGET_MS - 1);
    expect(h.interviewerLines()).toHaveLength(0);
    await h.clock.advance(1);

    expect(h.view().lines.at(-1)).toMatchObject({ text: 'That works. Can you do better?', source: 'bank', latencyMs: null });
    expect(h.ai.callsOf('interviewerReply')[0]?.opts?.signal?.aborted).toBe(true);
    expect(h.view().mic).not.toBe('thinking');

    // A late answer changes nothing.
    slow.resolve({ text: 'Too late.' });
    await h.settle();
    expect(h.interviewerLines()).toEqual(['That works. Can you do better?']);
  });

  it('uses the canonical line when the model fails, returns nothing, or says the forbidden word', async () => {
    const h = setup();
    await h.start();
    h.policy.on('utterance', { move: 'askWalkthrough', say: 'Can you walk me through that?', rephrase: 'reply' });
    const replies: (() => TaskIO['interviewerReply']['out'])[] = [
      () => { throw new Error('model crashed'); },
      () => ({ text: '   ' }),
      () => ({ text: "That's wrong. Walk me through it." }),
    ];
    let n = 0;
    h.ai.on('interviewerReply', () => (replies[n++] ?? (() => ({ text: 'x' })))());

    await h.hear('one');
    await h.hear('two');
    await h.hear('three');

    expect(h.interviewerLines()).toEqual(Array(3).fill('Can you walk me through that?'));
    expect(h.view().lines.filter((l) => l.who === 'interviewer').every((l) => l.source === 'bank')).toBe(true);
  });

  it('shows a rule that hands the line back as a bank line, not as AI', async () => {
    const h = setup();
    await h.start();
    h.policy.on('utterance', { move: 'ack', say: 'Okay.', rephrase: 'reply' });
    h.ai.on('interviewerReply', (input) => answered({ text: input.canonical }, { source: 'rule', latencyMs: 1 }));
    await h.hear('thanks');
    expect(h.view().lines.at(-1)).toMatchObject({ text: 'Okay.', source: 'bank', latencyMs: null });
  });

  it('fits a hint to the candidate with pickHint and records the rung', async () => {
    const h = setup();
    await h.start();
    h.actions.setCode('def longest_run(s):\n    left = 0\n');
    h.policy.state = { ...h.policy.state, checklist: { hintsUsed: 1, stuckSec: 90 } };
    h.policy.on('utterance', {
      move: 'hint', say: 'What has to happen to the window?', rephrase: 'hint', hintLevel: 2, tag: 'stuck',
    });
    h.ai.on('pickHint', () => answered({ text: 'When you see a repeat, what has to happen to your window?' }, { latencyMs: 610 }));

    await h.hear("I'm not sure how to move the left side.");

    expect(h.ai.callsOf('pickHint')[0]?.input).toMatchObject({
      level: 2, rung: 'What has to happen to the window?', code: 'def longest_run(s):\n    left = 0',
    });
    expect(h.view().lines.at(-1)).toMatchObject({
      who: 'interviewer', hintLevel: 2, source: 'on_device', latencyMs: 610,
      text: 'When you see a repeat, what has to happen to your window?',
    });
    expect(h.view().hints).toEqual({
      used: 1, max: 5, lastText: 'When you see a repeat, what has to happen to your window?',
    });
  });

  it('accepts only safe rewordings', () => {
    expect(acceptableRewording('Sure, go ahead.', 'Sounds good. Go ahead and code it.')).toBe(true);
    expect(acceptableRewording('', 'Okay.')).toBe(false);
    expect(acceptableRewording('That is wrong.', 'Can you walk me through it?')).toBe(false);
    expect(acceptableRewording('x'.repeat(200), 'Okay.')).toBe(false);
  });
});

describe('carrying out a decision: checklist, notes and moves', () => {
  it('applies checks, adds the note as a system line and tracks the last move', async () => {
    const h = setup({ debug: true });
    await h.start();
    h.policy.on('utterance', {
      move: 'answer', tag: 'question', note: 'A note for the transcript',
      checks: [{ item: 'clarify', state: { at: 65, by: 'candidate', detail: 'you asked' } }],
    });
    await h.hear('Can it be empty?');

    expect(h.view().debug.checklist.clarify).toEqual({ at: 65, by: 'candidate', detail: 'you asked' });
    expect(h.view().debug.lastMove).toBe('answer');
    expect(h.systemLines()).toEqual(['A note for the transcript']);

    // A silent clock tick does not wipe the move from the demo panel, a silent utterance does.
    await h.clock.advance(2000);
    expect(h.view().debug.lastMove).toBe('answer');
    h.policy.on('utterance', { tag: 'thinking aloud' });
    await h.hear('hmm');
    expect(h.view().debug.lastMove).toBe('silent');
  });

  it('follows the policy for hint counts and stuck time', async () => {
    const h = setup();
    await h.start();
    h.policy.state = { ...h.policy.state, checklist: { hintsUsed: 2, stuckSec: 120 } };
    await h.hear('anything');
    expect(h.view().hints.used).toBe(2);
    expect(h.view().debug.checklist).toMatchObject({ hintsUsed: 2, stuckSec: 120 });
  });

  it('does not create a new view for a tick that changes nothing', async () => {
    const h = setup();
    await h.start();
    await h.clock.advance(1000);
    const debug = h.view().debug;
    const hints = h.view().hints;
    await h.clock.advance(3000);
    expect(h.view().debug).toBe(debug);
    expect(h.view().hints).toBe(hints);
  });

  it('marks a check-in after silence with a system line and a quiet coach card', async () => {
    const h = setup();
    await h.start();
    h.policy.on('tick', { move: 'checkIn', say: "Want to talk me through where you're stuck?" }, { once: true });
    await h.clock.advance(1000);

    expect(h.transcript()).toEqual([
      'system: No talking or typing for 90 seconds',
      "interviewer: Want to talk me through where you're stuck?",
    ]);
    expect(h.view().tips).toMatchObject([
      { kind: 'tip', said: '(90 seconds of silence)', better: 'Let me think about this for a moment.', source: 'rule' },
    ]);
  });
});

describe('carrying out a decision: effects', () => {
  it('answers a clarifying question from the hidden facts and speaks the answer', async () => {
    const h = setup();
    await h.start();
    h.ai.on('classifyUtterance', () => ({ category: 'question', also: [], time: null, space: null, edgeIds: ['empty'] }));
    h.policy.on('utterance', { move: 'answer', effects: ['answerQuestion'], tag: 'question' });
    h.ai.on('answerClarification', () => answered({ answer: 'Yes, it can be empty. Return 0.' }, { latencyMs: 700 }));
    await h.clock.advance(65_000);

    await h.hear('Can the string be empty?');

    expect(h.ai.callsOf('answerClarification')[0]?.input).toEqual({
      question: 'Can the string be empty?',
      recent: [],
      statement: h.deps.problem.statement,
      examples: ['"abcbdea" → 5', '"zzzz" → 1'],
      facts: [
        { fact: 'The string can be empty. Return 0 for an empty string.', keywords: ['empty'] },
        { fact: 'It is case-sensitive.', keywords: ['case'] },
      ],
      // The approach names and their technique keywords: never confirmed, denied or named.
      avoid: ['brute force', 'every start', 'sliding window'],
      secLeft: 45 * 60 - 65,
    });
    expect(h.view().lines.at(-1)).toMatchObject({
      who: 'interviewer', text: 'Yes, it can be empty. Return 0.', source: 'on_device', latencyMs: 700, t: 65,
    });
    expect(h.speaker.texts()).toEqual(['Yes, it can be empty. Return 0.']);
  });

  it('has no time limit to report in practice mode, and a safe line when the model has no answer', async () => {
    const h = setup({ style: { format: 'practice' } });
    await h.start();
    h.policy.on('utterance', { move: 'answer', effects: ['answerQuestion'] });
    h.ai.on('answerClarification', () => { throw new Error('no model'); });
    await h.hear('How large can it be?');

    expect(h.view().totalSec).toBeNull();
    expect(h.ai.callsOf('answerClarification')[0]?.input.secLeft).toBeNull();
    expect(h.view().lines.at(-1)).toMatchObject({ text: "That's up to you. Tell me what you'd assume.", source: 'bank' });
  });

  it('picks a follow-up among the candidates, speaks lead-in + question, then tells the policy', async () => {
    const h = setup();
    await h.start();
    h.policy.on('doneButton', {
      move: 'followUp', say: 'Nice.', effects: ['pickFollowUp'], followUp: { candidates: [0, 2], verbalOnly: false },
    });
    h.ai.on('pickFollowUp', () => answered({ index: 2 }, { latencyMs: 300 }));

    h.actions.done();
    await h.settle();

    expect(h.ai.callsOf('pickFollowUp')[0]?.input.followUps).toEqual([
      { index: 0, kind: 'variant', ask: 'What if each character may appear at most twice?' },
      { index: 2, kind: 'testing', ask: 'Which test cases would you write?' },
    ]);
    expect(h.view().lines.at(-1)).toMatchObject({
      who: 'interviewer', text: 'Nice. Which test cases would you write?', source: 'on_device', latencyMs: 300,
    });
    expect(h.speaker.texts()).toEqual(['Nice. Which test cases would you write?']);
    expect(h.policy.events.at(-1)).toMatchObject({ kind: 'followUpAsked', index: 2 });
  });

  it('asks the first candidate when the pick fails or is not one of the candidates', async () => {
    const h = setup();
    await h.start();
    h.policy.on('doneButton', {
      move: 'followUp', effects: ['pickFollowUp'], followUp: { candidates: [1, 2], verbalOnly: true },
    });
    h.ai.on('pickFollowUp', () => ({ index: 0 }));

    h.actions.done();
    await h.settle();

    expect(h.view().lines.at(-1)).toMatchObject({
      text: 'What if the string came in as a stream? No need to code it, just talk me through it.', source: 'bank',
    });
    expect(h.policy.events.at(-1)).toMatchObject({ kind: 'followUpAsked', index: 1 });
  });

  it('skips the model when there is only one candidate, and does nothing without any', async () => {
    const h = setup();
    await h.start();
    h.policy.on('doneButton', { move: 'followUp', effects: ['pickFollowUp'], followUp: { candidates: [9], verbalOnly: false } }, { once: true });
    h.actions.done();
    await h.settle();
    expect(h.policy.count('followUpAsked')).toBe(0);

    h.policy.on('doneButton', { move: 'followUp', effects: ['pickFollowUp'], followUp: { candidates: [1], verbalOnly: false } });
    h.actions.done();
    await h.settle();
    expect(h.ai.tasks()).not.toContain('pickFollowUp');
    expect(h.policy.events.at(-1)).toMatchObject({ kind: 'followUpAsked', index: 1 });
  });

  it('model output of the wrong shape never costs the interviewer its line', async () => {
    const h = setup();
    await h.start();
    const bad = <T>(value: unknown) => value as T;
    h.ai.on('classifyUtterance', () => ({ category: 'approach', also: [], time: null, space: null, edgeIds: [] }));
    h.ai.on('classifyApproach', () => bad({ id: 7, quality: 'brilliant' }));
    h.ai.on('answerClarification', () => bad({ answer: 42 }));
    h.ai.on('interviewerReply', () => bad({ words: 'no text field' }));
    h.ai.on('pickFollowUp', () => bad({ index: '2' }));
    h.policy.on('utterance', { move: 'answer', say: 'Okay.', rephrase: 'reply', effects: ['answerQuestion'] });
    h.policy.on('doneButton', { move: 'followUp', effects: ['pickFollowUp'], followUp: { candidates: [1, 2], verbalOnly: false } });

    await h.hear('Maybe a sliding window?');
    h.actions.done();
    await h.settle();

    expect(h.policy.utterances()[0]?.approach).toEqual({ id: null, quality: 'unclear' });
    expect(h.view().lines.filter((l) => l.who === 'interviewer').map((l) => [l.text, l.source])).toEqual([
      ['Okay.', 'bank'],
      ["That's up to you. Tell me what you'd assume.", 'bank'],
      ['What if the string came in as a stream?', 'bank'],
    ]);
    expect(h.policy.events.at(-1)).toMatchObject({ kind: 'followUpAsked', index: 1 });
  });

  it('replays the last interviewer line more slowly on a "repeat" move', async () => {
    const h = setup();
    h.policy.on('start', { move: 'opening', say: 'Here is the problem.' });
    await h.start();
    h.policy.on('utterance', { move: 'repeat', replayRate: 0.8, tag: 'repeat request' });

    await h.hear('Sorry, could you say that more slowly?');

    expect(h.systemLines()).toEqual(['Replaying at 0.8× speed']);
    expect(h.speaker.spoken.at(-1)).toEqual({ text: 'Here is the problem.', opts: { rate: 0.8 } });
    expect(h.interviewerLines()).toEqual(['Here is the problem.']);
  });

  it('says the closing line before it ends the interview', async () => {
    const h = setup();
    await h.start();
    h.speaker.auto = false;
    h.policy.on('utterance', { move: 'ack', say: 'Thanks for your time. Your report is next.', effects: ['finish'] });

    await h.hear('No questions.');
    expect(h.view().status).toBe('live');
    expect(h.speaker.playing).toBe(true);

    h.speaker.finish();
    await h.settle();
    expect(h.view().status).toBe('finishing');
    expect(h.view().report.state).toBe('confirm');
  });

  it('keeps the self-assessment for the report', async () => {
    const h = setup();
    await h.start();
    h.policy.state = { ...h.policy.state, pending: 'selfAssess' };
    h.policy.on('utterance', { move: 'wrapUp', say: 'Thanks. Any questions for me?', tag: 'self-assessment' });
    await h.hear('I think it went well.');
    h.policy.state = { ...h.policy.state, pending: 'questions' };
    h.policy.on('utterance', { move: 'ack', effects: ['finish'] });
    await h.hear('No, thank you.');

    expect(h.view().report.payload?.selfAssessment).toBe('I think it went well.');
  });
});
