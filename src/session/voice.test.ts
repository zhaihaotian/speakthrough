import { describe, expect, it } from 'vitest';
import { QUIET_MS } from './core';
import { setup } from './testkit/harness';
import { BARGE_IN_NOTE, ECHO_NOTE, wordsInSharedRuns } from './voice';

describe('voice and microphone', () => {
  it('without headphones, pauses the microphone around playback so it never hears the interviewer', async () => {
    const h = setup({ headphones: false });
    h.speaker.auto = false;
    h.policy.on('start', { move: 'opening', say: 'Here is the problem.' });
    await h.start();

    expect(h.speech.log).toEqual(['start', 'pause:tts']);
    expect(h.speech.held).toEqual(['tts']);
    expect(h.view().mic).toBe('speaking');

    h.speaker.finish();
    await h.settle();
    expect(h.speech.log).toEqual(['start', 'pause:tts', 'resume:tts']);
    expect(h.speech.held).toEqual([]);
    expect(h.view().mic).toBe('listening');

    // Something heard while it is paused does not cut the interviewer off.
    h.policy.on('utterance', { move: 'ack', say: 'Okay.' });
    await h.hear('hello');
    h.speech.speechStart();
    expect(h.speaker.playing).toBe(true);
    expect(h.speaker.stops).toBe(0);
  });

  it('with headphones, leaves the microphone open and lets the candidate cut a line off by really talking', async () => {
    const h = setup({ headphones: true });
    h.policy.on('start', { move: 'opening', say: 'Here is a long problem statement.' });
    h.policy.on('doneButton', { move: 'askWalkthrough', say: 'Can you walk me through it with an example?' });
    h.policy.on('utterance', { tag: 'question' });
    await h.start();
    h.speaker.auto = false;
    h.actions.done();
    await h.settle();

    expect(h.speech.log).toEqual(['start']);
    expect(h.view().mic).toBe('speaking');

    h.speech.speechStart();
    h.speech.interim('Sorry can it');
    await h.settle();
    expect(h.speaker.stops).toBe(1);
    expect(h.speaker.playing).toBe(false);
    expect(h.view().mic).toBe('listening');
    // They are told why the voice stopped and how to hear the line again.
    expect(h.systemLines()).toContain(BARGE_IN_NOTE);

    // What the candidate said while cutting in is handled next, in order.
    await h.hear('Sorry, can it be empty?');
    expect(h.policy.kinds()).toEqual(['start', 'doneButton', 'utterance']);
    expect(h.speech.log).not.toContain('pause:tts');
  });

  it('a cough or a filler does not cut the interviewer off: barge-in needs a few words', async () => {
    const h = setup({ headphones: true });
    h.policy.on('start', { move: 'opening', say: 'Opening.' });
    h.policy.on('doneButton', { move: 'askWalkthrough', say: 'Can you walk me through it with an example?' });
    await h.start();
    h.speaker.auto = false;
    h.actions.done();
    await h.settle();

    h.speech.speechStart();
    h.speech.interim('um');
    h.speech.interim('um okay');
    await h.settle();
    expect(h.speaker.stops).toBe(0);
    expect(h.speaker.playing).toBe(true);
    expect(h.systemLines()).not.toContain(BARGE_IN_NOTE);
  });

  it('the opening is never cut off: the candidate hears the whole problem', async () => {
    const h = setup({ headphones: true });
    h.speaker.auto = false;
    h.policy.on('start', { move: 'opening', say: 'Hi, thanks for joining. Here is the problem: find the fewest coins.' });
    h.policy.on('utterance', { tag: 'question' });
    await h.start();

    h.speech.speechStart();
    h.speech.interim('wait what was that again please');
    await h.settle();
    expect(h.speaker.stops).toBe(0);
    expect(h.speaker.playing).toBe(true);

    // What they said is still heard, and handled once the opening is over.
    await h.hear('wait what was that again please');
    expect(h.transcript()).toContain('you: wait what was that again please');
  });

  it('the interviewer heard through the loudspeaker is not the candidate: no caption, no line, no cut', async () => {
    const h = setup({ headphones: true });
    h.policy.on('start', { move: 'opening', say: 'Opening.' });
    h.policy.on('doneButton', { move: 'askWalkthrough', say: 'Can you walk me through it with an example?' });
    await h.start();
    h.speaker.auto = false;
    h.actions.done();
    await h.settle();

    h.speech.speechStart();
    h.speech.interim('can you walk me through');
    await h.settle();
    expect(h.speaker.stops).toBe(0);
    expect(h.view().liveCaption).toBe('');

    await h.hear('can you walk me through it with an example');
    expect(h.transcript().some((l) => l.startsWith('you:'))).toBe(false);
    expect(h.policy.kinds()).toEqual(['start', 'doneButton']);
  });

  it('after echoes on two lines, stops trusting the headphones box: the microphone waits while the interviewer speaks', async () => {
    const h = setup({ headphones: true });
    h.policy.on('start', { move: 'opening', say: 'Here is the problem about coins and amounts.' });
    h.policy.on('doneButton', { move: 'askWalkthrough', say: 'Can you walk me through it with an example?' });
    h.policy.on('endPressed', { move: 'selfAssess', say: 'How do you think it went overall?' });
    h.speaker.auto = false;
    await h.start();

    h.speech.interim('here is the problem about coins');
    h.speaker.finish();
    await h.settle();
    expect(h.view().headphones).toBe(true);

    h.actions.done();
    await h.settle();
    h.speech.interim('walk me through it with');
    await h.settle();

    expect(h.view().headphones).toBe(false);
    expect(h.systemLines()).toContain(ECHO_NOTE);
    // The line that is playing right now is covered too.
    expect(h.speech.held).toEqual(['tts']);
    h.speaker.finish();
    await h.settle();
    expect(h.speech.held).toEqual([]);

    h.actions.end();
    await h.settle();
    expect(h.speech.held).toEqual(['tts']);
  });

  it('without headphones nothing is treated as an echo: repeating the problem back is a real line', async () => {
    const h = setup({ headphones: false });
    h.policy.on('start', { move: 'opening', say: 'Find the longest substring with no repeating characters.' });
    h.policy.on('utterance', { tag: 'thinking aloud' });
    await h.start();

    await h.hear('the longest substring with no repeating characters okay');
    expect(h.transcript()).toContain('you: the longest substring with no repeating characters okay');
  });

  it('says one line at a time: the next event waits until the current line has finished', async () => {
    const h = setup();
    h.speaker.auto = false;
    h.policy.on('start', { move: 'opening', say: 'Opening line.' });
    h.policy.on('doneButton', { move: 'askWalkthrough', say: 'Can you walk me through it?' });
    await h.start();

    h.actions.done();
    await h.settle();
    expect(h.policy.count('doneButton')).toBe(0);
    expect(h.speaker.texts()).toEqual(['Opening line.']);

    h.speaker.finish();
    await h.settle();
    expect(h.policy.count('doneButton')).toBe(1);
    expect(h.speaker.texts()).toEqual(['Opening line.', 'Can you walk me through it?']);
  });

  it('holds the clock back while the candidate is talking: their sentence reaches the policy first', async () => {
    const h = setup();
    await h.start();
    await h.clock.advance(5000);
    const ticksBefore = h.policy.count('tick');

    h.speech.speechStart();
    h.speech.interim('so if I move the');
    h.policy.on('tick', { move: 'timeWarning', say: 'We have about 10 minutes left.' }, { once: true });
    await h.clock.advance(1000);
    // Still talking: the caption keeps changing, and the policy is not asked about the time yet.
    h.speech.interim('so if I move the left pointer');
    await h.clock.advance(1000);
    expect(h.policy.count('tick')).toBe(ticksBefore);
    expect(h.interviewerLines()).toEqual([]);
    // The view's own clock keeps running.
    expect(h.view().elapsedSec).toBe(7);

    // The last words, then the recogniser's pause before it reports the finished sentence.
    h.speech.interim('so if I move the left pointer past it');
    await h.clock.advance(1000);
    h.speech.final('so if I move the left pointer past it');
    await h.settle();
    expect(h.interviewerLines()).toEqual([]);

    // 1.5 seconds after the last words the clock is let through, behind the sentence.
    await h.clock.advance(1000);
    expect(h.policy.kinds().slice(-1)).toEqual(['utterance']);
    expect(h.policy.events.at(-1)).toEqual({ kind: 'tick', at: 9 });
    expect(h.transcript()).toEqual([
      'you: so if I move the left pointer past it',
      'interviewer: We have about 10 minutes left.',
    ]);
  });

  it('a line that Run, an edit or the cloud review leads to also waits for 1.5 quiet seconds', async () => {
    const h = setup();
    await h.start();
    await h.clock.advance(5000);
    h.policy.on('run', { move: 'askWalkthrough', say: 'Can you walk me through that output?' });

    h.speech.interim('okay let me run it and');
    await h.actions.run();
    await h.settle();
    expect(h.policy.count('run')).toBe(1);
    expect(h.interviewerLines()).toEqual([]);

    h.speech.final('okay let me run it and see');
    await h.clock.advance(QUIET_MS - 250);
    expect(h.interviewerLines()).toEqual([]);
    await h.clock.advance(250);
    expect(h.interviewerLines()).toEqual(['Can you walk me through that output?']);
  });

  it('says a clock-driven line at once when nobody is talking', async () => {
    const h = setup();
    await h.start();
    await h.clock.advance(5000);
    h.policy.on('tick', { move: 'checkIn', say: 'Want to talk me through it?' }, { once: true });
    await h.clock.advance(1000);
    expect(h.interviewerLines()).toEqual(['Want to talk me through it?']);
  });

  it('does not wait forever for quiet: a caption that stopped changing no longer counts as talking', async () => {
    const h = setup();
    await h.start();
    h.speech.interim('background noise');
    h.policy.on('tick', { move: 'timeWarning', say: 'We have about 10 minutes left.' }, { once: true });
    await h.clock.advance(1000);
    expect(h.interviewerLines()).toEqual([]);
    // No final ever comes. After a few seconds without change the caption no longer counts as talking.
    await h.clock.advance(3000);
    expect(h.interviewerLines()).toEqual(['We have about 10 minutes left.']);
  });

  it('endless talking (or a television) cannot stop the clock: after a minute a tick goes through anyway', async () => {
    const h = setup();
    await h.start();
    h.policy.on('tick', { move: 'selfAssess', say: "We're out of time, so let's stop here." }, { once: true });
    for (let i = 0; i < 80; i += 1) {
      h.speech.interim(`word number ${i}`);
      await h.clock.advance(1000);
      if (i === 55) expect(h.policy.count('tick')).toBe(0);
    }
    expect(h.policy.count('tick')).toBeGreaterThan(0);
    expect(h.interviewerLines()).toEqual(["We're out of time, so let's stop here."]);
  });

  it('answers a question at once, but not while the candidate is still mid-sentence', async () => {
    const h = setup();
    await h.start();
    h.policy.on('utterance', { move: 'ack', say: 'Sure.' });

    await h.hear('Can I assume ASCII?');
    expect(h.interviewerLines()).toEqual(['Sure.']);

    h.speech.final('And one more thing');
    h.speech.interim('what about');
    await h.settle();
    expect(h.interviewerLines()).toEqual(['Sure.']);

    h.speech.final('what about empty input');
    await h.clock.advance(300);
    expect(h.interviewerLines()).toEqual(['Sure.', 'Sure.', 'Sure.']);
  });

  it('shows "thinking" while an answer is being generated, then "speaking", then listens again', async () => {
    const h = setup();
    h.speaker.auto = false;
    await h.start();
    h.policy.on('utterance', { move: 'answer', effects: ['answerQuestion'] });
    let release!: (v: { answer: string }) => void;
    h.ai.on('answerClarification', () => new Promise((resolve) => { release = resolve; }));

    await h.hear('Is it case-sensitive?');
    expect(h.view().mic).toBe('thinking');

    release({ answer: 'Yes.' });
    await h.settle();
    expect(h.view().mic).toBe('speaking');

    h.speaker.finish();
    await h.settle();
    expect(h.view().mic).toBe('listening');
  });

  it('replays a line from its button, slower when asked, without adding to the transcript', async () => {
    const h = setup({ headphones: false });
    h.policy.on('start', { move: 'opening', say: 'Here is the problem.' });
    await h.start();
    const id = h.view().lines[0]?.id ?? '';
    h.speaker.auto = false;

    h.actions.replay(id, 0.8);
    await h.settle();
    expect(h.speaker.spoken.at(-1)).toEqual({ text: 'Here is the problem.', opts: { rate: 0.8 } });
    expect(h.view().mic).toBe('speaking');
    expect(h.speech.held).toEqual(['tts']);

    // A second replay interrupts the first; the microphone stays paused until the last one ends.
    h.actions.replay(id);
    await h.settle();
    expect(h.speech.held).toEqual(['tts']);
    expect(h.view().mic).toBe('speaking');
    h.speaker.finish();
    await h.settle();
    expect(h.speech.held).toEqual([]);
    expect(h.view().mic).toBe('listening');
    expect(h.view().lines).toHaveLength(1);

    h.actions.replay('no-such-line');
    expect(h.speaker.spoken).toHaveLength(3);
  });

  it('moves on if playback never finishes, instead of freezing the interview', async () => {
    const h = setup();
    h.speaker.auto = false;
    h.policy.on('start', { move: 'opening', say: 'Hi.' });
    await h.start();
    h.speaker.stop = () => { h.speaker.stops += 1; };

    await h.hear('hello?');
    expect(h.policy.count('utterance')).toBe(0);
    await h.clock.advance(20_000);
    expect(h.speaker.stops).toBe(1);
    expect(h.policy.count('utterance')).toBe(1);
    expect(h.speech.held).toEqual([]);
  });

  it('keeps going with captions only when the voice throws', async () => {
    const h = setup();
    h.speaker.speak = () => Promise.reject(new Error('audio device lost'));
    h.policy.on('start', { move: 'opening', say: 'Hi.' });
    await h.start();
    expect(h.interviewerLines()).toEqual(['Hi.']);
    expect(h.view().mic).toBe('listening');
    expect(h.speech.held).toEqual([]);
  });

  it('uses the device voice when offline, and mutes on request', async () => {
    const h = setup({ online: false });
    h.policy.on('start', { move: 'opening', say: 'Hi.' });
    await h.start();
    expect(h.speaker.spoken[0]).toEqual({ text: 'Hi.', opts: { localOnly: true } });

    h.actions.setVoiceMuted(true);
    expect(h.speaker.muted).toBe(true);
    expect(h.view().voiceMuted).toBe(true);
    h.actions.setVoiceMuted(false);
    expect(h.speaker.muted).toBe(false);
    expect(h.view().voiceMuted).toBe(false);
  });

  it('lets the user switch the microphone off and on', async () => {
    const h = setup();
    await h.start();
    h.speech.interim('half a sen');
    h.actions.toggleMic();
    expect(h.view()).toMatchObject({ mic: 'muted', liveCaption: '' });
    expect(h.speech.held).toEqual(['user']);
    h.actions.toggleMic();
    expect(h.view().mic).toBe('listening');
    expect(h.speech.held).toEqual([]);
  });
});

describe('telling an echo from the candidate', () => {
  const line = 'can you walk me through it with an example'.split(' ');

  it('counts only words in runs that follow the line', () => {
    expect(wordsInSharedRuns('can you walk me through'.split(' '), line, 3)).toBe(5);
    // A recognition slip in the middle leaves two runs.
    expect(wordsInSharedRuns('can you walk be through it with'.split(' '), line, 3)).toBe(6);
  });

  it('shared small words in another order are not an echo', () => {
    expect(wordsInSharedRuns('sorry can it'.split(' '), line, 3)).toBe(0);
    expect(wordsInSharedRuns('can it be an example with me'.split(' '), line, 3)).toBe(0);
  });
});
