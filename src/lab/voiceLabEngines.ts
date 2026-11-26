// Dev-only voice lab: the microphone recording and the five recognisers. Every function that sends
// audio off the device (hearOnline, hearCloud) is called only by VoiceLab.tsx when the owner has
// ticked the consent box. No clip is written anywhere: it lives in memory for the comparison.

import type { AiClient } from '@/contracts';
import { Resampler } from '@/speech/capture/resample';
import { wavBlob } from '@/speech/capture/wav';
import { WORKLET_NAME, workletUrl } from '@/speech/capture/worklet';
import type { WorkletChunk } from '@/speech/capture/worklet';
import { getRecognitionCtor } from '@/speech/env';
import type { EngineOutcome } from './voiceLabText';
import { LAB_VOCABULARY } from './voiceLabText';

export const RATE = 16_000;
export const LANG = 'en-US';
/** hearTurn takes at most 30 s; the page stops a recording there. */
export const MAX_CLIP_MS = 30_000;

const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });

function errText(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  return String(err);
}

/** Resolves true when `p` settles in time, false at the timeout. Never rejects. */
async function within(p: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>((r) => { timer = setTimeout(() => { r(false); }, ms); });
  try {
    return await Promise.race([p.then(() => true, () => true), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

const SR_ERRORS: Record<string, string> = {
  'not-allowed': '浏览器不允许语音识别（not-allowed）',
  'service-not-allowed': '浏览器不允许这个识别服务（service-not-allowed）',
  network: '连不上 Google 语音服务器（network）',
  'language-not-supported': '不支持 en-US（language-not-supported）',
  'audio-capture': '识别器拿不到音频（audio-capture）',
  'no-speech': '识别器没听到说话（no-speech）',
  aborted: '识别被中断（aborted）',
};

function srError(ev: SpeechRecognitionErrorEvent): string {
  const code = String(ev.error);
  const msg = ev.message ? ` ${ev.message}` : '';
  return `${SR_ERRORS[code] ?? `识别出错（${code}）`}${msg}`;
}

/** Joined final results of one recogniser session (continuous mode keeps them all in ev.results). */
function finalsOf(ev: SpeechRecognitionEvent): { finals: string; interim: string } {
  const finals: string[] = [];
  const interim: string[] = [];
  for (let i = 0; i < ev.results.length; i += 1) {
    const r = ev.results[i];
    const t = r?.[0]?.transcript?.trim();
    if (!r || !t) continue;
    (r.isFinal ? finals : interim).push(t);
  }
  return { finals: finals.join(' '), interim: interim.join(' ') };
}

function toInt16(chunks: readonly Float32Array[]): Int16Array {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Int16Array(total);
  let at = 0;
  for (const c of chunks) {
    for (let i = 0; i < c.length; i += 1) {
      const s = Math.max(-1, Math.min(1, c[i] ?? 0));
      out[at] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
      at += 1;
    }
  }
  return out;
}

// ---- engine 1 + recording ---------------------------------------------------------------------

export interface RecordedClip {
  /** 16 kHz mono 16-bit PCM. */
  pcm: Int16Array;
  /** The same samples as audio/wav. */
  wav: Blob;
  durationMs: number;
  /** Engine 1: Chrome's on-device recogniser, run live on the recording track. */
  local: EngineOutcome;
}

export interface Recording {
  /** Resolves when the microphone is open (rejects with a Chinese message when it cannot be). */
  ready: Promise<void>;
  stop(): Promise<RecordedClip>;
  /** Drops everything (page closed, error). */
  cancel(): void;
}

/**
 * Opens the microphone and starts Chrome's on-device recogniser on the same track. MUST be called
 * synchronously inside the "录音" click: getUserMedia, the AudioContext and the speech-pack install
 * all need the user gesture, so nothing is awaited before them.
 */
export function startRecording(onLive: (text: string) => void): Recording {
  const devices = navigator.mediaDevices as MediaDevices | undefined;
  if (!devices || typeof devices.getUserMedia !== 'function') throw new Error('这个浏览器不让页面直接使用麦克风（没有 getUserMedia）。');
  if (typeof AudioContext === 'undefined' || typeof AudioWorkletNode === 'undefined') throw new Error('这个浏览器没有 Web Audio（AudioContext / AudioWorklet），无法录音。');
  const ctx = new AudioContext();
  void ctx.resume().catch(() => undefined);
  let streamP: Promise<MediaStream>;
  try {
    streamP = devices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (err) {
    void ctx.close().catch(() => undefined);
    throw new Error(`打不开麦克风：${errText(err)}`);
  }
  const Ctor = getRecognitionCtor();
  // In the gesture: Chrome only downloads the on-device speech pack from a click. Returns at once when installed.
  const installP: Promise<unknown> = Ctor && typeof Ctor.install === 'function'
    ? Ctor.install({ langs: [LANG], processLocally: true }).catch(() => false)
    : Promise.resolve(false);

  let stream: MediaStream | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let node: AudioWorkletNode | null = null;
  let sink: GainNode | null = null;
  let resampler: Resampler | null = null;
  const chunks: Float32Array[] = [];
  let collecting = true;
  let closed = false;

  // Engine 1 state.
  let rec: SpeechRecognition | null = null;
  let recording = true;
  const committed: string[] = [];
  let sessionFinals = '';
  /** Everything shown live so far (finals and interim words): the fallback when stop() brings no final. */
  let lastLive = '';
  let localError = '';
  let restarts = 0;
  let ended: (() => void) | null = null;

  const release = (): void => {
    if (closed) return;
    closed = true;
    collecting = false;
    if (node) { node.port.onmessage = null; try { node.disconnect(); } catch { /* gone */ } }
    try { source?.disconnect(); } catch { /* gone */ }
    try { sink?.disconnect(); } catch { /* gone */ }
    stream?.getTracks().forEach((t) => { t.stop(); });
    if (ctx.state !== 'closed') void ctx.close().catch(() => undefined);
  };

  /** Resolves when the recogniser has started (or failed, or after 3 s). */
  const startLocal = (track: MediaStreamTrack): Promise<void> => {
    if (!Ctor) { localError = '这个浏览器没有 SpeechRecognition。'; return Promise.resolve(); }
    const r = new Ctor();
    let begun: () => void = () => undefined;
    const begunP = new Promise<void>((res) => { begun = res; });
    r.onstart = () => { begun(); };
    r.lang = LANG;
    r.continuous = true;
    r.interimResults = true;
    r.processLocally = true;
    r.onresult = (ev) => {
      const { finals, interim } = finalsOf(ev);
      sessionFinals = finals;
      lastLive = [...committed, finals, interim].filter(Boolean).join(' ');
      onLive(lastLive);
    };
    r.onerror = (ev) => { if (ev.error !== 'no-speech' && ev.error !== 'aborted') localError = srError(ev); };
    r.onend = () => {
      begun();
      if (sessionFinals) committed.push(sessionFinals);
      sessionFinals = '';
      if (rec !== r) return;
      // Chrome can end a continuous session on its own (a long pause): start again on the same track.
      if (recording && !localError && restarts < 20 && track.readyState === 'live') {
        restarts += 1;
        void startLocal(track);
        return;
      }
      rec = null;
      ended?.();
    };
    rec = r;
    try {
      r.start(track);
    } catch (err) {
      rec = null;
      localError = `本机识别启动失败：${errText(err)}`;
      return Promise.resolve();
    }
    return within(begunP, 3000).then(() => undefined);
  };

  const ready = (async () => {
    try {
      stream = await streamP;
    } catch (err) {
      release();
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') throw new Error('麦克风权限被拒绝。请在地址栏左边的站点设置里允许麦克风，然后再点录音。');
      if (name === 'NotFoundError') throw new Error('没有找到麦克风。');
      throw new Error(`打不开麦克风：${errText(err)}`);
    }
    if (closed) { release(); throw new Error('录音已取消。'); }
    const track = stream.getAudioTracks()[0];
    if (!track) { release(); throw new Error('麦克风没有给出音轨。'); }
    try {
      await ctx.audioWorklet.addModule(workletUrl());
      if (closed) throw new Error('录音已取消。');
      resampler = new Resampler(ctx.sampleRate, RATE);
      source = ctx.createMediaStreamSource(stream);
      node = new AudioWorkletNode(ctx, WORKLET_NAME, { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
      // The worklet must reach the destination to be pulled; a zero gain keeps the speakers silent.
      sink = ctx.createGain();
      sink.gain.value = 0;
      node.port.onmessage = (ev: MessageEvent<WorkletChunk>) => {
        if (!collecting || !resampler) return;
        chunks.push(resampler.push(ev.data.samples));
      };
      source.connect(node);
      node.connect(sink);
      sink.connect(ctx.destination);
      if (ctx.state !== 'running') await within(ctx.resume(), 2000);
      if (ctx.state !== 'running') throw new Error(`音频没有启动（AudioContext 状态 ${ctx.state}）`);
    } catch (err) {
      release();
      throw new Error(`录音器启动失败：${err instanceof Error ? err.message : String(err)}`);
    }
    // Engine 1: only when the on-device pack is installed, so nothing goes to a server here.
    if (!Ctor) { localError = '这个浏览器没有 SpeechRecognition，Chrome 本机识别不可用。'; return; }
    if (typeof Ctor.available !== 'function') { localError = '这个 Chrome 不支持本机识别（没有 SpeechRecognition.available）。'; return; }
    await within(installP, 8000);
    let status = 'unavailable';
    try {
      const answer = Ctor.available({ langs: [LANG], processLocally: true });
      status = String(await Promise.race([answer, sleep(3000).then(() => 'timeout')]));
    } catch (err) {
      status = errText(err);
    }
    if (status !== 'available') { localError = `Chrome 本机识别不可用：en-US 语言包状态为 ${status}（需要 available）。`; return; }
    if (recording && !closed) await startLocal(track);
  })();
  // A rejection is reported through `ready` by the caller; avoid an unhandled-rejection warning here.
  ready.catch(() => undefined);

  const stop = async (): Promise<RecordedClip> => {
    const stopAt = performance.now();
    recording = false;
    // The clip ends at the click; keep collecting a moment for the worklet batches still on their way.
    const tail = sleep(200).then(() => { collecting = false; });
    try { await ready; } catch (err) { release(); throw err; }
    let local: EngineOutcome;
    const r = rec;
    if (r) {
      const done = new Promise<void>((res) => { ended = res; });
      try { r.stop(); } catch { /* already ended */ }
      const inTime = await within(done, 4000);
      if (!inTime) { try { r.abort(); } catch { /* gone */ } rec = null; }
      // Measured on the device (2026-11-26): stop() can end the session with the last words still
      // interim and no final result at all. Then what was shown live is what this engine heard.
      const finalsText = [...committed, sessionFinals].filter(Boolean).join(' ').trim();
      const words = (t: string): number => t.split(/\s+/).filter(Boolean).length;
      const text = words(lastLive.trim()) > words(finalsText) ? lastLive.trim() : finalsText;
      const ms = Math.round(performance.now() - stopAt);
      local = localError && !text ? { error: localError, ms } : { text, ms };
      if (!inTime && !text) local = { error: '本机识别在停止后 4 秒内没有结束。', ms };
    } else {
      const text = committed.join(' ').trim();
      if (!text && !localError) localError = '本机识别没有启动（录音停止得太早）。';
      local = localError && !text ? { error: localError } : { text, ms: Math.round(performance.now() - stopAt) };
    }
    await tail;
    release();
    const pcm = toInt16(chunks);
    chunks.length = 0;
    if (pcm.length < RATE / 4) throw new Error('录到的声音不到 0.25 秒（麦克风没有送来音频）。');
    return { pcm, wav: wavBlob(pcm, RATE), durationMs: Math.round((pcm.length / RATE) * 1000), local };
  };

  const cancel = (): void => {
    recording = false;
    const r = rec;
    rec = null;
    if (r) { try { r.abort(); } catch { /* gone */ } }
    release();
  };

  return { ready, stop, cancel };
}

// ---- engine 2: the app's own on-device hearing ------------------------------------------------

let nanoChain: Promise<unknown> = Promise.resolve();

/** services.ai.run('hearTurn') on the device. One at a time: Nano answers one prompt at a time. */
export function hearNano(ai: AiClient, clip: RecordedClip): Promise<EngineOutcome> {
  const run = async (): Promise<EngineOutcome> => {
    if (!('LanguageModel' in globalThis)) return { error: '这个浏览器没有 Prompt API（LanguageModel），Gemini Nano 不可用。' };
    const t0 = performance.now();
    try {
      const { value } = await ai.run('hearTurn', {
        audio: clip.wav,
        durationMs: clip.durationMs,
        vocabulary: [...LAB_VOCABULARY],
        purpose: 'turn',
      // The app's live deadline is 2.5 s; here the deadline is long so accuracy is measured, and the latency column shows the time.
      }, { engines: ['device'], deadlineMs: 30_000 });
      const ms = Math.round(performance.now() - t0);
      // For Chinese-mixed speech `text` is the English meaning and `original` what was said.
      const text = value.original ?? value.text;
      return value.original ? { text, ms, note: `英文意思：${value.text}` } : { text, ms };
    } catch (err) {
      const reason = (err as { reason?: unknown }).reason;
      return { error: `Gemini Nano 没有回答${typeof reason === 'string' ? `（${reason}）` : ''}：${errText(err)}`, ms: Math.round(performance.now() - t0) };
    }
  };
  const p = nanoChain.then(run, run);
  nanoChain = p.catch(() => undefined);
  return p;
}

// ---- engine 3: Chrome's server recogniser on the replayed clip ------------------------------

let replayChain: Promise<unknown> = Promise.resolve();

/**
 * Plays the clip at normal speed into a MediaStreamAudioDestinationNode and lets a
 * SpeechRecognition with processLocally = false hear that track. The source is connected only to
 * the stream destination, never to the speakers, so the owner does not hear it. One at a time.
 */
export function hearOnline(clip: RecordedClip): Promise<EngineOutcome> {
  const p = replayChain.then(() => replayOnce(clip), () => replayOnce(clip));
  replayChain = p.catch(() => undefined);
  return p;
}

async function replayOnce(clip: RecordedClip): Promise<EngineOutcome> {
  const Ctor = getRecognitionCtor();
  if (!Ctor) return { error: '这个浏览器没有 SpeechRecognition。' };
  if (typeof AudioContext === 'undefined') return { error: '这个浏览器没有 Web Audio，无法回放。' };
  const ctx = new AudioContext();
  let track: MediaStreamTrack | undefined;
  let rec: SpeechRecognition | null = null;
  let endedFlag = false;
  try {
    if (ctx.state !== 'running') await within(ctx.resume(), 2000);
    if (ctx.state !== 'running') return { error: `回放的 AudioContext 没有启动（状态 ${ctx.state}）。请先在页面上点一下再试。` };
    const buffer = ctx.createBuffer(1, clip.pcm.length, RATE);
    const ch = buffer.getChannelData(0);
    for (let i = 0; i < clip.pcm.length; i += 1) ch[i] = (clip.pcm[i] ?? 0) / 0x8000;
    const dest = ctx.createMediaStreamDestination();
    track = dest.stream.getAudioTracks()[0];
    if (!track) return { error: '回放没有生成音轨。' };

    const r = new Ctor();
    rec = r;
    r.lang = LANG;
    r.continuous = true;
    r.interimResults = true;
    r.processLocally = false;
    let finals = '';
    let error = '';
    r.onresult = (ev) => { finals = finalsOf(ev).finals; };
    r.onerror = (ev) => { if (ev.error !== 'no-speech' && ev.error !== 'aborted') error = srError(ev); };
    const started = new Promise<void>((res) => { r.onstart = () => { res(); }; });
    const ended = new Promise<void>((res) => { r.onend = () => { endedFlag = true; res(); }; });
    try {
      r.start(track);
    } catch (err) {
      return { error: `Chrome 在线识别启动失败：${errText(err)}` };
    }
    // Measured on the device (2026-11-26): with a track and the online service, 'start' did not
    // fire within 4 s on a silent track. Do not wait for it: give the session a moment, then play.
    void started;
    await sleep(400);
    if (endedFlag) return { error: error || 'Chrome 在线识别刚开始就结束了。' };

    const playStart = performance.now();
    const deadline = playStart + clip.durationMs + 4000;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(dest);
    const played = new Promise<void>((res) => { src.onended = () => { res(); }; });
    src.start();
    await within(Promise.race([played, ended]), clip.durationMs + 1000);
    try { src.disconnect(); } catch { /* gone */ }
    const playedAt = performance.now();
    if (!endedFlag) {
      try { r.stop(); } catch { /* already ended */ }
      await within(ended, Math.max(0, deadline - performance.now()));
    }
    const ms = Math.round(performance.now() - playedAt);
    const text = finals.trim();
    if (!text && error) return { error, ms };
    if (!endedFlag && !text) return { error: `Chrome 在线识别在回放结束后 ${Math.round((deadline - playedAt) / 1000)} 秒内没有结束。`, ms };
    return { text, ms };
  } catch (err) {
    return { error: `Chrome 在线识别失败：${errText(err)}` };
  } finally {
    if (rec && !endedFlag) { try { rec.abort(); } catch { /* gone */ } }
    track?.stop();
    if (ctx.state !== 'closed') void ctx.close().catch(() => undefined);
  }
}

// ---- engines 4 and 5: cloud Gemini through Firebase AI Logic ----------------------------------

export const CLOUD_INSTRUCTION = [
  'Transcribe exactly what is said in this audio.',
  'The speaker is a non-native English speaker (a Chinese native speaker) in a Python coding interview, talking about their solution.',
  `Technical words likely to come up: ${LAB_VOCABULARY.join(', ')}.`,
  'Write what was said, word for word, even when it is ungrammatical; do not correct or complete it.',
  'Keep Chinese words as Chinese characters; do not translate them.',
  'Output only the transcript, as one line of plain text.',
].join(' ');

async function base64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Cloud Gemini hears the clip (inline WAV). `aiInstance` is services.backend.ai(). */
export async function hearCloud(getAi: () => unknown, model: string, clip: RecordedClip): Promise<EngineOutcome> {
  let instance: unknown;
  try {
    instance = getAi();
  } catch (err) {
    return { error: `Firebase 没有初始化，无法调用云端：${errText(err)}` };
  }
  const t0 = performance.now();
  try {
    const sdk = await import('firebase/ai');
    // SDK boundary: Backend.ai() is typed unknown in the contracts; it is the firebase/ai AI instance.
    const gm = sdk.getGenerativeModel(instance as Parameters<typeof sdk.getGenerativeModel>[0], { model, generationConfig: { temperature: 0 } });
    const data = await base64(clip.wav);
    const { response } = await gm.generateContent([{ type: 'text', text: CLOUD_INSTRUCTION }, { type: 'inlineData', inlineData: { mimeType: 'audio/wav', data } }], { timeout: 45_000 });
    const text = response.text().replace(/```[a-z]*\n?|```/gi, ' ').replace(/\s+/g, ' ').trim();
    return { text, ms: Math.round(performance.now() - t0) };
  } catch (err) {
    const msg = errText(err);
    const ms = Math.round(performance.now() - t0);
    if (/429|quota|exhausted/i.test(msg)) return { error: `云端额度用完了（429）：${msg.slice(0, 240)}`, ms };
    if (/403|401|app.?check|permission|denied/i.test(msg)) return { error: `云端拒绝了请求（权限 / App Check）：${msg.slice(0, 240)}`, ms };
    if (/404|not found/i.test(msg)) return { error: `云端没有这个模型（${model}）：${msg.slice(0, 240)}`, ms };
    return { error: `云端调用失败：${msg.slice(0, 300)}`, ms };
  }
}

// ---- engine 6: the local GPU server (tools/speech-server, faster-whisper on this computer) ------

export const GPU_SERVER = 'http://127.0.0.1:8770';
const GPU_PROMPT = 'A Python coding interview. enumerate, two pointers, dp of i, time complexity, O(n squared), edge case, nested loops, return, index, list.';

/**
 * Sends the clip to the speech server on this computer (127.0.0.1 only; the audio never leaves the
 * machine). English is forced except for the mixed Chinese-English items.
 */
export async function hearGpu(clip: RecordedClip, mixed: boolean): Promise<EngineOutcome> {
  const url = `${GPU_SERVER}/transcribe?lang=${mixed ? 'auto' : 'en'}&prompt=${encodeURIComponent(GPU_PROMPT)}`;
  const t0 = performance.now();
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', body: clip.wav, headers: { 'content-type': 'audio/wav' } });
  } catch (err) {
    return { error: `本机显卡识别服务没有响应（${GPU_SERVER}，用 tools/speech-server/run.sh 启动）：${errText(err)}` };
  }
  const body = await res.json().catch(() => ({})) as { text?: string; ms?: number; error?: string; language?: string };
  if (!res.ok) return { error: `本机显卡识别服务出错：${body.error ?? res.status}` };
  return { text: (body.text ?? '').trim(), ms: Math.round(performance.now() - t0) };
}
