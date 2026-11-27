import { describe, expect, it } from 'vitest';
import { setup } from './testkit/harness';

describe('carrying out a decision: checklist, notes and moves', () => {
  it('applies checks, adds the note as a system line and tracks the last move', async () => {
    const h = setup({ debug: true });
    await h.start();
    h.policy.on('turn', {
      move: 'react', tag: 'question', note: 'A note for the transcript',
      checks: [{ item: 'clarify', state: { at: 65, by: 'candidate', detail: 'you asked' } }],
    });
    await h.say('Can it be empty?');

    expect(h.view().debug.checklist.clarify).toEqual({ at: 65, by: 'candidate', detail: 'you asked' });
    expect(h.view().debug.lastMove).toBe('react');
    expect(h.systemLines()).toEqual(['A note for the transcript']);
    expect(h.view().lines.find((l) => l.who === 'you')?.tag).toBe('question');

    // A silent clock tick does not wipe the move from the demo panel, a silent turn does.
    await h.clock.advance(2000);
    expect(h.view().debug.lastMove).toBe('react');
    h.policy.on('turn', { tag: 'thinking aloud' });
    await h.say('so I keep going');
    expect(h.view().debug.lastMove).toBe('silent');
  });

  it('follows the policy for hint counts and stuck time', async () => {
    const h = setup();
    await h.start();
    h.policy.state = { ...h.policy.state, checklist: { hintsUsed: 2, stuckSec: 120 } };
    await h.say('anything at all');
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
});

describe('carrying out a decision: effects', () => {
  it('a model line carries the cloud source and the call latency', async () => {
    const h = setup();
    await h.start();
    h.ai.on('interviewerAct', () => ({
      reply: 'Sure.', addressed: true, action: 'none', hintLevel: null, followUpId: null, covered: [], approachId: null,
      approachQuality: 'unclear', time: null, space: null,
    }));
    h.policy.onTurn((e) => ({ move: 'react', say: e.act?.reply ?? null, words: 'brain' }));
    await h.say('Can it be empty?');
    expect(h.view().lines.findLast((l) => l.who === 'interviewer')).toMatchObject({ text: 'Sure.', source: 'cloud', latencyMs: 500 });
  });

  it('says the closing line before it ends the interview, then writes the report', async () => {
    const h = setup();
    await h.start();
    h.speaker.auto = false;
    h.policy.on('turn', { move: 'wrapUp', say: 'Thanks for your time. Goodbye!', effects: ['finish'] });

    await h.say('No questions.');
    expect(h.view().status).toBe('live');
    expect(h.speaker.playing).toBe(true);

    h.speaker.finish();
    await h.settle();
    expect(h.view().status).not.toBe('live');
    expect(h.ai.callsOf('finalReport')).toHaveLength(1);
  });

  it('keeps the self-assessment for the report', async () => {
    const h = setup();
    await h.start();
    h.policy.on('turn', { move: 'wrapUp', say: 'Thanks. Any questions for me?', tag: 'self-assessment' });
    await h.say('I think it went well.');
    h.policy.on('turn', { move: 'ack', effects: ['finish'] });
    await h.say('No, thank you.');

    expect(h.view().report.payload?.selfAssessment).toBe('I think it went well.');
  });

  it('a Replay plays the line again at the asked rate, a nonsense rate at normal speed', async () => {
    const h = setup();
    h.policy.on('start', { move: 'opening', say: 'Here is the problem.' });
    await h.start();
    const line = h.view().lines.find((l) => l.who === 'interviewer');
    if (!line) throw new Error('no opening line');
    h.actions.replay(line.id, 0.8);
    await h.settle();
    expect(h.speaker.spoken.at(-1)).toMatchObject({ text: 'Here is the problem.', opts: { rate: 0.8 } });
    h.actions.replay(line.id, Number.NaN);
    await h.settle();
    expect(h.speaker.spoken.at(-1)?.opts?.rate ?? 1).toBe(1);
  });
});
