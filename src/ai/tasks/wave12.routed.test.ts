// Wave 12 (decisions A3 and A4): howToSay is a SPOKEN_TEXT_TASKS task (the cloud first on any
// machine, Gemini Nano when the cloud does not answer, never audio); coachTurns is private: the
// cloud only for a call with RunOpts.consented, otherwise Gemini Nano a few turns per call.

import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING, PRIVATE_TASKS, SPOKEN_TEXT_TASKS } from '@/contracts';
import type { RunOpts, TaskIO } from '@/contracts';
import { COACH_DEVICE_BATCH, COACH_DEVICE_TIMEOUT_MS, createClient } from '../client';
import { ModelError } from '../port';
import type { GenerateRequest } from '../port';
import { CONSENT_TASKS, resolveRoute } from '../router';
import { FakePort, ManualTimers, NEVER, json, testWorld } from '../testing';
import { coachTurns } from './coachTurns';
import { howToSay } from './howToSay';

type CoachIn = TaskIO['coachTurns']['in'];

const coachInput = (n: number): CoachIn => ({
  problemTitle: 'Two Sum',
  turns: Array.from({ length: n }, (_, i) => ({ id: `t${i + 1}`, text: `so I think we can use the map for store the number ${i + 1}`, before: i === 0 ? null : 'Go on.' })),
});

/** A model answer coaching every turn of the prompt it was given. */
function coachEverything(req: GenerateRequest): string {
  const ids = [...new Set([...req.prompt.matchAll(/\[(t\d+)\] Candidate:/g)].map((m) => m[1] ?? ''))];
  return json({ items: ids.map((id) => ({ id, meant: `I would store the number in a map (${id}).`, better: `I'd store the number in a map (${id}).`, why: 'article' })) });
}

describe('coachTurns: parse, rule, prefilter', () => {
  const input = coachInput(3);

  it('keeps only known ids, once each, in the order said; drops empty, unchanged and accent items', () => {
    const out = coachTurns.parse(json({
      items: [
        { id: 't3', meant: 'Three.', better: 'Better three.', why: 'word order' },
        { id: 'zz', meant: 'Unknown.', better: 'Unknown better.', why: '' },
        { id: 't1', meant: 'One.', better: 'Better one.', why: '' },
        { id: 't1', meant: 'Again.', better: 'Again better.', why: '' },
        { id: 't2', meant: 'Two.', better: 'Work on your accent here.', why: 'pronunciation' },
      ],
    }), input);
    expect(out.items).toEqual([
      { id: 't1', meant: 'One.', better: 'Better one.', why: null },
      { id: 't3', meant: 'Three.', better: 'Better three.', why: 'word order' },
    ]);
    expect(coachTurns.parse(json({ items: [{ id: 't1', meant: 'x', better: input.turns[0]!.text, why: '' }] }), input).items).toEqual([]);
    expect(() => coachTurns.parse(json({ say: 'no list' }), input)).toThrow();
  });

  it('the rule (no model, the rule-only client) returns no coaching; no turns needs no model', () => {
    expect(coachTurns.rule!(input)).toEqual({ items: [] });
    expect(coachTurns.prefilter!({ problemTitle: 'x', turns: [] })).toEqual({ items: [] });
    expect(coachTurns.prefilter!(input)).toBeNull();
  });

  it('the prompt carries each turn with the interviewer line before it, clipped', () => {
    const prompt = coachTurns.buildPrompt({ problemTitle: 'Two Sum', turns: [{ id: 'a', text: 'x'.repeat(5000), before: 'y'.repeat(5000) }] });
    expect(prompt).toContain('[a] Interviewer before: "');
    expect(prompt).toContain('[a] Candidate: "');
    expect(prompt.length).toBeLessThan(800);
    expect(coachTurns.system).toMatch(/Never comment on accent, pronunciation or speed/);
    expect(coachTurns.system).toMatch(/Never correct or judge the technical content/);
  });
});

describe('coachTurns: the private-data clamp and RunOpts.consented', () => {
  it('is private, and needs consent for the cloud in every mode (cloud mode included)', () => {
    expect(PRIVATE_TASKS).toContain('coachTurns');
    expect(CONSENT_TASKS).toEqual(['coachTurns']);
    for (const cloudAllowedForPrivate of [false, true]) {
      for (const opts of [{}, { forceCloud: true }, { consented: false }] as RunOpts[]) {
        expect(resolveRoute('coachTurns', DEFAULT_ROUTING, { online: true, cloudAllowedForPrivate }, opts)).toMatchObject({ device: 'only', cloudModels: [], clamped: true });
      }
      expect(resolveRoute('coachTurns', DEFAULT_ROUTING, { online: true, cloudAllowedForPrivate }, { consented: true }))
        .toMatchObject({ device: 'only', cloudModels: DEFAULT_ROUTING.cloudModelChain, order: 'cloud-first', clamped: false, cloudTimeoutMs: DEFAULT_ROUTING.strongTimeoutMs });
    }
    // deviceOnly still wins over consent; offline has no cloud leg.
    expect(resolveRoute('coachTurns', DEFAULT_ROUTING, { online: true, cloudAllowedForPrivate: true }, { consented: true, deviceOnly: true })).toMatchObject({ cloudModels: [], clamped: true });
    expect(resolveRoute('coachTurns', DEFAULT_ROUTING, { online: false, cloudAllowedForPrivate: false }, { consented: true }).cloudModels).toEqual([]);
  });

  it('consent lifts the clamp for coachTurns only, never for another private task', () => {
    for (const task of PRIVATE_TASKS.filter((t) => t !== 'coachTurns')) {
      expect(resolveRoute(task, DEFAULT_ROUTING, { online: true, cloudAllowedForPrivate: false }, { consented: true }), task).toMatchObject({ cloudModels: [], clamped: true });
    }
  });

  it('consented: one cloud call with the whole interview, nothing on the device', async () => {
    const world = testWorld();
    const port = new FakePort();
    port.cloud = (_model, req) => coachEverything(req);
    port.device = () => { throw new Error('the device must not be asked'); };
    const result = await createClient(world.deps, port, new ManualTimers()).run('coachTurns', coachInput(10), { consented: true });
    expect(result.source).toBe('cloud');
    expect(result.value.items.map((i) => i.id)).toEqual(Array.from({ length: 10 }, (_, i) => `t${i + 1}`));
    expect(port.calls).toHaveLength(1);
    expect(port.calls[0]).toMatchObject({ mode: 'ONLY_IN_CLOUD', cloudModel: 'gemini-3.5-flash-lite' });
    expect(world.meter.records).toEqual([expect.objectContaining({ task: 'coachTurns', source: 'cloud', ok: true })]);
  });

  it('without consent (absent or false): Gemini Nano in batches, never a cloud-capable request, even in cloud mode', async () => {
    for (const opts of [{}, { consented: false }, { forceCloud: true }] as RunOpts[]) {
      const world = testWorld({ cloudAllowed: true });
      const port = new FakePort();
      port.cloud = (_model, req) => coachEverything(req);
      port.device = (req) => coachEverything(req);
      const result = await createClient(world.deps, port, new ManualTimers()).run('coachTurns', coachInput(7), opts);
      expect(result.source).toBe('on_device');
      expect(result.value.items).toHaveLength(7);
      expect(port.cloudCapable).toEqual([]);
      expect(port.calls).toHaveLength(Math.ceil(7 / COACH_DEVICE_BATCH));
      expect(port.calls.every((c) => c.mode === 'ONLY_ON_DEVICE' && c.cloudModel === null && c.timeoutMs === COACH_DEVICE_TIMEOUT_MS)).toBe(true);
      expect(world.meter.records).toEqual([expect.objectContaining({ task: 'coachTurns', source: 'on_device' })]);
    }
  });

  it('consented but the cloud fails: the device batches; offline the same', async () => {
    const world = testWorld();
    const port = new FakePort();
    port.cloud = () => { throw new ModelError('http', 'boom', 400); };
    port.device = (req) => coachEverything(req);
    const result = await createClient(world.deps, port, new ManualTimers()).run('coachTurns', coachInput(4), { consented: true });
    expect(result.source).toBe('on_device');
    expect(result.value.items).toHaveLength(4);
    const offline = testWorld({ online: false });
    const port2 = new FakePort();
    port2.device = (req) => coachEverything(req);
    const r2 = await createClient(offline.deps, port2, new ManualTimers()).run('coachTurns', coachInput(2), { consented: true });
    expect(r2.source).toBe('on_device');
    expect(port2.cloudCapable).toEqual([]);
  });

  it('stops at the caller\'s signal and resolves with the turns coached so far', async () => {
    const world = testWorld();
    const port = new FakePort();
    const timers = new ManualTimers();
    const controller = new AbortController();
    let calls = 0;
    port.device = (req) => {
      calls += 1;
      if (calls === 1) return coachEverything(req);
      return new Promise<string>((resolve) => { timers.setTimer(() => resolve(coachEverything(req)), 15_000); });
    };
    const pending = createClient(world.deps, port, timers).run('coachTurns', coachInput(9), { signal: controller.signal });
    await timers.advance(5_000);
    controller.abort();
    await timers.advance(60_000);
    const result = await pending;
    expect(result.source).toBe('on_device');
    expect(result.value.items.map((i) => i.id)).toEqual(['t1', 't2', 't3']);
    expect(calls).toBe(2);
  });

  it('no model at all: the empty list by rule, after at most two device tries', async () => {
    const world = testWorld();
    const port = new FakePort();
    const timers = new ManualTimers();
    port.device = () => NEVER;
    const pending = createClient(world.deps, port, timers).run('coachTurns', coachInput(12));
    await timers.advance(120_000);
    const result = await pending;
    expect(result).toMatchObject({ source: 'rule', value: { items: [] } });
    expect(port.calls).toHaveLength(2);
    const unavailable = new FakePort();
    unavailable.availability = 'unavailable';
    const r2 = await createClient(testWorld().deps, unavailable, new ManualTimers()).run('coachTurns', coachInput(3));
    expect(r2).toMatchObject({ source: 'rule', value: { items: [] } });
    expect(unavailable.calls).toEqual([]);
  });
});

describe('howToSay: a spoken-text task (A3)', () => {
  const english = { english: 'Then convenience the array once', recent: [] };
  const zhInput: TaskIO['howToSay']['in'] = { ...english, zh: '然后便利一遍数组', problemTitle: 'Two Sum', vocabulary: ['hash map', 'complement'] };

  it('left PRIVATE_TASKS; PREFER_IN_CLOUD: the cloud first on any machine, the device as fallback', () => {
    expect(SPOKEN_TEXT_TASKS).toEqual(['howToSay']);
    expect(PRIVATE_TASKS).not.toContain('howToSay');
    expect(DEFAULT_ROUTING.tasks.howToSay.mode).toBe('PREFER_IN_CLOUD');
    expect(resolveRoute('howToSay', DEFAULT_ROUTING, { online: true, cloudAllowedForPrivate: false }))
      .toMatchObject({ device: 'only', cloudModels: DEFAULT_ROUTING.cloudModelChain, order: 'cloud-first', clamped: false });
    expect(resolveRoute('howToSay', DEFAULT_ROUTING, { online: false, cloudAllowedForPrivate: false })).toMatchObject({ device: 'only', cloudModels: [] });
    expect(resolveRoute('howToSay', DEFAULT_ROUTING, { online: true, cloudAllowedForPrivate: false }, { deviceOnly: true })).toMatchObject({ cloudModels: [], clamped: true });
  });

  it('without cloud mode the cloud answers first; when it fails, Gemini Nano does; the request is text, never audio', async () => {
    const world = testWorld({ cloudAllowed: false });
    const port = new FakePort();
    port.cloud = () => json({ meant: '然后遍历一遍数组', say: "Then I'll traverse the array once.", alts: ['Then one pass over the array.'] });
    port.device = () => json({ say: 'Then go through the array once.', alts: [] });
    const result = await createClient(world.deps, port, new ManualTimers()).run('howToSay', zhInput);
    expect(result).toMatchObject({ source: 'cloud', value: { meant: '然后遍历一遍数组', say: "Then I'll traverse the array once." } });
    expect(port.calls).toHaveLength(1);
    for (const call of port.calls) {
      expect(typeof call.prompt).toBe('string');
      expect(call.prompt).toContain('然后便利一遍数组');
      expect(Object.keys(call)).not.toContain('audio');
    }

    port.cloud = () => { throw new ModelError('http', 'busy', 500); };
    const timers = new ManualTimers();
    const pending = createClient(world.deps, port, timers).run('howToSay', zhInput);
    await timers.advance(10_000);
    const fallback = await pending;
    expect(fallback).toMatchObject({ source: 'on_device', value: { say: 'Then go through the array once.' } });
    expect(fallback.value.meant).toBeUndefined();
  });

  it('the Chinese path: problem, vocabulary and the recogniser text in the prompt; meant only Chinese', () => {
    const prompt = howToSay.buildPrompt(zhInput);
    expect(prompt).toContain('Problem: Two Sum');
    expect(prompt).toContain('Vocabulary: hash map, complement');
    expect(prompt).toContain('Chinese "然后便利一遍数组" / "Then convenience the array once" ->');
    expect(howToSay.system).toMatch(/sound-alike/);
    expect(howToSay.parse(json({ meant: '然后遍历一遍数组', say: 'Then I traverse it.', alts: [] }), zhInput)).toEqual({ meant: '然后遍历一遍数组', say: 'Then I traverse it.', alts: [] });
    expect(howToSay.parse(json({ meant: 'then traverse', say: 'Then I traverse it.', alts: [] }), zhInput)).toEqual({ say: 'Then I traverse it.', alts: [] });
    expect(howToSay.prefilter!({ english: '', recent: [], zh: '遍历' })).toBeNull();
  });

  it('without zh it behaves as before: the old prompt, no meant', () => {
    expect(howToSay.buildPrompt(english)).toBe('"Then convenience the array once" ->');
    expect(howToSay.parse(json({ meant: '遍历', say: 'Go through it once.', alts: [] }), english)).toEqual({ say: 'Go through it once.', alts: [] });
    expect(howToSay.prefilter!({ english: '  ', recent: [] })).toEqual({ say: '', alts: [] });
  });
});
