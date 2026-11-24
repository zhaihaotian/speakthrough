import { describe, expect, it } from 'vitest';
import type { PolicyInit } from '@/contracts';
import { MIC_WAIT_MS, TYPED_MODE_NOTE, createController } from './controller';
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
    expect(h.speech.phrases).toEqual(['sliding window', 'hash map']);
    expect(h.speech.log[0]).toBe('start');
    expect(h.policy.kinds()).toEqual(['start']);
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

  it('a blocked microphone is shown, not thrown: the interview starts and typing works', async () => {
    const h = setup();
    h.speech.startOutcome = 'reject';
    h.policy.on('start', { move: 'opening', say: 'Hi.' });
    h.policy.on('utterance', { tag: 'question' });

    await expect(h.actions.start()).resolves.toBeUndefined();
    await h.settle();

    expect(h.view()).toMatchObject({ status: 'live', mic: 'denied' });
    expect(h.interviewerLines()).toEqual(['Hi.']);
    h.actions.say('Can it be empty?');
    await h.settle();
    expect(h.view().lines.at(-1)).toMatchObject({ who: 'you', typed: true, tag: 'question' });
    // No claim about speech recognition was logged: it never listened.
    expect(h.view().privacyLog).toEqual([]);

    // The mic button tries again, in case the permission was fixed in the browser: a blocked
    // recogniser needs a full stop before it will ask again.
    h.speech.startOutcome = 'listening';
    h.actions.toggleMic();
    await h.settle();
    expect(h.speech.log.slice(-2)).toEqual(['stop', 'start']);
    expect(h.view().mic).toBe('listening');
    expect(h.view().privacyLog).toMatchObject([{ where: 'device', what: 'Speech → text' }]);
  });

  it('no speech recognition at all: says so and carries on', async () => {
    const h = setup();
    h.speech.startOutcome = 'unsupported';
    await h.start();
    expect(h.view()).toMatchObject({ status: 'live', mic: 'unsupported' });
    h.actions.toggleMic();
    expect(h.speech.log).toEqual(['start']);
  });

  // Wave 4, decision 5 retired "holds the opening for up to 45 s while the prompt is open": the
  // overlay stayed on "Waiting for the microphone" for more than 35 s on the device.
  it('decision 5: an answer to the microphone question within the wait starts the interview with the microphone on', async () => {
    const h = setup();
    h.speech.startGate = defer<void>();
    h.policy.on('start', { move: 'opening', say: 'Hi.' });
    const starting = h.actions.start();
    await h.settle();
    expect(h.view()).toMatchObject({ status: 'preparing', mic: 'off' });
    await h.clock.advance(MIC_WAIT_MS - 1000);
    expect(h.view().status).toBe('preparing');
    expect(h.interviewerLines()).toEqual([]);

    h.speech.startGate.resolve();
    await h.clock.advance(300);
    await starting;
    await h.settle();
    expect(h.view()).toMatchObject({ status: 'live', elapsedSec: 0, mic: 'listening' });
    expect(h.interviewerLines()).toEqual(['Hi.']);
    expect(h.systemLines()).not.toContain(TYPED_MODE_NOTE);
  });

  it('decision 5: an unanswered microphone question: the interview starts in typed mode after the wait, and the microphone joins later', async () => {
    const h = setup();
    h.speech.startGate = defer<void>();
    h.policy.on('start', { move: 'opening', say: 'Hi.' });
    h.policy.on('utterance', { move: 'ack', say: 'Okay.' });
    const starting = h.actions.start();
    await h.settle();

    await h.clock.advance(MIC_WAIT_MS + 300);
    await starting;
    await h.settle();
    expect(h.view()).toMatchObject({ status: 'live', mic: 'off', elapsedSec: 0 });
    expect(h.interviewerLines()).toEqual(['Hi.']);
    expect(h.systemLines()).toContain(TYPED_MODE_NOTE);
    // Typing works meanwhile.
    h.actions.say('can the amount be zero');
    await h.settle();
    expect(h.policy.count('utterance')).toBe(1);

    // The permission arrives a minute later: the microphone turns on, with its privacy row.
    await h.clock.advance(60_000);
    h.speech.startGate.resolve();
    await h.settle();
    expect(h.view().mic).toBe('listening');
    expect(h.view().privacyLog.some((e) => e.what === 'Speech → text')).toBe(true);
    await h.hear('so I would use a table');
    expect(h.policy.count('utterance')).toBe(2);
  });

  it('decision 5: everything that needs the Start click runs in the click, before the wait', () => {
    const h = setup({ interviewMode: 'hybrid' });
    h.speech.startGate = defer<void>();
    void h.actions.start();
    // No await: still inside the click.
    expect(h.speech.log).toEqual(['start']);
    expect(h.zh.log).toContain('warmUp');
    expect(h.speaker.prefetched.length).toBeGreaterThan(0);
  });

  it('a recogniser that hangs without a prompt costs the same short wait, not forty-five seconds', async () => {
    const h = setup();
    h.speech.startGate = defer<void>();
    h.speech.start = async () => { await h.speech.startGate?.promise; };
    h.policy.on('start', { move: 'opening', say: 'Hi.' });
    const starting = h.actions.start();
    await h.clock.advance(MIC_WAIT_MS);
    await starting;
    await h.settle();
    expect(h.view().status).toBe('live');
    expect(h.interviewerLines()).toEqual(['Hi.']);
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
    h.speech.setPhrases = () => { throw new Error('phrases unsupported'); };
    await h.start();
    expect(h.view().status).toBe('live');
  });
});

describe('session controller: privacy log, meter and modes', () => {
  it('logs speech recognition once, on-device or browser cloud as the recogniser reports', async () => {
    const local = setup();
    await local.start();
    local.speech.setState('paused');
    local.speech.setState('listening');
    expect(local.view().speechLocal).toBe(true);
    expect(local.view().privacyLog).toEqual([
      { t: 0, where: 'device', what: 'Speech → text', data: 'your voice (recognised on this computer)' },
    ]);

    const cloud = setup();
    cloud.speech.local = false;
    await cloud.start();
    expect(cloud.view().speechLocal).toBe(false);
    expect(cloud.view().privacyLog).toEqual([
      { t: 0, where: 'cloud', what: 'Speech → text', data: "your voice (your browser's online speech service)" },
    ]);
  });

  it('mirrors the meter: counts come from recorded calls only', async () => {
    const h = setup();
    expect(h.view().meter).toMatchObject({ onDevice: 0, cloud: 0 });
    await h.start();
    await h.hear('thinking out loud about it');
    expect(h.view().meter).toEqual(h.meter.snapshot());
    expect(h.view().meter.byTask.classifyUtterance).toEqual({ onDevice: 1, cloud: 0, rule: 0 });
    expect(h.view().cloudMode).toBe(false);
  });

  it('cloud mode: declared by the app (SessionDeps.cloudMode), logged when it really happens', async () => {
    const h = setup({ onDevice: 'unavailable', cloudMode: true });
    h.ai.source = 'cloud';
    expect(h.view()).toMatchObject({ cloudMode: true, onDevice: 'unavailable' });
    await h.start();
    expect(h.view().privacyLog.some((e) => e.what === 'Cloud mode')).toBe(false);

    await h.hear('first thing I say');
    await h.hear('second thing I say');
    expect(h.view().privacyLog.filter((e) => e.what === 'Cloud mode')).toEqual([{
      t: 0, where: 'cloud', what: 'Cloud mode',
      data: 'what you say and type, and your code (no ready on-device model on this computer)',
    }]);
    // In cloud mode the private tasks are allowed off the device.
    expect(h.ai.callsOf('classifyUtterance').every((c) => c.opts?.deviceOnly !== true)).toBe(true);

    // Never guessed from the model state: without the app's word it is not cloud mode.
    expect(setup({ onDevice: 'unavailable' }).view().cloudMode).toBe(false);
    expect(setup({ onDevice: 'unavailable', cloudMode: false }).view().cloudMode).toBe(false);
    expect(setup({ onDevice: 'available' }).view().cloudMode).toBe(false);
  });

  it('can be told that the shared voice is already muted (SessionDeps.voiceMuted)', () => {
    const h = setup();
    const muted = setup({ voiceMuted: true });
    expect(muted.view().voiceMuted).toBe(true);
    expect(h.view().voiceMuted).toBe(false);
    // Creating a session does not touch the shared Speaker.
    expect(muted.speaker.muted).toBe(false);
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
    expect(h.policy.kinds()).toEqual(['start', 'endPressed']);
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
    h.actions.toggleMic();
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
    const h = setup({ headphones: false });
    h.speaker.auto = false;
    h.policy.on('start', { move: 'opening', say: 'Hi.' });
    await h.start();
    h.actions.toggleMic();
    expect(h.speech.held).toEqual(['tts', 'user']);
    expect(h.clock.pending).toBeGreaterThan(0);

    h.actions.dispose();
    h.actions.dispose();
    await h.settle();

    expect(h.speech.log.filter((l) => l === 'stop')).toHaveLength(1);
    expect(h.speaker.playing).toBe(false);
    expect(h.clock.pending).toBe(0);
    // Everything shared is handed back clean: no pause left on the microphone, no listeners anywhere.
    expect(h.speech.held).toEqual([]);
    expect(h.speech.listeners).toBe(0);
    expect(h.meter.subscribers).toBe(0);
    expect(h.runner.statusSubscribers).toBe(0);
    // The runner is shared by the whole app: the session must not dispose it.
    expect(h.runner.log).not.toContain('dispose');
  });

  it('does no work after dispose: no dispatch, no AI call, no view change, no save', async () => {
    const h = setup();
    await h.start();
    const gate = defer<{ category: 'question'; also: []; time: null; space: null; edgeIds: [] }>();
    h.ai.on('classifyUtterance', () => gate.promise);
    h.policy.on('utterance', { move: 'answer', effects: ['answerQuestion'] });
    h.speech.final('Can it be empty?');
    await h.settle();

    h.actions.dispose();
    const frozen = h.view();
    const calls = h.ai.calls.length;
    const events = h.policy.events.length;
    expect(h.ai.callsOf('classifyUtterance')[0]?.opts?.signal?.aborted).toBe(true);

    gate.resolve({ category: 'question', also: [], time: null, space: null, edgeIds: [] });
    h.speech.final('anyone there?');
    h.speech.setState('listening');
    h.runner.setStatus('running');
    h.meter.privacy({ t: 0, where: 'device', what: 'x', data: 'y' });
    h.actions.say('typed after dispose');
    h.actions.setCode('late');
    h.actions.done();
    h.actions.end();
    h.actions.end();
    h.actions.setDebug(true);
    h.actions.setVoiceMuted(true);
    h.actions.confirmReport();
    h.actions.declineReport();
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

  it('disposing drops whatever the recogniser was still holding', async () => {
    const h = setup();
    await h.start();
    h.speech.unfinished = 'half a sentence';
    h.actions.dispose();
    await h.settle();
    expect(h.view().lines).toEqual([]);
    expect(h.ai.calls).toEqual([]);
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

  it('disposing while Chinese help is held stops the Chinese recogniser and releases the microphone', async () => {
    const h = setup();
    await h.start();
    h.actions.zhBegin();
    await h.settle();
    h.actions.dispose();
    await h.settle();
    expect(h.zh.log).toEqual(['begin', 'end']);
    expect(h.speech.held).toEqual([]);
    expect(h.view().tips).toEqual([]);
  });

  it('a report that arrives after dispose is dropped', async () => {
    const h = setup();
    h.policy.on('endPressed', { effects: ['finish'] });
    await h.start();
    h.actions.end();
    await h.settle();
    const pending = defer<never>();
    h.ai.on('finalReport', () => pending.promise);
    h.actions.confirmReport();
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
