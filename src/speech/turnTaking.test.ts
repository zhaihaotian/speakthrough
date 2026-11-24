import { beforeEach, describe, expect, it } from 'vitest';
import type { FinalUtterance } from '@/contracts';
import { FakeClock } from './testing/fakeClock';
import { createTurnTaking } from './turnTaking';
import type { TurnTaking } from './turnTaking';

interface Log {
  interims: string[];
  finals: FinalUtterance[];
  starts: number;
  promotions: number;
}

function setup(config = {}): { clock: FakeClock; turn: TurnTaking; log: Log } {
  const clock = new FakeClock();
  const log: Log = { interims: [], finals: [], starts: 0, promotions: 0 };
  let n = 0;
  const turn = createTurnTaking(
    {
      interim: (t) => { log.interims.push(t); },
      final: (u) => { log.finals.push(u); },
      speechStart: () => { log.starts += 1; },
      promoted: () => { log.promotions += 1; },
    },
    clock,
    config,
    () => `u${++n}`,
  );
  return { clock, turn, log };
}

describe('turn-taking: merging', () => {
  let clock: FakeClock;
  let turn: TurnTaking;
  let log: Log;
  beforeEach(() => { ({ clock, turn, log } = setup()); });

  it('merges recogniser finals into one utterance and fires final once after the pause', () => {
    turn.interim('I think');
    clock.advance(200);
    turn.interim('I think we can use');
    clock.advance(300);
    turn.segment('I think we can use a hash map.', 0.9);
    clock.advance(400);
    expect(log.finals).toHaveLength(0);

    turn.interim('and then');
    clock.advance(300);
    turn.segment('And then scan once.', 0.7);
    clock.advance(999);
    expect(log.finals).toHaveLength(0);
    clock.advance(1);

    expect(log.finals).toHaveLength(1);
    expect(log.finals[0]?.text).toBe('I think we can use a hash map. And then scan once.');
    clock.advance(10_000);
    expect(log.finals).toHaveLength(1);
  });

  it('interim carries the merged text so far plus the words being spoken, and clears after the final', () => {
    turn.interim('first');
    turn.segment('First part.', 0.8);
    turn.interim('second');
    turn.interim('second part');
    expect(log.interims).toEqual(['first', 'First part.', 'First part. second', 'First part. second part']);
    turn.segment('Second part.', 0.8);
    clock.advance(1000);
    expect(log.interims.at(-1)).toBe('');
    expect(log.finals[0]?.text).toBe('First part. Second part.');
  });

  it('fires speechStart once per utterance, on the first words', () => {
    expect(log.starts).toBe(0);
    turn.interim('so');
    turn.interim('so the');
    turn.segment('So the idea is', 0.5);
    turn.interim('to sort');
    expect(log.starts).toBe(1);
    turn.segment('to sort first.', 0.5);
    clock.advance(1000);
    expect(log.finals).toHaveLength(1);

    turn.interim('next');
    expect(log.starts).toBe(2);
  });

  it('weights confidence by words and ignores segments that report none', () => {
    turn.segment('one two three four', 0.5);
    turn.segment('five six', 0);
    turn.segment('seven eight nine ten', 1);
    clock.advance(1000);
    expect(log.finals[0]?.confidence).toBeCloseTo(0.75);
  });

  it('reports confidence 0 when the recogniser reported none at all', () => {
    turn.segment('hello there', 0);
    clock.advance(1000);
    expect(log.finals[0]?.confidence).toBe(0);
  });

  it('reports when the utterance started and when the speaker was last heard', () => {
    clock.advance(5000);
    turn.interim('okay');
    clock.advance(700);
    turn.interim('okay so');
    clock.advance(600);
    turn.segment('Okay so.', 0.9);
    clock.advance(1000);
    expect(log.finals[0]).toMatchObject({ id: 'u1', startedAt: 5000, endedAt: 5700 });
  });

  it('ignores empty segments and collapses whitespace', () => {
    turn.segment('   ', 0.9);
    clock.advance(2000);
    expect(log.finals).toHaveLength(0);
    expect(log.starts).toBe(0);

    turn.segment('  a   b ', 0.9);
    clock.advance(1000);
    expect(log.finals[0]?.text).toBe('a b');
  });

  it('forgets an interim guess the recogniser takes back', () => {
    turn.interim('uh');
    turn.interim('');
    expect(turn.active).toBe(false);
    clock.advance(5000);
    expect(log.finals).toHaveLength(0);
    expect(log.interims).toEqual(['uh', '']);
  });
});

describe('turn-taking: pause timing', () => {
  it('measures the pause from the last change of words, not from the late recogniser final', () => {
    const { clock, turn, log } = setup();
    turn.interim('that is O of n');
    clock.advance(700);
    // The recogniser only confirms what it already showed.
    turn.segment('That is O of n.', 0.9);
    clock.advance(299);
    expect(log.finals).toHaveLength(0);
    clock.advance(1);
    expect(log.finals).toHaveLength(1);
  });

  it('always leaves a short settle time after a final for more words to show up', () => {
    const { clock, turn, log } = setup();
    turn.interim('it works');
    clock.advance(700);
    turn.segment('It works.', 0.9);
    clock.advance(100);
    expect(log.finals).toHaveLength(0);
    turn.interim('but');
    clock.advance(700);
    expect(log.finals).toHaveLength(0);
    turn.segment('But slowly.', 0.9);
    clock.advance(1000);
    expect(log.finals.map((f) => f.text)).toEqual(['It works. But slowly.']);
  });

  it('treats a final that brings new words as speech', () => {
    const { clock, turn, log } = setup();
    turn.interim('we');
    clock.advance(700);
    turn.segment('We need two pointers here.', 0.9);
    clock.advance(999);
    expect(log.finals).toHaveLength(0);
    clock.advance(1);
    expect(log.finals).toHaveLength(1);
  });

  it('keeps waiting while the speaker keeps talking', () => {
    const { clock, turn, log } = setup();
    for (let i = 1; i <= 20; i++) {
      turn.interim(`word ${'x '.repeat(i)}`);
      clock.advance(700);
    }
    expect(log.finals).toHaveLength(0);
  });

  it('promotes an interim unchanged for 800 ms to a segment (Chrome never finalises the last sentence by silence)', () => {
    const { clock, turn, log } = setup();
    turn.interim('half a thought');
    clock.advance(799);
    expect(log.finals).toHaveLength(0);
    expect(log.promotions).toBe(0);
    clock.advance(1);
    expect(log.finals.map((f) => f.text)).toEqual(['half a thought']);
    expect(log.finals[0]?.confidence).toBe(0);
    expect(log.promotions).toBe(1);
    expect(log.interims.at(-1)).toBe('');
  });

  it('a changing interim restarts the 800 ms; finals before it are emitted with it', () => {
    const { clock, turn, log } = setup();
    turn.segment('First part.', 0.9);
    turn.interim('and then');
    clock.advance(600);
    turn.interim('and then some');
    clock.advance(799);
    expect(log.finals).toHaveLength(0);
    clock.advance(1);
    expect(log.finals.map((f) => f.text)).toEqual(['First part. and then some']);
  });

  it('honours a custom pause', () => {
    const { clock, turn, log } = setup({ pauseMs: 400, settleMs: 100 });
    turn.segment('quick', 0.9);
    clock.advance(399);
    expect(log.finals).toHaveLength(0);
    clock.advance(1);
    expect(log.finals).toHaveLength(1);
  });
});

describe('turn-taking: long speech', () => {
  it('flushes the finalised words at about 45 seconds and carries the words in flight', () => {
    const { clock, turn, log } = setup();
    // A new guess or a final every 300 ms: never a pause.
    for (let t = 0; t < 44_400; t += 600) {
      turn.interim(`still going ${t}`);
      clock.advance(300);
      turn.segment(`chunk ${t}.`, 0.9);
      clock.advance(300);
    }
    turn.interim('and more');
    clock.advance(599);
    expect(log.finals).toHaveLength(0);
    clock.advance(1);

    expect(log.finals).toHaveLength(1);
    expect(log.finals[0]?.text.startsWith('chunk 0. chunk 600.')).toBe(true);
    expect(log.finals[0]?.text).not.toContain('and more');
    // The words in flight stay on screen and open the next utterance without a second speechStart.
    expect(log.interims.at(-1)).toBe('and more');
    expect(log.starts).toBe(1);

    turn.segment('And more.', 0.9);
    clock.advance(1000);
    expect(log.finals).toHaveLength(2);
    expect(log.finals[1]?.text).toBe('And more.');
    expect(log.finals[1]?.startedAt).toBe(45_000);
  });

  it('with nothing finalised yet, flushes as soon as the recogniser finalises', () => {
    const { clock, turn, log } = setup();
    for (let t = 0; t < 46_000; t += 500) {
      turn.interim(`one very long breath ${t}`);
      clock.advance(500);
    }
    expect(log.finals).toHaveLength(0);
    turn.segment('One very long breath.', 0.9);
    expect(log.finals.map((f) => f.text)).toEqual(['One very long breath.']);
    expect(log.interims.at(-1)).toBe('');
  });
});

describe('turn-taking: flush, reset and session end', () => {
  it('flush emits what was heard so far at once, including interim words', () => {
    const { clock, turn, log } = setup();
    turn.segment('Let me think.', 0.9);
    turn.interim('maybe a');
    turn.flush();
    expect(log.finals.map((f) => f.text)).toEqual(['Let me think. maybe a']);
    expect(log.interims.at(-1)).toBe('');
    expect(turn.active).toBe(false);
    clock.advance(5000);
    expect(log.finals).toHaveLength(1);
    expect(log.promotions).toBe(1);
  });

  it('flush with nothing heard emits nothing', () => {
    const { turn, log } = setup();
    turn.flush();
    expect(log.finals).toHaveLength(0);
    expect(log.interims).toHaveLength(0);
  });

  it('reset drops everything without a final and clears the caption', () => {
    const { clock, turn, log } = setup();
    turn.segment('secret', 0.9);
    turn.interim('words');
    turn.reset();
    clock.advance(60_000);
    expect(log.finals).toHaveLength(0);
    expect(log.interims.at(-1)).toBe('');
  });

  it('keeps words that were still interim when the recogniser session ended', () => {
    const { clock, turn, log } = setup();
    turn.segment('Before the cut.', 0.9);
    turn.interim('and after');
    turn.sessionEnded();
    clock.advance(1000);
    expect(log.finals.map((f) => f.text)).toEqual(['Before the cut. and after']);
  });

  it('a handler may flush from inside speechStart without breaking the state', () => {
    const clock = new FakeClock();
    const finals: string[] = [];
    const turn: TurnTaking = createTurnTaking(
      {
        interim: () => {},
        final: (u) => { finals.push(u.text); },
        speechStart: () => { turn.flush(); },
      },
      clock,
    );
    turn.interim('hello');
    expect(finals).toEqual(['hello']);
    expect(turn.active).toBe(false);
    clock.advance(5000);
    expect(finals).toEqual(['hello']);

    // Same for a final that opens the utterance: its words are flushed, not left behind.
    turn.segment('Again.', 0.9);
    expect(finals).toEqual(['hello', 'Again.']);
    expect(turn.active).toBe(false);
    turn.segment('Fresh.', 0.9);
    expect(finals).toEqual(['hello', 'Again.', 'Fresh.']);
  });
});
