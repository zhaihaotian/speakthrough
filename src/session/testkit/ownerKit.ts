// The owner's-scenario kit (ported from the wave-5/6 verifier): the REAL controller + REAL policy +
// REAL rule-only client, fakes for clock, mic, voice and runner. Track S: hearing returns what the scenario says was spoken in the clip's
// range (or a scripted wordless answer); the brain is a scenario function or a miss. Track R: every
// model call misses (the brain with 'unavailable': no model engine can be asked, so layer 1 words
// the replies). Every interview runs in hybrid, the only mode since wave 11.
import { AiMissError, DEFAULT_ROUTING } from '@/contracts';
import type { AiClient, BrainVerdict, CreatePolicy, Policy, PolicyEvent, Decision, RunOpts, TaskIO, TaskName } from '@/contracts';
import { TurnReadings } from '@/app/evidenceReplayBrain';
import { DEFLECTION, avoidTerms, clarificationFacts, guardTerms, safeAnswer } from '@/session/clarify';
import { createFakeAiClient } from '@/ai/fake';
import { createPolicy } from '@/session/policy';
import { EVIDENCE_STYLE, JUDGE_V1, JUDGE_V2 } from '@/session/fixtures/evidenceCoinChange';
import { answered } from './fakes';
import type { Deferred } from './fakes';
import { setup } from './harness';
import { COIN_CHANGE, goTo } from './v3';

export const WORD_SEC = 0.35;
const TASKS: TaskName[] = [
  'classifyUtterance', 'classifyApproach', 'answerClarification', 'interviewerReply', 'pickHint', 'polishEnglish',
  'howToSay', 'pickFollowUp', 'reviewCode', 'finalReport', 'hearTurn', 'interviewerTurn',
];

export interface Opts {
  track: 'S' | 'R';
  /**
   * Wave 11 (track S): no model engine can be asked. Every interviewerTurn call misses with
   * 'unavailable' from the start, so layer 1 words the replies while the device still hears each
   * turn (what Private mode gave before wave 11). Track R always behaves so.
   */
  noModel?: boolean;
  headphones?: boolean;
  gate?: boolean;
  /** The model's verdict; null = no verdict (a miss, or `echo`'s); an Error = this turn's call fails with it. */
  brain?: (input: TaskIO['interviewerTurn']['in']) => BrainVerdict | Error | null;
  /**
   * Wave 10: in hybrid mode layer 1 no longer words a reaction, so a timing scenario needs a model
   * that answers. `echo` (track S): a turn `brain` leaves without a verdict gets one that agrees
   * with layer 1 (its reading from the brief request, and the brief's fallback words as `say`),
   * the same model as the app replay's default for unscripted turns (evidenceReplayBrain.ts).
   */
  echo?: boolean;
}


export interface Voiced { from: number; to: number; text: string; worded: boolean }
export interface Play { text: string; from: number; to: number | null; audible: boolean }

/**
 * Wave 10: a model that answers one question in its own words (the turn whose heard text contains
 * `fragment` and nothing much more). In hybrid mode a question about the problem is no longer answered
 * by the clarifier from a turn event, so a scenario that opens with one needs the model's answer.
 */
export function answers(fragment: string, say: string): (input: TaskIO['interviewerTurn']['in']) => BrainVerdict | null {
  return (input) => {
    const heard = input.turn.heard || input.turn.draft;
    if (!heard.includes(fragment) || heard.split(/\s+/).length > fragment.split(/\s+/).length + 3) return null;
    return {
      heard, kind: 'question', also: [], answersPending: false, approach: null, time: null, space: null, edgeIds: [],
      answerValue: null, lineRefs: [], act: 'reply', say, intent: 'answer', guardNote: null,
    };
  };
}

function defer(): Deferred<void> {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve } as unknown as Deferred<void>;
}

export function build(o: Opts) {
  let policyRef: Policy | null = null;
  const readings = new TurnReadings();
  const steps: { at: number; ev: PolicyEvent; d: Decision }[] = [];
  const recording: CreatePolicy = (init) => {
    const real = createPolicy(init);
    policyRef = real;
    return {
      dispatch(event) { const d = real.dispatch(event); steps.push({ at: event.at, ev: event, d }); return d; },
      view: () => real.view(),
      brief: (r) => { readings.note(r.turn); return real.brief(r); },
    };
  };
  const h = setup({
    problem: COIN_CHANGE, style: EVIDENCE_STYLE, headphones: o.headphones ?? false,
    interviewMode: 'hybrid',
    onDeviceAudio: o.track === 'S' ? 'available' : 'unavailable',
    onDevice: o.track === 'S' ? 'available' : 'unsupported',
    createPolicy: recording,
    routing: o.track === 'S' ? { brain: { ...DEFAULT_ROUTING.brain, missesBeforeSwitch: 50 } } : {},
  });
  const sec = () => h.clock.now() / 1000;
  const calls: { task: string; at: number }[] = [];
  const ruleOnly: AiClient = createFakeAiClient({ meter: { record() {}, privacy() {} } as never, sessionClock: sec });
  for (const task of TASKS) {
    h.ai.on(task, (async (input: unknown, runOpts: RunOpts | undefined) => {
      calls.push({ task, at: sec() });
      const r = await ruleOnly.run(task, input as never, runOpts);
      return answered(r.value, { source: r.source, latencyMs: r.latencyMs });
    }) as never);
  }
  const voiced: Voiced[] = [];
  /** What the device "hears" for wordless voice (track S). */
  const wordlessHeard: { from: number; to: number; text: string }[] = [];
  if (o.track === 'S') {
    h.ai.on('hearTurn', async (input) => {
      calls.push({ task: 'hearTurn', at: sec() });
      const [from, to] = (await input.audio.text()).split('-').map(Number) as [number, number];
      const inClip = [...voiced.filter((v) => v.worded), ...wordlessHeard.map((w) => ({ ...w, worded: true }))]
        .filter((v) => v.from * 1000 >= from - 600 && v.from * 1000 < to);
      if (inClip.length === 0) throw new AiMissError('hearTurn', 'device', 'badOutput', 'nothing in clip');
      return answered({ text: inClip.map((v) => v.text).join(' '), lang: 'en' as const, original: null }, { source: 'on_device', latencyMs: 400 });
    });
    // The rule-only clarifier's answer, kept as safe as the session keeps it (as the app replay does).
    const clarify = async (question: string): Promise<string> => {
      const result = await ruleOnly.run('answerClarification', {
        question, recent: [], statement: COIN_CHANGE.statement, examples: COIN_CHANGE.examples.map((e) => `${e.input} → ${e.output}`),
        facts: clarificationFacts(COIN_CHANGE), avoid: avoidTerms(COIN_CHANGE), secLeft: null,
      });
      return safeAnswer(question, result.value.answer, COIN_CHANGE, guardTerms(COIN_CHANGE)) ?? DEFLECTION;
    };
    h.ai.on('interviewerTurn', async (input, runOpts) => {
      calls.push({ task: 'interviewerTurn', at: sec() });
      const engine = runOpts?.engines?.[0] ?? 'cloud';
      if (o.noModel) throw new AiMissError('interviewerTurn', engine, 'unavailable', 'no model engine here');
      const own = o.brain?.(input) ?? null;
      if (own instanceof Error) throw own;
      const v = own ?? (o.echo ? await readings.verdict(input, clarify) : null);
      if (!v) throw new AiMissError('interviewerTurn', engine, 'badOutput', 'no script');
      return answered(v, { source: 'cloud', latencyMs: 1200 });
    });
  }
  h.speech.audio = { capture: o.track === 'S' ? 'live' : 'recogniserOnly', trackFed: o.track === 'S', punctuation: false, reason: null };
  if (o.track === 'R') h.speech.clipResult = null;
  h.runner.judgeOutcomes = [JUDGE_V1, JUDGE_V2];
  h.runner.check = async (code: string) => { h.runner.checked.push(code); return { ok: true, line: null, message: null }; };
  if (o.gate) h.speech.startGate = defer() as never;

  h.speaker.auto = false;
  const speakNow = h.speaker.speak.bind(h.speaker);
  const plays: Play[] = [];
  let playing = 0;
  h.speaker.speak = (text, so) => {
    const p = speakNow(text, so);
    const rec: Play = { text, from: sec(), to: null, audible: true };
    plays.push(rec);
    void p.then((info) => { rec.to = sec(); if (info.voice === 'none') rec.audible = false; });
    playing += 1;
    const mine = playing;
    const ms = Math.max(1000, Math.round(text.split(/\s+/).length * WORD_SEC * 1000));
    const handle = h.clock.setInterval(() => { h.clock.clearInterval(handle); if (playing === mine && h.speaker.playing) h.speaker.finish(); }, ms);
    return p;
  };
  const closedAt = new Map<string, number>();
  const appearedAt = new Map<string, number>();
  h.session.subscribe(() => {
    for (const line of h.session.getState().lines) {
      if (!appearedAt.has(line.id)) appearedAt.set(line.id, sec());
      if (line.who === 'you' && !line.open && !closedAt.has(line.id)) closedAt.set(line.id, sec());
    }
  });

  /** Says `text` from `at`, 0.4 s per word; the recogniser shows the first word at once, the segment at the end. */
  async function say(at: number, text: string): Promise<number> {
    await goTo(h, at);
    const end = at + Math.max(0.6, text.split(/\s+/).length * 0.4);
    voiced.push({ from: at, to: end, text, worded: true });
    h.speech.voiceOn();
    h.speech.interim(text.split(/\s+/)[0] ?? '');
    await goTo(h, end);
    h.speech.segment(text);
    h.speech.interim('');
    h.speech.voiceOff();
    await h.settle();
    return end;
  }
  /** Voice with no word shown (recogniser misses it). */
  async function voiceOnly(at: number, dur: number, heardAs: string | null): Promise<number> {
    await goTo(h, at);
    voiced.push({ from: at, to: at + dur, text: heardAs ?? '(no words)', worded: false });
    if (heardAs) wordlessHeard.push({ from: at, to: at + dur, text: heardAs });
    h.speech.voiceOn();
    await goTo(h, at + dur);
    h.speech.voiceOff();
    await h.settle();
    return at + dur;
  }
  const playingNow = () => plays.some((p) => p.to === null);
  /** Waits until no line plays and nothing is open, then `quiet` s more; returns the time. Caps at `cap`. */
  async function waitQuiet(quiet: number, cap: number): Promise<number> {
    let t = sec();
    while (t < cap) {
      t = Math.round((t + 0.1) * 10) / 10;
      await goTo(h, t);
      const lastLine = Math.max(0, ...h.view().lines.filter((l) => l.who === 'interviewer').map((l) => appearedAt.get(l.id) ?? 0));
      const lastEnd = Math.max(lastLine, ...plays.map((p) => p.to ?? 1e9));
      if (!playingNow() && !h.view().turnOpen && t - lastEnd >= quiet) return t;
    }
    return t;
  }

  function timeline(): string[] {
    const rows: { t: number; s: string }[] = [];
    for (const l of h.view().lines) {
      const at = appearedAt.get(l.id) ?? l.t;
      if (l.who === 'you') rows.push({ t: at, s: `you      ${l.text}${l.heardAs ? `  [heardAs: ${l.heardAs}]` : ''}  (line shown ${at.toFixed(1)}, closed ${closedAt.get(l.id)?.toFixed(1) ?? 'open'})` });
      else rows.push({ t: at, s: `${l.who.padEnd(8)} ${l.text}` });
    }
    for (const p of plays) rows.push({ t: p.from, s: `  [voice ${p.from.toFixed(1)}-${p.to?.toFixed(1) ?? '…'}${p.audible ? '' : ' silent'}] ${p.text}` });
    for (const v of voiced) rows.push({ t: v.from, s: `  [mic ${v.from.toFixed(1)}-${v.to.toFixed(1)}${v.worded ? '' : ' NO WORDS'}] ${v.text}` });
    return rows.sort((a, b) => a.t - b.t).map((r) => `${r.t.toFixed(1).padStart(6)}  ${r.s}`);
  }

  /** Per candidate line: end of speech, close, first interviewer line after it, delay, talked over? */
  function metrics(): string[] {
    const out: string[] = [];
    const lines = h.view().lines;
    lines.forEach((l, i) => {
      if (l.who !== 'you') return;
      const close = closedAt.get(l.id) ?? null;
      const shown = appearedAt.get(l.id) ?? l.t;
      const v = [...voiced].reverse().find((x) => x.from <= (close ?? shown) + 0.01 && (x.text === l.text || x.text === l.heardAs || (l.heardAs ?? l.text).includes(x.text) || x.text.includes(l.text)));
      const typed = l.typed === true || !v || (close !== null && v.to < shown - 1);
      const endSpeech = typed ? shown : v!.to;
      const next = lines.slice(i + 1).find((x) => x.who === 'interviewer');
      const nextYou = lines.slice(i + 1).find((x) => x.who === 'you');
      const replyAt = next && (!nextYou || (appearedAt.get(next.id) ?? 0) <= (appearedAt.get(nextYou.id) ?? 0)) ? appearedAt.get(next.id) ?? next.t : null;
      out.push(`${typed ? 'typed ' : 'spoken'} "${l.text}" end=${endSpeech.toFixed(1)} close=${close?.toFixed(1) ?? '-'} reply=${replyAt?.toFixed(1) ?? 'NONE'} delay=${replyAt === null ? '-' : (replyAt - endSpeech).toFixed(1)}s ${next && replyAt !== null ? `"${next.text}"` : ''}`);
    });
    // talked over: an audible playback that starts while the candidate's voice is on
    for (const p of plays) {
      if (!p.audible) continue;
      const over = voiced.find((v) => p.from > v.from + 0.05 && p.from < v.to - 0.05);
      if (over) out.push(`TALKED OVER: line at ${p.from.toFixed(1)} "${p.text}" during voice ${over.from}-${over.to} "${over.text}"`);
    }
    const texts = h.view().lines.filter((l) => l.who === 'interviewer').map((l) => l.text);
    const dup = texts.filter((t, i) => texts.indexOf(t) !== i);
    if (dup.length) out.push(`SAID TWICE: ${JSON.stringify(dup)}`);
    return out;
  }

  return { h, sec, say, voiceOnly, waitQuiet, timeline, metrics, plays, voiced, calls, steps, closedAt, appearedAt, policy: () => policyRef as unknown as Policy };
}
