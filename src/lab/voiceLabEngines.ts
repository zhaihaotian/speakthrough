// Dev-only voice lab: the microphone recording and the two speech engines the app can use, Whisper
// (the local speech server) and Gemini Nano, each asked through the app's own hearTurn exactly as
// an interview asks it. No clip is written anywhere: it lives in memory for the comparison.

import type { AiClient, SpeechEngine } from '@/contracts';
import { Resampler } from '@/speech/capture/resample';
import { wavBlob } from '@/speech/capture/wav';
import { WORKLET_NAME, workletUrl } from '@/speech/capture/worklet';
import type { WorkletChunk } from '@/speech/capture/worklet';
import type { EngineOutcome } from './voiceLabText';
import { LAB_VOCABULARY } from './voiceLabText';

export const RATE = 16_000;
/** hearTurn takes at most 30 s; the page stops a recording there. */
export const MAX_CLIP_MS = 30_000;
/** The app's live deadline is 2.5 s; here it is long so accuracy is measured, and the latency column shows the time. */
const LAB_DEADLINE_MS = 30_000;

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

export interface RecordedClip {
  /** The samples as audio/wav, 16 kHz mono 16-bit PCM. */
  wav: Blob;
  durationMs: number;
}

export interface Recording {
  /** Resolves when the microphone is open (rejects with a Chinese message when it cannot be). */
  ready: Promise<void>;
  stop(): Promise<RecordedClip>;
  /** Drops everything (page closed, error). */
  cancel(): void;
}

/**
 * Opens the microphone and records. MUST be called synchronously inside the "录音" click:
 * getUserMedia and the AudioContext need the user gesture, so nothing is awaited before them.
 */
export function startRecording(): Recording {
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

  let stream: MediaStream | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let node: AudioWorkletNode | null = null;
  let sink: GainNode | null = null;
  let resampler: Resampler | null = null;
  const chunks: Float32Array[] = [];
  let collecting = true;
  let closed = false;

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
  })();
  // A rejection is reported through `ready` by the caller; avoid an unhandled-rejection warning here.
  ready.catch(() => undefined);

  const stop = async (): Promise<RecordedClip> => {
    // The clip ends at the click; keep collecting a moment for the worklet batches still on their way.
    const tail = new Promise<void>((r) => { setTimeout(() => { collecting = false; r(); }, 200); });
    try { await ready; } catch (err) { release(); throw err; }
    await tail;
    release();
    const pcm = toInt16(chunks);
    chunks.length = 0;
    if (pcm.length < RATE / 4) throw new Error('录到的声音不到 0.25 秒（麦克风没有送来音频）。');
    return { wav: wavBlob(pcm, RATE), durationMs: Math.round((pcm.length / RATE) * 1000) };
  };

  return { ready, stop, cancel: release };
}

const chains: Record<SpeechEngine, Promise<unknown>> = { whisper: Promise.resolve(), nano: Promise.resolve() };

/**
 * services.ai.run('hearTurn') on one engine, one clip at a time per engine. `mixed`: a
 * Chinese-English item, heard as the app hears a Chinese hold (purpose 'zhHold').
 */
export function hear(ai: AiClient, engine: SpeechEngine, clip: RecordedClip, mixed: boolean): Promise<EngineOutcome> {
  const run = async (): Promise<EngineOutcome> => {
    const t0 = performance.now();
    try {
      const { value } = await ai.run('hearTurn', {
        engine,
        audio: clip.wav,
        durationMs: clip.durationMs,
        vocabulary: [...LAB_VOCABULARY],
        purpose: mixed ? 'zhHold' : 'turn',
      }, { deadlineMs: LAB_DEADLINE_MS });
      return { text: value.text, ms: Math.round(performance.now() - t0) };
    } catch (err) {
      const reason = (err as { reason?: unknown }).reason;
      return { error: `没有听到${typeof reason === 'string' ? `（${reason}）` : ''}：${errText(err)}`, ms: Math.round(performance.now() - t0) };
    }
  };
  const p = chains[engine].then(run, run);
  chains[engine] = p.catch(() => undefined);
  return p;
}
