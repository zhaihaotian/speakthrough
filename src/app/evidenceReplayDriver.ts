// Test helper for the integration replay (evidenceReplay.test.ts): the owner's evidence session
// (src/session/fixtures/evidenceCoinChange.ts) through the REAL session controller, the REAL policy
// and the REAL rule-only AI client (layer 1), with fakes only for the clock, the microphone, the
// voice, Chinese help, the runner's results and the two model tasks.
// - Track S: hearing gives the segments' `heard` text; the brain is `scriptedBrainTurn` (a miss on
//   the turns the fixture does not script).
// - Track R: every model call misses (the rule-only client: hearTurn and interviewerTurn are
//   'unavailable'); no audio capture, so the draft stands and Chinese goes through the Translator.

import { AiMissError, DEFAULT_ROUTING } from '@/contracts';
import type {
  AiClient, BrainEngine, BrainVerdict, CreatePolicy, Decision, PolicyEvent, TaskIO, Policy, RoutingPolicy, RunOpts,
  SyntaxCheck, TaskName, TranscriptLine, TurnBrief,
} from '@/contracts';
import { createFakeAiClient } from '@/ai/fake';
import { createPolicy } from '@/session/policy';
import {
  CODE_AT_464_NO_COLON, CODE_AT_464_PARSES, CODE_V1, EVIDENCE_CODE_EVENTS, EVIDENCE_DONE_BUTTON_AT,
  EVIDENCE_SEGMENTS, EVIDENCE_SETUP, EVIDENCE_STYLE, EVIDENCE_TURNS, EVIDENCE_ZH_HOLD, JUDGE_V1, JUDGE_V2,
  SYNTAX_AT_464_NO_COLON, scriptedBrainTurn, turnText,
} from '@/session/fixtures/evidenceCoinChange';
import { answered } from '@/session/testkit/fakes';
import { setup } from '@/session/testkit/harness';
import type { Harness } from '@/session/testkit/harness';
import { COIN_CHANGE, goTo, speak } from '@/session/testkit/v3';

export type Track = 'S' | 'R';

/** Seconds of playback per word of an interviewer line (a calm TTS voice). */
export const WORD_SEC = 0.35;

export interface ReplayOptions {
  track: Track;
  /** The editor at t=464: line 11 parses (12a, default) or lacks its colon (12b). */
  code?: 'parses' | 'noColon';
  /** Stop the replay at this time (seconds). Default 600. */
  until?: number;
  /** Segments to leave out (by index). */
  skipSegments?: readonly number[];
  /** The Done button at EVIDENCE_DONE_BUTTON_AT. Default true. */
  doneButton?: boolean;
  /** Hold-key Chinese help at 112–127 (item 3). Default true. */
  zhHold?: boolean;
  /** The mode chosen on Setup. Default 'hybrid' (the evidence session). */
  interviewMode?: 'hybrid' | 'private';
  /** Routing overrides (merged over the track's). */
  routing?: Partial<RoutingPolicy>;
  /** The browser has a voice that runs on the device (wave 4, decision 2). Default true. */
  deviceVoice?: boolean;
  /**
   * Track S: replaces the brain's answer for a turn. Return a verdict (it still goes through the
   * session and the policy), an error to throw (a miss), or undefined to keep the fixture's.
   */
  brain?: (ctx: { lastSeg: number | null; engine: BrainEngine; scripted: BrainVerdict | null; input: TaskIO['interviewerTurn']['in'] }) => BrainVerdict | Error | undefined;
}

export interface PolicyStep {
  at: number;
  clockSec: number;
  event: PolicyEvent;
  decision: Decision;
  /** The time complexity the policy holds as stated, right after this decision (null: none yet). */
  timeClaim: string | null;
}

export interface BriefStep {
  at: number;
  turnText: string;
  brief: TurnBrief;
}

export interface Replay {
  h: Harness;
  track: Track;
  steps: PolicyStep[];
  briefs: BriefStep[];
  /** Clock seconds at which each candidate line closed (by line id). */
  closedAt: Map<string, number>;
  /** Every model call that reached the client, with the clock second it was made. */
  calls: { task: TaskName; opts: RunOpts | undefined; atSec: number }[];
  /** The policy at the end. */
  policy: () => Policy;
  /** The view's `interviewer.thinking` was true at some point (the brain ran). */
  thinkingSeen: boolean;
  /** Every line the speaker was given, with the clock seconds its playback started and ended. */
  playback: Playback[];
}

export interface Playback {
  /** The text the speaker got (not the transcript's). */
  text: string;
  localOnly: boolean;
  deviceOnly: boolean;
  /** false: the speaker played nothing (voice 'none': text only, or muted). */
  audible: boolean;
  from: number;
  /** null: still playing when the replay stopped. */
  to: number | null;
}

/** The Chinese words of the evidence session, as a translator would give them. */
const ZH_WORDS: Readonly<Record<string, string>> = { '你 的': 'your', '你的': 'your' };

/** Translates the runs of Han characters in a mixed draft and keeps the English words. */
export function translateHanRuns(mixed: string): string {
  return mixed.replace(/[\u4e00-\u9fff](?:\s*[\u4e00-\u9fff])*/gu, (run) => ZH_WORDS[run] ?? ZH_WORDS[run.replace(/\s+/g, '')] ?? run);
}

/** The turn (by its last segment) whose draft is `draft`; null for anything else. */
export function lastSegOfDraft(draft: string): number | null {
  for (const turn of EVIDENCE_TURNS) {
    const last = turn[turn.length - 1] ?? -1;
    if (turnText(last, 'draft') === draft) return last;
  }
  return null;
}

/**
 * The segments whose audio lies inside a clip (the fake clip names its range in ms): hearing gives
 * exactly their `heard` text, never words the candidate has not said yet.
 */
async function segmentsOfClip(audio: Blob): Promise<number[]> {
  const [from, to] = (await audio.text()).split('-').map(Number);
  if (from === undefined || to === undefined) return [];
  const out: number[] = [];
  EVIDENCE_SEGMENTS.forEach((seg, i) => {
    // A segment belongs to the clip (or the 30 s piece) its speech starts in.
    if (seg.startedAt * 1000 >= from - 1000 && seg.startedAt * 1000 < to) out.push(i);
  });
  return out;
}

const TASKS: TaskName[] = [
  'classifyUtterance', 'classifyApproach', 'answerClarification', 'interviewerReply', 'pickHint', 'polishEnglish',
  'howToSay', 'pickFollowUp', 'reviewCode', 'finalReport', 'hearTurn', 'interviewerTurn',
];

export async function replayEvidence(opts: ReplayOptions): Promise<Replay> {
  const { track } = opts;
  const until = opts.until ?? 600;
  const steps: PolicyStep[] = [];
  const briefs: BriefStep[] = [];
  let policyRef: Policy | null = null;
  let clockSec = (): number => 0;
  const recording: CreatePolicy = (init) => {
    const real = createPolicy(init);
    policyRef = real;
    return {
      dispatch(event) {
        const decision = real.dispatch(event);
        steps.push({ at: event.at, clockSec: clockSec(), event, decision, timeClaim: real.view().complexity.time });
        return decision;
      },
      view: () => real.view(),
      brief(request) {
        const brief = real.brief(request);
        briefs.push({ at: request.at, turnText: request.turn.text, brief });
        return brief;
      },
    };
  };

  const h = setup({
    problem: COIN_CHANGE,
    style: EVIDENCE_STYLE,
    headphones: EVIDENCE_SETUP.headphones,
    interviewMode: opts.interviewMode ?? 'hybrid',
    onDeviceAudio: track === 'S' ? 'available' : 'unavailable',
    onDevice: track === 'S' ? 'available' : 'unsupported',
    createPolicy: recording,
    // Track S scripts the brain only on the fixture's turns; a miss on the others is "not called
    // or missed" (acceptance.md), not a failing cloud, so it must not switch the engine.
    routing: { ...(track === 'S' ? { brain: { ...DEFAULT_ROUTING.brain, missesBeforeSwitch: 5 } } : {}), ...opts.routing },
  });
  clockSec = () => h.clock.now() / 1000;
  const calls: Replay['calls'] = [];

  // ---- AI: the real rule-only client for everything, the fixture for the two model tasks on S.
  const ruleOnly: AiClient = createFakeAiClient({ meter: { record() {}, privacy() {} } as never, sessionClock: clockSec });
  for (const task of TASKS) {
    const delegate = async (input: unknown, runOpts: RunOpts | undefined) => {
      calls.push({ task, opts: runOpts, atSec: clockSec() });
      const result = await ruleOnly.run(task, input as never, runOpts);
      return answered(result.value, { source: result.source, latencyMs: result.latencyMs });
    };
    h.ai.on(task, delegate as never);
  }
  if (track === 'S') {
    h.ai.on('hearTurn', async (input, runOpts) => {
      calls.push({ task: 'hearTurn', opts: runOpts, atSec: clockSec() });
      if (input.purpose === 'zhHold') {
        const { zh, en } = EVIDENCE_ZH_HOLD.sample;
        return answered({ text: en, lang: 'zh' as const, original: zh }, { source: 'on_device', latencyMs: 600 });
      }
      const segs = await segmentsOfClip(input.audio);
      if (segs.length === 0) throw new AiMissError('hearTurn', 'device', 'badOutput', 'no fixture segment in this clip');
      const pick = (which: 'heard' | 'draft') => segs.map((i) => EVIDENCE_SEGMENTS[i]?.[which] ?? '').join(' ');
      const lang = segs.some((i) => EVIDENCE_SEGMENTS[i]?.lang !== 'en') ? 'mixed' as const : 'en' as const;
      return answered({ text: pick('heard'), lang, original: lang === 'en' ? null : pick('draft') }, { source: 'on_device', latencyMs: 400 });
    });
    h.ai.on('interviewerTurn', (input, runOpts) => {
      calls.push({ task: 'interviewerTurn', opts: runOpts, atSec: clockSec() });
      const engine = runOpts?.engines?.[0] ?? 'cloud';
      const lastSeg = lastSegOfDraft(input.turn.draft);
      const brain = lastSeg === null ? null : scriptedBrainTurn(lastSeg, { code: opts.code ?? 'parses', engine });
      const override = opts.brain?.({ lastSeg, engine, scripted: brain?.verdict ?? null, input });
      if (override instanceof Error) throw override;
      const verdict = override ?? brain?.verdict;
      if (!verdict) throw new AiMissError('interviewerTurn', engine, 'badOutput', 'not scripted for this turn');
      return answered(verdict, { source: engine === 'cloud' ? 'cloud' : 'on_device', latencyMs: brain?.latencyMs ?? 1200 });
    });
  }

  // ---- devices
  h.speech.audio = { capture: track === 'S' ? 'live' : 'recogniserOnly', trackFed: track === 'S', punctuation: false, reason: null };
  if (track === 'R') h.speech.clipResult = null;
  h.runner.judgeOutcomes = [JUDGE_V1, JUDGE_V2];
  const code464 = opts.code === 'noColon' ? CODE_AT_464_NO_COLON : CODE_AT_464_PARSES;
  const syntaxOf = (code: string): SyntaxCheck =>
    code === CODE_AT_464_NO_COLON ? { ...SYNTAX_AT_464_NO_COLON } : { ok: true, line: null, message: null };
  // The runner's check answers for the editor's text at the time of the turn.
  h.runner.check = async (code: string) => {
    h.runner.checked.push(code);
    return syntaxOf(code);
  };
  h.zh.hold = track === 'S'
    ? { zh: EVIDENCE_ZH_HOLD.sample.zh, en: null, clip: new Blob(['zh-hold'], { type: 'audio/wav' }), durationMs: 15_000 }
    : { zh: EVIDENCE_ZH_HOLD.sample.zh, en: null, clip: null, durationMs: 15_000 };
  h.zh.translations = { [EVIDENCE_ZH_HOLD.sample.zh]: EVIDENCE_ZH_HOLD.sample.en };
  // Track R: the draft of the turn said partly in Chinese goes through the Translator. Like the
  // real one, it translates the Chinese words and leaves the English as it is (ACC-m8): it cannot
  // know the fixture's guess of what was meant.
  const translateNow = h.zh.translate.bind(h.zh);
  h.zh.translate = async (zh: string) => {
    const out = await translateNow(zh);
    return zh in h.zh.translations ? out : translateHanRuns(zh);
  };

  // The voice plays each line for WORD_SEC per word on the fake clock. Each playback is recorded
  // from its real start to its real end (finished, cut off, or replaced), not the decision time.
  h.speaker.auto = false;
  h.speaker.hasDeviceVoice = opts.deviceVoice ?? true;
  const speakNow = h.speaker.speak.bind(h.speaker);
  const playback: Playback[] = [];
  let playing = 0;
  h.speaker.speak = (text, speakOpts) => {
    const promise = speakNow(text, speakOpts);
    const rec: Playback = {
      text, localOnly: speakOpts?.localOnly === true, deviceOnly: speakOpts?.deviceOnly === true, audible: true, from: clockSec(), to: null,
    };
    playback.push(rec);
    void promise.then((info) => {
      rec.to = clockSec();
      if (info.voice === 'none') rec.audible = false;
    });
    playing += 1;
    const mine = playing;
    const ms = Math.max(1000, Math.round(text.split(/\s+/).length * WORD_SEC * 1000));
    const handle = h.clock.setInterval(() => {
      h.clock.clearInterval(handle);
      if (playing === mine && h.speaker.playing) h.speaker.finish();
    }, ms);
    return promise;
  };

  const closedAt = new Map<string, number>();
  const openIds = new Set<string>();
  let thinkingSeen = false;
  h.session.subscribe(() => {
    if (h.session.getState().interviewer?.thinking) thinkingSeen = true;
    for (const line of h.session.getState().lines) {
      if (line.who !== 'you') continue;
      if (line.open) openIds.add(line.id);
      else if (!closedAt.has(line.id)) closedAt.set(line.id, clockSec());
    }
  });

  // ---- the timeline
  type Ev = { at: number; run: () => Promise<void> };
  const events: Ev[] = [];
  const add = (at: number, run: () => Promise<void> | void): void => {
    if (at <= until) events.push({ at, run: async () => { await goTo(h, at); await run(); await h.settle(); } });
  };
  EVIDENCE_SEGMENTS.forEach((seg, i) => {
    if (opts.skipSegments?.includes(i)) return;
    if (seg.startedAt <= until) events.push({ at: seg.startedAt, run: () => speak(h, seg) });
  });
  for (const ev of EVIDENCE_CODE_EVENTS) {
    const code = ev.at === 464 ? code464 : ev.code ?? CODE_V1.split('\n').slice(0, 6).join('\n');
    add(ev.at, () => h.actions.setCode(code));
  }
  if (opts.doneButton !== false) add(EVIDENCE_DONE_BUTTON_AT, () => h.actions.done());
  if (opts.zhHold !== false) {
    add(EVIDENCE_ZH_HOLD.startedAt, () => h.actions.zhBegin());
    add(EVIDENCE_ZH_HOLD.endedAt, () => h.actions.zhEnd());
  }
  events.sort((a, b) => a.at - b.at);

  await h.start();
  for (const ev of events) await ev.run();
  await goTo(h, until);
  await h.settle();
  return { h, track, steps, briefs, closedAt, calls, playback, policy: () => policyRef as unknown as Policy, get thinkingSeen() { return thinkingSeen; } };
}

// ---- reading a replay ------------------------------------------------------------------------

export type TurnStep = PolicyStep & { event: Extract<PolicyEvent, { kind: 'turn' }> };

export function turnSteps(r: Replay): TurnStep[] {
  return r.steps.filter((s): s is TurnStep => s.event.kind === 'turn');
}

/** The 'turn' dispatch of the turn ending with segment `lastSeg` (by its draft). */
export function turnStep(r: Replay, lastSeg: number): TurnStep | undefined {
  return turnSteps(r).find((s) => lastSegOfDraft(s.event.turn.draft) === lastSeg);
}

export function lines(r: Replay): TranscriptLine[] {
  return r.h.view().lines;
}

export function interviewerLines(r: Replay): TranscriptLine[] {
  return lines(r).filter((l) => l.who === 'interviewer');
}

/** Interviewer lines whose time lies in [from, to) seconds. */
export function interviewerBetween(r: Replay, from: number, to: number): TranscriptLine[] {
  return interviewerLines(r).filter((l) => l.t >= from && l.t < to);
}

/** The candidate line of the turn ending with segment `lastSeg`. */
export function candidateLine(r: Replay, lastSeg: number): TranscriptLine | undefined {
  const step = turnStep(r, lastSeg);
  return step ? lines(r).find((l) => l.id === step.event.turn.id) : undefined;
}

/** The interviewer lines spoken in reply to a turn: after its line, before the next candidate line. */
export function replyTo(r: Replay, lastSeg: number): TranscriptLine[] {
  const step = turnStep(r, lastSeg);
  return step ? replyToLine(r, step.event.turn.id) : [];
}

export function replyToLine(r: Replay, lineId: string): TranscriptLine[] {
  const all = lines(r);
  const i = all.findIndex((l) => l.id === lineId);
  if (i < 0) return [];
  const out: TranscriptLine[] = [];
  for (const l of all.slice(i + 1)) {
    if (l.who === 'you') break;
    if (l.who === 'interviewer') out.push(l);
  }
  return out;
}

/** The 'spoken' events, in order. */
export function spokenSteps(r: Replay): (PolicyStep & { event: Extract<PolicyEvent, { kind: 'spoken' }> })[] {
  return r.steps.filter((s): s is PolicyStep & { event: Extract<PolicyEvent, { kind: 'spoken' }> } => s.event.kind === 'spoken');
}

/** One line of the replayed conversation for the owner's before/after page (REPLAY_OUT). */
export interface ConversationRow {
  t: number;
  who: TranscriptLine['who'];
  text: string;
  heardAs: string | null;
  tag: string | null;
  move: string | null;
  words: 'bank' | 'brain' | null;
  engine: string | null;
}

export function conversation(r: Replay): ConversationRow[] {
  const moves = new Map<string, string>();
  for (const s of spokenSteps(r)) if (s.event.outcome !== 'dropped') moves.set(s.event.line, s.event.move);
  return lines(r).map((l) => ({
    t: l.t,
    who: l.who,
    text: l.text,
    heardAs: l.heardAs ?? null,
    tag: l.tag,
    move: l.who === 'interviewer' ? moves.get(l.text) ?? null : null,
    words: l.who === 'interviewer' ? l.words ?? 'bank' : null,
    engine: l.who === 'interviewer' ? l.source : l.who === 'you' ? l.heardBy ?? null : null,
  }));
}
