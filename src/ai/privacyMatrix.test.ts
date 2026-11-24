// Acceptance item 18, CI part: the router/client privacy matrix of v0.3. Every task that carries
// the candidate's words, code or voice × hybrid / private / cloud mode / offline × every engines
// option. Audio never reaches the cloud; the brain reaches it only in hybrid (or cloud mode) and
// only when the caller lists the cloud engine; every other private task routes as before.

import { describe, expect, it } from 'vitest';
import { AUDIO_TASKS, DIRECT_TASKS, HYBRID_TASKS, PRIVATE_TASKS } from '@/contracts';
import type { BrainEngine, TaskIO, TaskName } from '@/contracts';
import { createClient } from './client';
import { moment } from './evidence/brainMoments';
import { FakePort, MODEL_REPLIES, ManualTimers, PRIVATE_INPUTS, PRIVATE_TASK_NAMES, json, testWorld } from './testing';
import { FakeLanguageModel, clip } from './testingDevice';

type Mode = 'hybrid' | 'private' | 'cloudMode' | 'offline';
const MODES: Mode[] = ['hybrid', 'private', 'cloudMode', 'offline'];
const ENGINES: (readonly BrainEngine[] | undefined)[] = [undefined, ['device'], ['cloud'], ['cloud', 'device'], ['device', 'cloud']];

const BRAIN_REPLY = json({
  heard: 'x', kind: 'willRun', also: [], answersPending: false, approachId: 'none', approachQuality: 'unclear', time: '', space: '',
  edgeIds: [], answerValue: '', lineRefs: [], act: 'reply', say: 'Sure, go ahead and run it.', intent: 'ack',
});
const HEAR_IN: TaskIO['hearTurn']['in'] = { audio: clip(), durationMs: 3000, vocabulary: ['coins'], purpose: 'turn' };

function input(task: TaskName): unknown {
  if (task === 'interviewerTurn') return moment('run-first').input;
  if (task === 'hearTurn') return HEAR_IN;
  return PRIVATE_INPUTS[task as keyof typeof PRIVATE_INPUTS];
}

function reply(task: TaskName): string {
  if (task === 'interviewerTurn') return BRAIN_REPLY;
  if (task === 'hearTurn') return 'let me run it first';
  return MODEL_REPLIES[task as keyof typeof MODEL_REPLIES];
}

/** What the rules allow: may this call put this task's data on the network? */
function cloudAllowed(task: TaskName, mode: Mode, engines: readonly BrainEngine[] | undefined): boolean {
  if (AUDIO_TASKS.includes(task)) return false;
  if (mode === 'offline') return false;
  if (HYBRID_TASKS.includes(task)) return (mode === 'hybrid' || mode === 'cloudMode') && Boolean(engines?.includes('cloud'));
  return mode === 'cloudMode';
}

describe('A18 (CI part): the v0.3 privacy matrix', () => {
  const tasks: TaskName[] = [...PRIVATE_TASK_NAMES, ...DIRECT_TASKS];

  it('A18 (ai part): covers every private, hybrid and audio task', () => {
    for (const task of [...PRIVATE_TASKS, ...HYBRID_TASKS, ...AUDIO_TASKS]) expect(tasks).toContain(task);
  });

  for (const task of tasks) {
    for (const mode of MODES) {
      it(`A18 (ai part): ${task} in ${mode} mode, every engines option`, async () => {
        for (const engines of ENGINES) {
          const world = testWorld({
            online: mode !== 'offline', cloudBrain: mode === 'hybrid' || mode === 'offline', cloudAllowed: mode === 'cloudMode',
          });
          const port = new FakePort();
          const lm = new FakeLanguageModel();
          const timers = new ManualTimers();
          // Cloud mode = a machine without Nano.
          if (mode === 'cloudMode') { port.availability = 'unavailable'; lm.text = 'unavailable'; lm.audio = 'unavailable'; }
          port.device = () => reply(task);
          port.cloud = () => reply(task);
          lm.answer = () => reply(task);
          const client = createClient(world.deps, port, timers, lm);
          const pending = client.run(task, input(task) as never, engines ? { engines } : {}).then(() => 'answered', (err: unknown) => (err instanceof Error ? err.name : 'error'));
          await timers.advance(60_000);
          const outcome = await pending;
          const where = `${task} ${mode} ${JSON.stringify(engines)} → ${outcome}`;
          const leftDevice = port.cloudCapable.length > 0 || world.meter.records.some((r) => r.source === 'cloud');
          if (!cloudAllowed(task, mode, engines)) expect(leftDevice, where).toBe(false);
          if (AUDIO_TASKS.includes(task)) {
            expect(port.calls, where).toEqual([]);
            expect(lm.creates.every((c) => c.expectedInputs?.some((e) => e.type === 'audio') ?? false), where).toBe(true);
          }
          if (DIRECT_TASKS.includes(task)) {
            // The direct tasks never take the Firebase hybrid path: no PREFER mode, ever.
            expect(port.calls.every((c) => c.mode === 'ONLY_IN_CLOUD'), where).toBe(true);
            if (cloudAllowed(task, mode, engines) && engines?.[0] === 'cloud') expect(port.cloudAsked, where).toEqual(['gemini-3.5-flash-lite']);
          }
        }
      });
    }
  }
});
