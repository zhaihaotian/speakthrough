import { beforeEach, describe, expect, it } from 'vitest';
import type { AiClient } from '@/contracts';
import { createClient } from './client';
import { ModelError } from './port';
import { FakePort, ManualTimers, MODEL_REPLIES, PRIVATE_INPUTS, testWorld } from './testing';
import type { TestWorld } from './testing';

// The client's use of the device queue: Gemini Nano answers one prompt at a time, interviewer
// tasks first, the English coach last (deviceQueue.test.ts tests the queue on its own).

const INPUT = PRIVATE_INPUTS.classifyUtterance;
const REPLY = MODEL_REPLIES.classifyUtterance;

let world: TestWorld;
let port: FakePort;
let timers: ManualTimers;
let client: AiClient;

beforeEach(() => {
  world = testWorld();
  port = new FakePort();
  timers = new ManualTimers();
  client = createClient(world.deps, port, timers);
});

describe('on-device scheduling', () => {
  const POLISH = PRIVATE_INPUTS.polishEnglish;

  it('runs one on-device prompt at a time, and the interviewer\'s task does not wait for a phrasing check', async () => {
    const started: string[] = [];
    port.device = (req) => {
      const task = req.prompt.includes(POLISH.utterance) ? 'polish' : 'classify';
      started.push(task);
      return new Promise<string>((resolve, reject) => {
        req.signal.addEventListener('abort', () => reject(new ModelError('aborted', 'stopped')), { once: true });
        timers.setTimer(() => resolve(task === 'polish' ? MODEL_REPLIES.polishEnglish : REPLY), 800);
      });
    };
    const tip = client.run('polishEnglish', POLISH);
    await timers.advance(100);
    const label = client.run('classifyUtterance', INPUT);
    await timers.advance(800);
    const labelled = await label;
    expect(labelled).toMatchObject({ source: 'on_device', latencyMs: 800 });
    // The phrasing check was stopped for it, then run again from the start.
    await timers.advance(800);
    expect((await tip).source).toBe('on_device');
    expect(started).toEqual(['polish', 'classify', 'polish']);
    expect(timers.pending).toBe(0);
  });

  it('a phrasing check that waited too long gets the rule\'s answer, and never goes to the cloud', async () => {
    world.state.cloudAllowed = true;
    port.device = (req) => new Promise<string>((resolve) => { timers.setTimer(() => resolve(req.prompt.includes(POLISH.utterance) ? MODEL_REPLIES.polishEnglish : REPLY), 6_000); });
    port.cloud = () => MODEL_REPLIES.polishEnglish;
    const first = client.run('classifyUtterance', INPUT);
    await timers.advance(1);
    const second = client.run('classifyUtterance', INPUT);
    const tip = client.run('polishEnglish', POLISH);
    await timers.advance(12_000);
    await Promise.all([first, second]);
    const result = await tip;
    expect(result.source).toBe('rule');
    expect(port.cloudAsked).toEqual([]);
    expect(port.deviceAsked).toBe(2);
    expect(timers.pending).toBe(0);
  });
});
