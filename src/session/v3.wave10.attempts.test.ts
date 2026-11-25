// v0.3 session, wave 10 (decision 3): the session asks again instead of falling back. In hybrid mode
// every turn event says `rulesMaySpeak: false` while a model can be asked; a decision the policy
// leaves `unanswered` says nothing, and the session asks the brain again for the same turn
// (routing.brain.attempts in all) with "the interviewer is thinking" kept on; after the last, one
// system line, nothing said, and the next turn is read with this one. A newer turn stops the
// attempts (never a miss). The policy here is the scripted one: it leaves a turn unanswered when
// the test says so.

import { describe, expect, it } from 'vitest';
import { AiMissError, DEFAULT_ROUTING } from '@/contracts';
import type { BrainVerdict, PolicyEvent, TurnBrief } from '@/contracts';
import { scriptedBrainTurn } from './fixtures/evidenceCoinChange';
import { answered } from './testkit/fakes';
import type { Harness } from './testkit/harness';
import { goTo, setupV3, speak } from './testkit/v3';
import { GIVE_UP_LINE, NO_ANSWER_LINE, OFFLINE_LINE, WHY_MISSED, WHY_SILENT } from './turnFlow';

type TurnEvent = Extract<PolicyEvent, { kind: 'turn' }>;
const turnsOf = (h: Harness): TurnEvent[] => h.policy.events.filter((e): e is TurnEvent => e.kind === 'turn');

const QUESTION = 'can the amount be zero';
const LATER = 'and are the coins sorted';
const REPLY = 'Yes, the amount can be zero.';
const MUST: Partial<TurnBrief> = { callBrain: true, mustReply: true, maySpeak: true, addressed: true };
const SILENT: Partial<TurnBrief> = { callBrain: true, mustReply: false, maySpeak: false, addressed: false };
const DEADLINE = DEFAULT_ROUTING.brain.cloudDeadlineMs;
const HEDGE = DEFAULT_ROUTING.brain.hedgeAfterMs;

function verdict(heard: string, say: string | null = REPLY): BrainVerdict {
  const scripted = scriptedBrainTurn(2);
  if (!scripted) throw new Error('the fixture has no scripted brain turn for segment 2');
  return { ...scripted.verdict, heard, say, act: say === null ? 'silent' : 'reply' };
}

/** Resolves after `ms` on the session's own clock. */
function after(h: Harness, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const id = h.clock.setInterval(() => {
      h.clock.clearInterval(id);
      resolve();
    }, ms);
  });
}

function session(opts: Parameters<typeof setupV3>[1] = {}) {
  const h = setupV3('R', { onDevice: 'unavailable', ...opts });
  h.policy.briefPatch = MUST;
  const thinking: boolean[] = [];
  h.session.subscribe(() => {
    const now = h.view().interviewer?.thinking ?? false;
    if (thinking.at(-1) !== now) thinking.push(now);
  });
  return { h, thinking };
}

const interviewerLines = (h: Harness) => h.view().lines.filter((l) => l.who === 'interviewer').map((l) => l.text);
const systemLines = (h: Harness) => h.view().lines.filter((l) => l.who === 'system').map((l) => l.text);

describe('wave 10, decision 3: rulesMaySpeak on every turn event', () => {
  it('hybrid with the cloud: false; private mode: true', async () => {
    const hybrid = session();
    hybrid.h.ai.on('interviewerTurn', (input) => answered(verdict(input.turn.heard), { source: 'cloud' }));
    await hybrid.h.start();
    await speak(hybrid.h, { startedAt: 10, endedAt: 11, draft: QUESTION });
    await goTo(hybrid.h, 18);
    expect(turnsOf(hybrid.h).map((t) => t.rulesMaySpeak)).toEqual([false]);

    const priv = session({ interviewMode: 'private' });
    await priv.h.start();
    await speak(priv.h, { startedAt: 10, endedAt: 11, draft: QUESTION });
    await goTo(priv.h, 18);
    expect(turnsOf(priv.h).map((t) => t.rulesMaySpeak)).toEqual([true]);
  });

  it('hybrid with every engine gone (the cloud refuses, no device): true, from the turn that found it gone', async () => {
    const { h } = session();
    // The default fake: the cloud brain is 'unavailable' here.
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, draft: QUESTION });
    await goTo(h, 18);
    await speak(h, { startedAt: 20, endedAt: 21, draft: LATER });
    await goTo(h, 28);
    expect(turnsOf(h).map((t) => t.rulesMaySpeak)).toEqual([true, true]);
    expect(systemLines(h)).not.toContain(GIVE_UP_LINE);
  });

  // Lead decision (second pass): offline is not "gone"; the rules never word a reaction in hybrid.
  it('hybrid while offline with no device: false; one attempt, then the offline system line; the next turn is read with it', async () => {
    const { h } = session();
    h.world.online = false;
    h.ai.on('interviewerTurn', () => { throw new AiMissError('interviewerTurn', 'cloud', 'offline', 'no network'); });
    h.policy.onTurn((event) => (event.brain ? { move: 'answer', say: REPLY } : { unanswered: true }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, draft: QUESTION });
    await goTo(h, 18);
    expect(turnsOf(h).map((t) => t.rulesMaySpeak)).toEqual([false]);
    expect(h.ai.callsOf('interviewerTurn')).toHaveLength(1);
    expect(systemLines(h)).toEqual([OFFLINE_LINE]);
    expect(h.speaker.spoken).toHaveLength(0);
    await speak(h, { startedAt: 30, endedAt: 31, draft: LATER });
    await goTo(h, 38);
    expect(turnsOf(h).at(-1)?.turn.text).toBe(`${QUESTION} ${LATER}`);
    expect(systemLines(h)).toEqual([OFFLINE_LINE, OFFLINE_LINE]);
  });
});

describe('wave 10, decision 3: an unanswered turn is asked again', () => {
  it('the second attempt is for the same turn, its words are said once, and "thinking" stays on between the attempts', async () => {
    const { h, thinking } = session();
    let n = 0;
    h.ai.on('interviewerTurn', (input) => {
      n += 1;
      return answered(verdict(input.turn.heard, n === 1 ? null : REPLY), { source: 'cloud' });
    });
    h.policy.onTurn((event) => (event.brain?.verdict.say ? { move: 'answer', say: event.brain.verdict.say } : { unanswered: true }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, draft: QUESTION });
    await goTo(h, 20);
    const turns = turnsOf(h);
    expect(turns).toHaveLength(2);
    expect(turns[0]?.turn.id).toBe(turns[1]?.turn.id);
    expect(turns[1]?.turn.text).toBe(turns[0]?.turn.text);
    expect(turns.map((t) => t.rulesMaySpeak)).toEqual([false, false]);
    expect(h.ai.callsOf('interviewerTurn')).toHaveLength(2);
    expect(interviewerLines(h).filter((l) => l === REPLY)).toHaveLength(1);
    expect(h.speaker.spoken.filter((s) => s.text === REPLY)).toHaveLength(1);
    expect(systemLines(h)).not.toContain(GIVE_UP_LINE);
    // One "thinking" span: on at the first call, off only after the answered dispatch.
    expect(thinking.filter((t) => t)).toHaveLength(1);
    expect(h.view().interviewer?.thinking).toBe(false);
  });

  // Wave 10b: a model answer came on the last attempt (silent here), so the line says "no answer yet".
  it('every attempt unanswered: routing.brain.attempts turn events, one system line, nothing said, and the next turn is read with it', async () => {
    const { h } = session();
    h.ai.on('interviewerTurn', (input) => answered(verdict(input.turn.heard, null), { source: 'cloud' }));
    h.policy.onTurn((event) => (event.turn.text.startsWith(QUESTION) && !event.turn.text.includes(LATER) ? { unanswered: true } : { move: 'answer', say: REPLY }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, draft: QUESTION });
    await goTo(h, 20);
    expect(turnsOf(h)).toHaveLength(DEFAULT_ROUTING.brain.attempts);
    expect(systemLines(h)).toEqual([NO_ANSWER_LINE]);
    expect(interviewerLines(h)).toEqual([]);
    expect(h.speaker.spoken).toHaveLength(0);
    expect(h.view().interviewer?.thinking).toBe(false);
    // 30 s later (far past the 5 s continuation window), the next turn is read with it.
    await speak(h, { startedAt: 50, endedAt: 51, draft: LATER });
    await goTo(h, 58);
    const last = turnsOf(h).at(-1);
    expect(last?.turn.text).toBe(`${QUESTION} ${LATER}`);
    expect(interviewerLines(h)).toEqual([REPLY]);
  });

  it('the attempts for one turn are one miss at most: two timeouts on one turn do not switch; the next turn\'s miss does', async () => {
    const { h } = session();
    h.ai.on('interviewerTurn', () => { throw new AiMissError('interviewerTurn', 'cloud', 'timeout', 'deadline'); });
    h.policy.onTurn(() => ({ unanswered: true }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, draft: QUESTION });
    await goTo(h, 20);
    expect(h.ai.callsOf('interviewerTurn')).toHaveLength(2);
    expect(h.view().interviewer).toMatchObject({ engine: 'cloud', lastSwitch: null });
    // The next turn is a new reading (joined, a new id): its miss is the second one.
    await speak(h, { startedAt: 40, endedAt: 41, draft: LATER });
    await goTo(h, 50);
    expect(h.view().interviewer).toMatchObject({ engine: 'rules', lastSwitch: { reason: 'misses' } });
  });

  it('a misses-only cloud: the second attempt is made after a timeout too, and the turn ends with the system line', async () => {
    const { h } = session();
    h.ai.on('interviewerTurn', () => { throw new AiMissError('interviewerTurn', 'cloud', 'badOutput', 'no words'); });
    h.policy.onTurn((event) => (event.brain ? { move: 'answer', say: REPLY } : { unanswered: true }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, draft: QUESTION });
    await goTo(h, 20);
    expect(h.ai.callsOf('interviewerTurn').map((c) => c.opts?.engines)).toEqual([['cloud'], ['cloud']]);
    expect(systemLines(h)).toEqual([GIVE_UP_LINE]);
    // Wave 10b: the second attempt is told the first came to nothing.
    expect(h.ai.callsOf('interviewerTurn').map((c) => c.input.retry)).toEqual([undefined, { say: null, why: WHY_MISSED }]);
    expect(h.speaker.spoken).toHaveLength(0);
  });

  it('the candidate speaks during the second attempt: it is stopped (no miss, no system line) and the next turn is read with this one', async () => {
    // A 6 s cloud deadline: the second attempt is still out when the candidate's next turn closes.
    const { h } = session({ routing: { brain: { ...DEFAULT_ROUTING.brain, cloudDeadlineMs: 6000 } } });
    const signals: AbortSignal[] = [];
    h.ai.on('interviewerTurn', async (input, opts) => {
      if (opts?.signal) signals.push(opts.signal);
      if (input.turn.heard.includes(LATER)) return answered(verdict(input.turn.heard), { source: 'cloud' });
      if (signals.length === 1) return answered(verdict(input.turn.heard, null), { source: 'cloud' });
      await after(h, opts?.deadlineMs ?? DEADLINE);
      throw new AiMissError('interviewerTurn', 'cloud', 'timeout', 'deadline');
    });
    h.policy.onTurn((event) => (event.turn.text.includes(LATER) ? { move: 'answer', say: REPLY } : { unanswered: true }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, draft: QUESTION });
    // The first attempt is answered at once (unanswered, 12.2 s); the second is still out (until
    // 18.2 s) when the candidate's next turn closes (about 15 s).
    await speak(h, { startedAt: 12.3, endedAt: 12.8, draft: LATER });
    await goTo(h, 20);
    expect(signals[1]?.aborted).toBe(true);
    expect(signals[2]?.aborted).toBe(true);
    expect(systemLines(h)).not.toContain(GIVE_UP_LINE);
    expect(h.view().interviewer).toMatchObject({ engine: 'cloud', lastSwitch: null });
    const last = turnsOf(h).at(-1);
    expect(last?.turn.text).toBe(`${QUESTION} ${LATER}`);
    expect(interviewerLines(h)).toEqual([REPLY]);
    expect(turnsOf(h).filter((t) => t.turn.text === QUESTION)).toHaveLength(1);
  });

  it('the candidate is talking when the last attempt comes back unanswered: no system line, the turn is read with theirs', async () => {
    const { h } = session();
    h.ai.on('interviewerTurn', async (input, opts) => {
      if (input.turn.heard.includes(LATER)) return answered(verdict(input.turn.heard), { source: 'cloud' });
      await after(h, opts?.deadlineMs ?? DEADLINE);
      throw new AiMissError('interviewerTurn', 'cloud', 'timeout', 'deadline');
    });
    h.policy.onTurn((event) => (event.turn.text.includes(LATER) ? { move: 'answer', say: REPLY } : { unanswered: true }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, draft: QUESTION });
    // Attempts from 12.2 s: the second ends at about 17.8 s, while this long turn is still open.
    await speak(h, { startedAt: 16, endedAt: 19, draft: LATER });
    await goTo(h, 26);
    expect(systemLines(h)).not.toContain(GIVE_UP_LINE);
    expect(turnsOf(h).at(-1)?.turn.text).toBe(`${QUESTION} ${LATER}`);
    expect(interviewerLines(h)).toEqual([REPLY]);
  });
});

describe('wave 10, decision 3: a cloud attempt is hedged', () => {
  it('no answer after hedgeAfterMs: the same request again, ending at the same deadline; the first good answer wins; one privacy row', async () => {
    const { h } = session();
    const calls: { atMs: number; deadlineMs: number | undefined; signal: AbortSignal | undefined }[] = [];
    h.ai.on('interviewerTurn', async (input, opts) => {
      calls.push({ atMs: h.clock.now(), deadlineMs: opts?.deadlineMs, signal: opts?.signal });
      if (calls.length === 1) {
        await after(h, DEADLINE);
        throw new AiMissError('interviewerTurn', 'cloud', 'timeout', 'deadline');
      }
      await after(h, 400);
      return answered(verdict(input.turn.heard), { source: 'cloud' });
    });
    h.policy.onTurn((event) => (event.brain ? { move: 'answer', say: event.brain.verdict.say } : { unanswered: true }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, draft: QUESTION });
    await goTo(h, 20);
    expect(calls).toHaveLength(2);
    const [first, second] = calls;
    expect((second?.atMs ?? 0) - (first?.atMs ?? 0)).toBe(HEDGE);
    expect(first?.deadlineMs).toBe(DEADLINE);
    expect(second?.deadlineMs).toBe(DEADLINE - HEDGE);
    expect(first?.signal?.aborted).toBe(true);
    expect(turnsOf(h)).toHaveLength(1);
    expect(turnsOf(h)[0]?.brain?.engine).toBe('cloud');
    expect(interviewerLines(h)).toEqual([REPLY]);
    expect(h.view().privacyLog.filter((e) => e.what === 'Interviewer turn')).toHaveLength(1);
  });

  it('both requests time out: one miss for the attempt (two such turns switch, not one) and one privacy row per attempt', async () => {
    const { h } = session();
    h.ai.on('interviewerTurn', async (_input, opts) => {
      await after(h, opts?.deadlineMs ?? DEADLINE);
      throw new AiMissError('interviewerTurn', 'cloud', 'timeout', 'deadline');
    });
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, draft: QUESTION });
    await goTo(h, 20);
    expect(h.ai.callsOf('interviewerTurn')).toHaveLength(2);
    expect(h.view().interviewer).toMatchObject({ engine: 'cloud', lastSwitch: null });
    expect(h.view().privacyLog.filter((e) => e.what === 'Interviewer turn')).toHaveLength(1);
    await speak(h, { startedAt: 30, endedAt: 31, draft: LATER });
    await goTo(h, 40);
    expect(h.view().interviewer).toMatchObject({ engine: 'rules', lastSwitch: { reason: 'misses' } });
  });

  it('a turn that needs no reply gets one request, no hedge, and a newer turn stops it at once', async () => {
    // A 6 s cloud deadline: the narration's request is still out when the question closes.
    const { h } = session({ routing: { brain: { ...DEFAULT_ROUTING.brain, cloudDeadlineMs: 6000 } } });
    const NARRATION = 'so the table starts at zero';
    h.policy.briefPatch = (request) => (request.turn.text === NARRATION ? SILENT : MUST);
    const calls: { heard: string; atMs: number; signal: AbortSignal | undefined }[] = [];
    h.ai.on('interviewerTurn', async (input, opts) => {
      calls.push({ heard: input.turn.heard, atMs: h.clock.now(), signal: opts?.signal });
      if (input.turn.heard === NARRATION) {
        await after(h, opts?.deadlineMs ?? DEADLINE);
        throw new AiMissError('interviewerTurn', 'cloud', 'timeout', 'deadline');
      }
      return answered(verdict(input.turn.heard), { source: 'cloud' });
    });
    h.policy.onTurn((event) => (event.brain?.verdict.say ? { move: 'answer', say: event.brain.verdict.say } : {}));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, draft: 'so the table starts at zero' });
    // The narration closes and its request goes out; the question starts after that close.
    for (let t = 11.1; t < 16 && calls.length === 0; t += 0.1) await goTo(h, t);
    const start = h.clock.now() / 1000;
    await speak(h, { startedAt: start + 0.3, endedAt: start + 0.8, draft: QUESTION });
    await goTo(h, start + 8);
    const narration = calls.filter((c) => c.heard === NARRATION);
    expect(narration).toHaveLength(1);
    expect(narration[0]?.signal?.aborted).toBe(true);
    const question = calls.find((c) => c.heard.includes(QUESTION));
    // The question's call starts within a poll of the question's close, not after the narration's 6 s.
    const closed = h.view().lines.find((l) => l.who === 'you' && l.text.includes(QUESTION));
    expect(closed).toBeDefined();
    expect((question?.atMs ?? Infinity) - (narration[0]?.atMs ?? 0)).toBeLessThan(4000);
    // The stopped narration is read with the question (as a reply that was not said would be).
    expect(question?.heard).toBe(`${NARRATION} ${QUESTION}`);
    expect(interviewerLines(h)).toEqual([REPLY]);
    expect(h.view().interviewer).toMatchObject({ engine: 'cloud', lastSwitch: null });
  });
});

describe('wave 10, review M1: with routing.deviceBrain true, the device answers must-reply turns while the cloud is off', () => {
  it('cloud timeouts at its deadline, a working device, five must-reply questions 10 s apart: after the switch the device answers', async () => {
    const { h } = session({ onDevice: 'available', routing: { deviceBrain: true } });
    h.ai.on('interviewerTurn', async (input, opts) => {
      const engine = opts?.engines?.[0];
      if (engine === 'cloud') {
        await after(h, opts?.deadlineMs ?? DEADLINE);
        throw new AiMissError('interviewerTurn', 'cloud', 'timeout', 'deadline');
      }
      return answered(verdict(input.turn.heard), { source: 'on_device' });
    });
    h.policy.onTurn((event) => (event.brain ? { move: 'answer', say: event.brain.verdict.say } : {}));
    await h.start();
    const words = ['can the amount be zero', 'are the coins sorted', 'is a coin ever negative', 'can coins repeat', 'is the answer unique'];
    for (const [i, draft] of words.entries()) {
      await speak(h, { startedAt: 10 + 10 * i, endedAt: 11 + 10 * i, draft });
      await goTo(h, 19 + 10 * i);
    }
    const engines = turnsOf(h).map((t) => t.brain?.engine ?? null);
    expect(engines.slice(2)).toEqual(['device', 'device', 'device']);
    expect(h.view().interviewer).toMatchObject({ engine: 'device', lastSwitch: { from: 'cloud', to: 'device', reason: 'misses' } });
  });
});

describe('wave 10b: a later attempt tells the model what was not used, and why; the system line says which', () => {
  it('refused words: the second attempt carries them and the policy\'s reason; both refused: "no answer to that yet"', async () => {
    const { h } = session();
    const WORDS = 'Try a table of the fewest coins.';
    const WHY = 'gives a hint that is not allowed';
    h.ai.on('interviewerTurn', (input) => answered(verdict(input.turn.heard, WORDS), { source: 'cloud' }));
    h.policy.onTurn(() => ({ unanswered: true, unansweredWhy: WHY }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, draft: QUESTION });
    await goTo(h, 20);
    expect(h.ai.callsOf('interviewerTurn').map((c) => c.input.retry)).toEqual([undefined, { say: WORDS, why: WHY }]);
    expect(systemLines(h)).toEqual([NO_ANSWER_LINE]);
    expect(h.speaker.spoken).toHaveLength(0);
  });

  it('a silent verdict and no reason from the policy: "said nothing although a reply is owed", and the second answer is said', async () => {
    const { h } = session();
    let n = 0;
    h.ai.on('interviewerTurn', (input) => {
      n += 1;
      return answered(verdict(input.turn.heard, n === 1 ? null : REPLY), { source: 'cloud' });
    });
    h.policy.onTurn((event) => (event.brain?.verdict.say ? { move: 'answer', say: event.brain.verdict.say } : { unanswered: true, unansweredWhy: null }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, draft: QUESTION });
    await goTo(h, 20);
    expect(h.ai.callsOf('interviewerTurn').map((c) => c.input.retry)).toEqual([undefined, { say: null, why: WHY_SILENT }]);
    expect(interviewerLines(h)).toEqual([REPLY]);
    expect(systemLines(h)).toEqual([]);
  });

  it('a hedged request carries the same input as its attempt: none on the first, the same retry note on the second', async () => {
    const { h } = session();
    const WHY = 'writes code';
    h.ai.on('interviewerTurn', async (_input, opts) => {
      await after(h, opts?.deadlineMs ?? DEADLINE);
      throw new AiMissError('interviewerTurn', 'cloud', 'timeout', 'deadline');
    });
    h.policy.onTurn(() => ({ unanswered: true, unansweredWhy: WHY }));
    await h.start();
    await speak(h, { startedAt: 10, endedAt: 11, draft: QUESTION });
    await goTo(h, 20);
    // Two attempts, each hedged: four requests.
    expect(h.ai.callsOf('interviewerTurn').map((c) => c.input.retry)).toEqual([undefined, undefined, { say: null, why: WHY }, { say: null, why: WHY }]);
    // The last attempt was a miss: "could not answer in time".
    expect(systemLines(h)).toEqual([GIVE_UP_LINE]);
  });
});
