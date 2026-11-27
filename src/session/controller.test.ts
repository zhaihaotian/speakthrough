import { describe, expect, it } from 'vitest';
import type { PolicyInit } from '@/contracts';
import { createController } from './controller';
import { MIC_BLOCKED, micStopped } from './mic';
import { defer } from './testkit/fakes';
import { setup } from './testkit/harness';
import { ScriptedPolicy } from './testkit/scriptedPolicy';

describe('session controller: start', () => {
  it('goes idle → preparing → live, speaks the opening and starts the clock', async () => {
    const h = setup();
    h.policy.on('start', { move: 'opening', say: 'Hi, thanks for joining.' });
    const statuses: string[] = [];
    h.session.subscribe(() => {
      const s = h.view().status;
      if (statuses[statuses.length - 1] !== s) statuses.push(s);
    });
    expect(h.view().status).toBe('idle');
    expect(h.view().mic).toBe('off');

    await h.start();

    expect(statuses).toEqual(['preparing', 'live']);
    expect(h.runner.log).toContain('preload');
    expect(h.ai.warmUps).toBe(1);
    expect(h.speech.log[0]).toBe('start');
    // The opening played to its end: the policy hears it was said.
    expect(h.policy.kinds()).toEqual(['start', 'spoken']);
    expect(h.policy.events[0]).toEqual({ kind: 'start', at: 0 });
    expect(h.view().lines).toMatchObject([
      { who: 'interviewer', text: 'Hi, thanks for joining.', source: 'bank', latencyMs: null, t: 0 },
    ]);
    expect(h.speaker.texts()).toEqual(['Hi, thanks for joining.']);
    expect(h.view().mic).toBe('listening');

    await h.clock.advance(3000);
    expect(h.view().elapsedSec).toBe(3);
    expect(h.policy.count('tick')).toBe(3);
    expect(h.policy.events.at(-1)).toEqual({ kind: 'tick', at: 3 });

    // A second Start does nothing.
    await h.start();
    expect(h.policy.count('start')).toBe(1);
    expect(h.speech.log.filter((l) => l === 'start')).toHaveLength(1);
  });

  it('gives the policy the problem, the style and the interviewer settings from routing', () => {
    let init: PolicyInit | null = null;
    const h = setup({ style: { format: 'practice', strictness: 'collaborative' } });
    createController(h.deps, {
      createPolicy: (given) => {
        init = given;
        return new ScriptedPolicy();
      },
    });
    expect(init).toEqual({
      problem: h.deps.problem,
      style: { format: 'practice', strictness: 'collaborative', allowRun: true },
      config: { totalSec: null, stuckAfterSec: 90, warnAtSecLeft: [900, 600], maxHintLevel: 5 },
    });
  });

  it('a blocked microphone is a plain line, not thrown: the interview starts', async () => {
    const h = setup();
    h.speech.startOutcome = 'denied';
    h.policy.on('start', { move: 'opening', say: 'Hi.' });
    await expect(h.actions.start()).resolves.toBeUndefined();
    await h.settle();
    expect(h.view()).toMatchObject({ status: 'live', mic: 'denied' });
    expect(h.systemLines()).toEqual([MIC_BLOCKED]);
    expect(h.interviewerLines()).toEqual(['Hi.']);
  });

  it('a microphone that fails says why, once; one that stops later says so too', async () => {
    const h = setup();
    h.speech.startOutcome = 'error';
    await h.start();
    expect(h.systemLines()).toEqual([micStopped('The microphone could not be opened.')]);
    h.speech.setState('error');
    expect(h.systemLines()).toHaveLength(1);

    const later = setup();
    await later.start();
    later.speech.problem = 'The microphone stopped (unplugged or switched).';
    later.speech.setState('error');
    expect(later.systemLines()).toEqual([micStopped('The microphone stopped (unplugged or switched).')]);
    expect(later.view().mic).toBe('off');
  });

  it('Start waits for the microphone to answer, with no typed mode: then the interview starts with it on', async () => {
    const h = setup();
    h.speech.startGate = defer<void>();
    h.policy.on('start', { move: 'opening', say: 'Hi.' });
    const starting = h.actions.start();
    await h.clock.advance(20_000);
    expect(h.view()).toMatchObject({ status: 'preparing', mic: 'off' });
    expect(h.interviewerLines()).toEqual([]);
    h.speech.startGate.resolve();
    await starting;
    await h.settle();
    expect(h.view()).toMatchObject({ status: 'live', elapsedSec: 0, mic: 'listening' });
    expect(h.interviewerLines()).toEqual(['Hi.']);
    expect(h.systemLines()).toEqual([]);
  });

  it('decision 5: everything that needs the Start click runs in the click, before the wait', () => {
    const h = setup({});
    h.speech.startGate = defer<void>();
    void h.actions.start();
    // No await: still inside the click.
    expect(h.speech.log).toEqual(['start']);
    expect(h.speaker.unlocks).toBe(1);
    expect(h.ai.prepared).toHaveLength(1);
    expect(h.speaker.prefetched.length).toBeGreaterThan(0);
  });

  it('an unexpected failure while starting goes back to the Start button, and a second try works', async () => {
    const h = setup();
    const on = h.speech.on.bind(h.speech);
    h.speech.on = () => { throw new Error('speech service crashed'); };
    await expect(h.actions.start()).rejects.toThrow('speech service crashed');
    expect(h.view()).toMatchObject({ status: 'idle', mic: 'off' });
    expect(h.clock.pending).toBe(0);

    h.speech.on = on;
    await h.start();
    expect(h.view().status).toBe('live');
    expect(h.policy.kinds()).toEqual(['start']);
  });

  it('a failing warm-up or Python preload does not stop the interview', async () => {
    const h = setup();
    h.ai.warmUp = () => Promise.reject(new Error('unable to create a session'));
    h.runner.preload = () => { throw new Error('no worker'); };
    await h.start();
    expect(h.view().status).toBe('live');
  });
});

describe('session controller: meter and view', () => {
  it('mirrors the meter: counts come from recorded calls only', async () => {
    const h = setup();
    expect(h.view().meter).toMatchObject({ onDevice: 0, cloud: 0 });
    await h.start();
    h.ai.on('interviewerAct', () => ({
      reply: '', addressed: false, action: 'none', hintLevel: null, followUpId: null, covered: [], approachId: null,
      approachQuality: 'unclear', time: null, space: null,
    }));
    await h.say('thinking out loud about it');
    expect(h.view().meter).toEqual(h.meter.snapshot());
    expect(h.view().meter.byTask.interviewerAct).toEqual({ onDevice: 0, cloud: 1 });
  });

  it('follows the network on every tick', async () => {
    const h = setup();
    await h.start();
    expect(h.view().offline).toBe(false);
    h.world.online = false;
    await h.clock.advance(1000);
    expect(h.view().offline).toBe(true);
    h.world.online = true;
    await h.clock.advance(1000);
    expect(h.view().offline).toBe(false);
  });

  it('getState is stable between changes, and subscribers hear about each change', async () => {
    const h = setup();
    let changes = 0;
    const off = h.session.subscribe(() => { changes += 1; });
    const before = h.view();
    expect(h.view()).toBe(before);
    h.actions.setDebug(false);
    h.actions.setCode(h.deps.problem.starterCode);
    expect(h.view()).toBe(before);
    expect(changes).toBe(0);
    h.actions.setDebug(true);
    expect(changes).toBe(1);
    off();
    h.actions.setDebug(false);
    expect(changes).toBe(1);
  });
});

describe('session controller: End', () => {
  it('the first press asks the policy; it does not end the interview by itself', async () => {
    const h = setup();
    h.speaker.auto = false;
    h.policy.on('start', { move: 'opening', say: 'A long opening.' });
    h.policy.on('endPressed', { move: 'selfAssess', say: 'How do you think it went?' });
    await h.start();

    h.actions.end();
    await h.settle();
    // The opening was cut short and the policy's line follows.
    expect(h.speaker.stops).toBeGreaterThan(0);
    expect(h.policy.kinds()).toEqual(['start', 'endPressed', 'spoken']);
    expect(h.interviewerLines().at(-1)).toBe('How do you think it went?');
    expect(h.view().status).toBe('live');
  });

  it('does nothing before the interview has started', async () => {
    const h = setup();
    h.actions.end();
    h.actions.end();
    h.actions.done();
    h.actions.ask();
    h.actions.zhBegin();
    h.actions.zhEnd();
    h.actions.zhText('你好');
    h.actions.replay('l1');
    await h.actions.run();
    await h.settle();
    expect(h.view().status).toBe('idle');
    expect(h.view().report.state).toBe('none');
    expect(h.policy.events).toEqual([]);
    expect(h.ai.calls).toEqual([]);
  });
});

describe('session controller: dispose', () => {
  it('stops the microphone, the voice and every timer, and is safe to call twice', async () => {
    const h = setup();
    h.speaker.auto = false;
    h.policy.on('start', { move: 'opening', say: 'Hi.' });
    await h.start();
    // The opening still plays: the microphone waits while the interviewer speaks.
    expect(h.speech.paused).toBe(1);
    expect(h.clock.pending).toBeGreaterThan(0);

    h.actions.dispose();
    h.actions.dispose();
    await h.settle();

    expect(h.speech.log.filter((l) => l === 'stop')).toHaveLength(1);
    expect(h.speaker.playing).toBe(false);
    expect(h.clock.pending).toBe(0);
    // Everything shared is handed back clean: no pause left on the microphone, no listeners anywhere.
    expect(h.speech.paused).toBe(0);
    expect(h.speech.listeners).toBe(0);
    expect(h.meter.subscribers).toBe(0);
    expect(h.runner.statusSubscribers).toBe(0);
    // The runner is shared by the whole app: the session must not dispose it.
    expect(h.runner.log).not.toContain('dispose');
  });

  it('does no work after dispose: no dispatch, no AI call, no view change, no save', async () => {
    const h = setup();
    await h.start();
    const gate = defer<never>();
    h.ai.on('interviewerAct', () => gate.promise);
    h.policy.on('turn', { move: 'react', say: 'Yes.' });
    h.actions.say('Can it be empty?');
    await h.settle();

    h.actions.dispose();
    const frozen = h.view();
    const calls = h.ai.calls.length;
    const events = h.policy.events.length;
    expect(h.ai.callsOf('interviewerAct')[0]?.opts?.signal?.aborted).toBe(true);

    gate.reject(new Error('late'));
    h.speech.voiceOn();
    h.speech.voiceOff();
    h.speech.setState('listening');
    h.runner.setStatus('running');
    h.meter.privacy({ t: 0, where: 'device', what: 'x', data: 'y' });
    h.actions.say('typed after dispose');
    h.actions.setCode('late');
    h.actions.done();
    h.actions.end();
    h.actions.end();
    h.actions.setDebug(true);
    h.actions.retryReport();
    await h.actions.run();
    await h.actions.start();
    await h.clock.advance(30_000);

    expect(h.view()).toBe(frozen);
    expect(h.ai.calls).toHaveLength(calls);
    expect(h.policy.events).toHaveLength(events);
    expect(h.persisted).toEqual([]);
    expect(h.speaker.spoken).toEqual([]);
  });

  it('disposing with a turn open stops its captions: nothing is heard after', async () => {
    const h = setup();
    await h.start();
    h.speech.voiceOn();
    await h.clock.advance(150);
    h.actions.dispose();
    const calls = h.ai.calls.length;
    await h.clock.advance(10_000);
    expect(h.ai.calls).toHaveLength(calls);
    expect(h.policy.count('turn')).toBe(0);
  });

  it('disposing while the microphone prompt is still open does not start the interview later', async () => {
    const h = setup();
    h.speech.startGate = defer<void>();
    const starting = h.actions.start();
    await h.settle();
    h.actions.dispose();
    h.speech.startGate.resolve();
    await starting;
    await h.clock.advance(10_000);
    expect(h.view().status).toBe('preparing');
    expect(h.policy.events).toEqual([]);
    expect(h.clock.pending).toBe(0);
  });

  it('disposing while Chinese help is held stops its captions and asks for no English', async () => {
    const h = setup();
    await h.start();
    h.actions.zhBegin();
    h.speech.voiceOn();
    await h.clock.advance(500);
    h.actions.dispose();
    await h.clock.advance(5000);
    expect(h.ai.callsOf('howToSay')).toHaveLength(0);
    expect(h.speech.paused).toBe(0);
    expect(h.view().tips).toEqual([]);
  });

  it('a report that arrives after dispose is dropped', async () => {
    const h = setup();
    h.policy.on('endPressed', { effects: ['finish'] });
    const pending = defer<never>();
    h.ai.on('finalReport', () => pending.promise);
    await h.start();
    h.actions.end();
    await h.settle();
    expect(h.view().report.state).toBe('generating');
    const saved = h.persisted.length;

    h.actions.dispose();
    pending.reject(new Error('aborted'));
    await h.settle();
    expect(h.view().report.state).toBe('generating');
    expect(h.persisted).toHaveLength(saved);
  });
});
