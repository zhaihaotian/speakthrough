import { describe, expect, it } from 'vitest';
import { createDeviceQueue } from './deviceQueue';
import { ModelError } from './port';
import { ManualTimers, settle } from './testing';

/** A job that finishes when told to, and records when it started and whether it was stopped. */
function gate(log: string[], name: string) {
  let finish: (value: string) => void = () => {};
  let runs = 0;
  const job = (signal: AbortSignal): Promise<string> => {
    runs += 1;
    log.push(`start ${name}`);
    return new Promise<string>((resolve, reject) => {
      finish = resolve;
      signal.addEventListener('abort', () => { log.push(`stop ${name}`); reject(new ModelError('aborted', 'stopped')); }, { once: true });
    });
  };
  return { job, done: (value = name) => finish(value), runs: () => runs };
}

describe('device queue: v0.3 speculative hearing', () => {
  it('keeps hearing ahead of polishEnglish: a waiting hearing goes first, a running polish gives way', async () => {
    const queue = createDeviceQueue(new ManualTimers());
    const log: string[] = [];
    const polish = gate(log, 'polish');
    const hearing = gate(log, 'hearing');
    const tip = queue.run(polish.job, { priority: 'background', maxWaitMs: 10_000 });
    await settle();
    const heard = queue.run(hearing.job, { priority: 'speculative' });
    await settle();
    expect(log).toEqual(['start polish', 'stop polish', 'start hearing']);
    hearing.done();
    expect(await heard).toBe('hearing');
    await settle();
    polish.done();
    expect(await tip).toBe('polish');
    expect(log).toEqual(['start polish', 'stop polish', 'start hearing', 'start polish']);
  });

  it('a speculative hearing never blocks the brain: it is stopped for an interactive job and runs again after it', async () => {
    const queue = createDeviceQueue(new ManualTimers());
    const log: string[] = [];
    const hearing = gate(log, 'hearing');
    const brain = gate(log, 'brain');
    const polish = gate(log, 'polish');
    const heard = queue.run(hearing.job, { priority: 'speculative' });
    const tip = queue.run(polish.job, { priority: 'background', maxWaitMs: 10_000 });
    await settle();
    const turn = queue.run(brain.job, { priority: 'interactive' });
    await settle();
    expect(log).toEqual(['start hearing', 'stop hearing', 'start brain']);
    brain.done();
    await turn;
    await settle();
    hearing.done();
    await heard;
    await settle();
    polish.done();
    await tip;
    expect(log).toEqual(['start hearing', 'stop hearing', 'start brain', 'start hearing', 'start polish']);
    expect(hearing.runs()).toBe(2);
  });

  it('an interactive hearing (not speculative) is never interrupted', async () => {
    const queue = createDeviceQueue(new ManualTimers());
    const log: string[] = [];
    const hearing = gate(log, 'hearing');
    const brain = gate(log, 'brain');
    const heard = queue.run(hearing.job, { priority: 'interactive' });
    const turn = queue.run(brain.job, { priority: 'interactive' });
    await settle();
    expect(log).toEqual(['start hearing']);
    hearing.done();
    await heard;
    await settle();
    brain.done();
    await turn;
    expect(log).toEqual(['start hearing', 'start brain']);
  });
});

describe('device queue', () => {
  it('runs one job at a time, in order', async () => {
    const timers = new ManualTimers();
    const queue = createDeviceQueue(timers);
    const log: string[] = [];
    const a = gate(log, 'a');
    const b = gate(log, 'b');
    const first = queue.run(a.job, { priority: 'interactive' });
    const second = queue.run(b.job, { priority: 'interactive' });
    await settle();
    expect(log).toEqual(['start a']);
    expect(queue.size).toBe(2);
    a.done();
    expect(await first).toBe('a');
    await settle();
    expect(log).toEqual(['start a', 'start b']);
    b.done();
    expect(await second).toBe('b');
    expect(queue.size).toBe(0);
  });

  it('lets interviewer tasks go before a waiting phrasing check', async () => {
    const queue = createDeviceQueue(new ManualTimers());
    const log: string[] = [];
    const busy = gate(log, 'busy');
    const polish = gate(log, 'polish');
    const classify = gate(log, 'classify');
    const running = queue.run(busy.job, { priority: 'interactive' });
    const late = queue.run(polish.job, { priority: 'background', maxWaitMs: 10_000 });
    const urgent = queue.run(classify.job, { priority: 'interactive' });
    busy.done();
    await running;
    await settle();
    classify.done();
    await urgent;
    await settle();
    polish.done();
    await late;
    expect(log).toEqual(['start busy', 'start classify', 'start polish']);
  });

  it('stops a running phrasing check for an interviewer task, then runs it again', async () => {
    const queue = createDeviceQueue(new ManualTimers());
    const log: string[] = [];
    const polish = gate(log, 'polish');
    const classify = gate(log, 'classify');
    const tip = queue.run(polish.job, { priority: 'background', maxWaitMs: 10_000 });
    await settle();
    const label = queue.run(classify.job, { priority: 'interactive' });
    await settle();
    expect(log).toEqual(['start polish', 'stop polish', 'start classify']);
    classify.done();
    expect(await label).toBe('classify');
    await settle();
    expect(polish.runs()).toBe(2);
    polish.done();
    expect(await tip).toBe('polish');
  });

  it('never interrupts the warm-up or another interviewer task', async () => {
    const queue = createDeviceQueue(new ManualTimers());
    const log: string[] = [];
    const warm = gate(log, 'warm');
    const classify = gate(log, 'classify');
    const warming = queue.run(warm.job, { priority: 'warmUp' });
    const label = queue.run(classify.job, { priority: 'interactive' });
    await settle();
    expect(log).toEqual(['start warm']);
    warm.done();
    await warming;
    await settle();
    classify.done();
    await label;
    expect(log).toEqual(['start warm', 'start classify']);
  });

  it('drops a phrasing check that waited too long to be useful', async () => {
    const timers = new ManualTimers();
    const queue = createDeviceQueue(timers);
    const log: string[] = [];
    const slow = gate(log, 'slow');
    const polish = gate(log, 'polish');
    const running = queue.run(slow.job, { priority: 'interactive' });
    const tip = queue.run(polish.job, { priority: 'background', maxWaitMs: 10_000 }).catch((err: unknown) => err);
    await timers.advance(10_000);
    const error = await tip;
    expect(error).toBeInstanceOf(ModelError);
    expect((error as ModelError).kind).toBe('busy');
    expect(polish.runs()).toBe(0);
    slow.done();
    await running;
    expect(queue.size).toBe(0);
    expect(timers.pending).toBe(0);
  });

  it('drops an interrupted phrasing check once its time is up, instead of starting it again', async () => {
    const timers = new ManualTimers();
    const queue = createDeviceQueue(timers);
    const log: string[] = [];
    const polish = gate(log, 'polish');
    const classify = gate(log, 'classify');
    const tip = queue.run(polish.job, { priority: 'background', maxWaitMs: 5_000 }).catch((err: unknown) => err);
    await timers.advance(4_000);
    const label = queue.run(classify.job, { priority: 'interactive' });
    await timers.advance(2_000);
    expect((await tip as ModelError).kind).toBe('busy');
    classify.done();
    await label;
    expect(polish.runs()).toBe(1);
    expect(timers.pending).toBe(0);
  });

  it('cancels a waiting job without running it, and stops a running one', async () => {
    const queue = createDeviceQueue(new ManualTimers());
    const log: string[] = [];
    const a = gate(log, 'a');
    const b = gate(log, 'b');
    const stopA = new AbortController();
    const stopB = new AbortController();
    const first = queue.run(a.job, { priority: 'interactive', signal: stopA.signal }).catch((err: unknown) => err);
    const second = queue.run(b.job, { priority: 'interactive', signal: stopB.signal }).catch((err: unknown) => err);
    await settle();
    stopB.abort();
    expect((await second as ModelError).kind).toBe('aborted');
    expect(b.runs()).toBe(0);
    stopA.abort();
    expect((await first as ModelError).kind).toBe('aborted');
    expect(log).toEqual(['start a', 'stop a']);
    expect(queue.size).toBe(0);
  });

  it('a cancelled phrasing check is not started again after an interruption', async () => {
    const queue = createDeviceQueue(new ManualTimers());
    const log: string[] = [];
    const polish = gate(log, 'polish');
    const classify = gate(log, 'classify');
    const stop = new AbortController();
    const tip = queue.run(polish.job, { priority: 'background', maxWaitMs: 10_000, signal: stop.signal }).catch((err: unknown) => err);
    await settle();
    stop.abort();
    expect((await tip as ModelError).kind).toBe('aborted');
    const label = queue.run(classify.job, { priority: 'interactive' });
    await settle();
    classify.done();
    await label;
    expect(polish.runs()).toBe(1);
  });

  it('rejects at once when the signal is already aborted, and survives a job that throws', async () => {
    const queue = createDeviceQueue(new ManualTimers());
    const stop = new AbortController();
    stop.abort();
    await expect(queue.run(() => Promise.resolve('x'), { priority: 'interactive', signal: stop.signal })).rejects.toMatchObject({ kind: 'aborted' });
    await expect(queue.run(() => { throw new Error('sync'); }, { priority: 'interactive' })).rejects.toThrow('sync');
    await expect(queue.run(() => Promise.resolve('next'), { priority: 'interactive' })).resolves.toBe('next');
    expect(queue.size).toBe(0);
  });
});
