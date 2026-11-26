// The privacy clamp (SPEC §7, CLAUDE.md rule 8): what the candidate says or types reaches the
// cloud only in cloud mode. These tests try every routing value, option and failure they can.

import { describe, expect, it } from 'vitest';
import { CLOUD_ONLY_TASKS, ON_DEVICE_TASKS, PRIVATE_TASKS, SPOKEN_TEXT_TASKS } from '@/contracts';
import type { InferenceModeName, RunOpts, TaskName } from '@/contracts';
import { createClient } from './client';
import { ModelError } from './port';
import type { GenerateRequest } from './port';
import { resolveRoute } from './router';
import { FakePort, ManualTimers, MODEL_REPLIES, NEVER, PRIVATE_INPUTS, PRIVATE_TASK_NAMES, routingWith, testWorld } from './testing';

const MODES: InferenceModeName[] = ['PREFER_ON_DEVICE', 'ONLY_ON_DEVICE', 'ONLY_IN_CLOUD', 'PREFER_IN_CLOUD'];
const AVAILABILITY = ['available', 'downloadable', 'downloading', 'unavailable', 'unsupported'] as const;
const DEVICE_BEHAVIOUR = ['answers', 'throws', 'hangs', 'garbage'] as const;
const OPTIONS: RunOpts[] = [{}, { forceCloud: true }, { deviceOnly: true }, { forceCloud: true, deviceOnly: true }];

describe('privacy clamp', () => {
  it('covers every task that carries the candidate\'s words or code', () => {
    // If a task is added to one list and not the other, this suite stops covering it.
    expect([...PRIVATE_TASK_NAMES].sort()).toEqual([...PRIVATE_TASKS].sort());
    // Wave 12: howToSay left PRIVATE_TASKS for SPOKEN_TEXT_TASKS (the cloud first on any machine);
    // coachTurns is private and not in the default on-device list. Every on-device task is one or the other.
    for (const task of ON_DEVICE_TASKS) expect(PRIVATE_TASKS.includes(task) || SPOKEN_TEXT_TASKS.includes(task), task).toBe(true);
    for (const task of SPOKEN_TEXT_TASKS) expect(PRIVATE_TASKS, task).not.toContain(task);
  });

  it('routes a private task to the device only, under every routing value and option', () => {
    for (const task of PRIVATE_TASKS) {
      for (const mode of MODES) {
        for (const online of [true, false]) {
          for (const opts of OPTIONS) {
            const route = resolveRoute(task, routingWith({}, { [task]: mode }), { online, cloudAllowedForPrivate: false }, opts);
            expect(route, `${task} ${mode} online=${online} ${JSON.stringify(opts)}`).toMatchObject({ device: 'only', cloudModels: [], clamped: true });
          }
        }
      }
    }
  });

  it('a private task never reaches the cloud port when not allowed, whatever happens', async () => {
    let runs = 0;
    for (const task of PRIVATE_TASK_NAMES) {
      for (const mode of MODES) {
        for (const availability of AVAILABILITY) {
          for (const behaviour of DEVICE_BEHAVIOUR) {
            for (const opts of [{}, { forceCloud: true }] as RunOpts[]) {
              const world = testWorld({ cloudAllowed: false, routing: routingWith({}, { [task]: mode }) });
              const port = new FakePort();
              const timers = new ManualTimers();
              port.availability = availability;
              // A cloud that would happily answer: any request that reaches it is a leak.
              port.cloud = () => MODEL_REPLIES[task];
              port.device = (): string | Promise<string> => {
                if (behaviour === 'throws') throw new ModelError('device', 'boom');
                if (behaviour === 'hangs') return NEVER;
                return behaviour === 'garbage' ? '???' : MODEL_REPLIES[task];
              };
              const pending = createClient(world.deps, port, timers).run(task, PRIVATE_INPUTS[task] as never, opts);
              await timers.advance(60_000);
              const result = await pending;
              const where = `${task} ${mode} ${availability} ${behaviour} ${JSON.stringify(opts)}`;
              expect(port.cloudAsked, where).toEqual([]);
              expect(port.cloudCapable, where).toEqual([]);
              expect(result.source, where).not.toBe('cloud');
              expect(result.source, where).toBe(availability === 'available' && behaviour === 'answers' ? 'on_device' : 'rule');
              expect(world.meter.records.map((r) => r.source), where).toEqual([result.source]);
              runs += 1;
            }
          }
        }
      }
    }
    expect(runs).toBe(PRIVATE_TASKS.length * 4 * 5 * 4 * 2);
  });

  it('the on-device request carries no cloud model at all', async () => {
    const world = testWorld();
    const port = new FakePort();
    port.device = () => MODEL_REPLIES.polishEnglish;
    await createClient(world.deps, port, new ManualTimers()).run('polishEnglish', PRIVATE_INPUTS.polishEnglish);
    expect(port.calls).toHaveLength(1);
    expect(port.calls[0]).toMatchObject({ mode: 'ONLY_ON_DEVICE', cloudModel: null });
  });

  it('cloud mode (the user agreed, no on-device model) is the only way a private task reaches the cloud', async () => {
    const seen: GenerateRequest[] = [];
    for (const cloudAllowed of [false, true]) {
      const world = testWorld({ cloudAllowed });
      const port = new FakePort();
      port.availability = 'unsupported';
      port.cloud = (_model, req) => { seen.push(req); return MODEL_REPLIES.classifyUtterance; };
      const result = await createClient(world.deps, port, new ManualTimers()).run('classifyUtterance', PRIVATE_INPUTS.classifyUtterance);
      expect(result.source).toBe(cloudAllowed ? 'cloud' : 'rule');
    }
    expect(seen).toHaveLength(1);
  });

  it('cloudAllowedForPrivate is read on every call, so leaving cloud mode takes effect at once', async () => {
    const world = testWorld({ cloudAllowed: true });
    const port = new FakePort();
    port.availability = 'unsupported';
    port.cloud = () => MODEL_REPLIES.classifyUtterance;
    const client = createClient(world.deps, port, new ManualTimers());
    expect((await client.run('classifyUtterance', PRIVATE_INPUTS.classifyUtterance)).source).toBe('cloud');
    world.state.cloudAllowed = false;
    expect((await client.run('classifyUtterance', PRIVATE_INPUTS.classifyUtterance)).source).toBe('rule');
    expect(port.cloudAsked).toHaveLength(1);
  });

  it('Remote Config cannot move a cloud-only task on-device, nor a private task to the cloud', () => {
    for (const task of CLOUD_ONLY_TASKS) {
      for (const mode of MODES) {
        const route = resolveRoute(task, routingWith({}, { [task]: mode }), { online: true, cloudAllowedForPrivate: true });
        expect(route.device, `${task} ${mode}`).toBe('none');
        expect(route.cloudOnly).toBe(true);
      }
    }
    const everything = Object.fromEntries(PRIVATE_TASKS.map((task) => [task, 'ONLY_IN_CLOUD'])) as Partial<Record<TaskName, InferenceModeName>>;
    for (const task of PRIVATE_TASKS) {
      expect(resolveRoute(task, routingWith({}, everything), { online: true, cloudAllowedForPrivate: false }).cloudModels).toEqual([]);
    }
  });
});
