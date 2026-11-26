// Dev-only voice lab: open-source speech models that run in this browser (audio never leaves the
// computer). Each library is imported with a dynamic import() inside load(), which runs only after
// the owner clicks the engine's download button: nothing is fetched on page load. The weights are
// cached by the libraries themselves (Transformers.js: Cache Storage; parakeet.js: IndexedDB).
// Transcriptions of all local engines go through one queue so they do not fight for the GPU.

import { downloadPct, whisperCallOptions } from './voiceLabText';

export type LocalEngineId = 'whisperTurbo' | 'whisperBase' | 'moonshineBase' | 'parakeetV3';

export interface LocalProgress {
  /** 0-99 while downloading; null when unknown. */
  pct: number | null;
  /** What is happening, in Chinese. */
  text: string;
}

export interface LocalLoadInfo {
  device: 'webgpu' | 'wasm';
  /** Shown in the engine's row: the backend and precision actually used, or the fallback warning. */
  note: string;
}

export interface LocalEngine {
  id: LocalEngineId;
  /** Chinese, with the model name. */
  label: string;
  repo: string;
  /** Download on the WebGPU fp16 path (the usual one); the note says when the fallback is bigger or smaller. */
  approxDownloadMB: number;
  load(onProgress: (p: LocalProgress) => void): Promise<LocalLoadInfo>;
  /** `pcm` is 16 kHz mono in [-1, 1). */
  transcribe(pcm: Float32Array, opts: { mixed: boolean; durationMs: number }): Promise<{ text: string; ms: number }>;
  dispose(): Promise<void>;
}

// ---- WebGPU probe -------------------------------------------------------------------------------

export interface GpuInfo {
  webgpu: boolean;
  f16: boolean;
  /** Why WebGPU is not used, in Chinese; '' when it is. */
  why: string;
}

let gpuProbe: Promise<GpuInfo> | null = null;

/** Asks for a WebGPU adapter once per page. */
export function probeGpu(): Promise<GpuInfo> {
  gpuProbe ??= (async (): Promise<GpuInfo> => {
    // Browser API without types in this project's lib set.
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<{ features?: { has(name: string): boolean } } | null> } }).gpu;
    if (!gpu) return { webgpu: false, f16: false, why: '浏览器没有 WebGPU（navigator.gpu）' };
    try {
      const adapter = await gpu.requestAdapter();
      if (!adapter) return { webgpu: false, f16: false, why: '没有可用的 WebGPU 显卡（requestAdapter 返回空）' };
      return { webgpu: true, f16: adapter.features?.has('shader-f16') === true, why: '' };
    } catch (err) {
      return { webgpu: false, f16: false, why: `WebGPU 出错：${err instanceof Error ? err.message : String(err)}` };
    }
  })();
  return gpuProbe;
}

const WASM_WARNING = (why: string): string => `WebGPU 不可用，改用 WASM，会很慢（${why}）`;

// ---- Transformers.js engines --------------------------------------------------------------------

type DtypeMap = Record<string, 'fp32' | 'fp16' | 'q8' | 'q4'>;

interface TransformersSpec {
  id: LocalEngineId;
  label: string;
  repo: string;
  approxDownloadMB: number;
  whisper: boolean;
  /** dtype per ONNX file, and the expected download in MB, for the backend found. */
  pick(gpu: GpuInfo): { dtype: DtypeMap; mb: number; note: string };
}

/** The callable ASR pipeline, narrowed to what the lab uses. */
type AsrPipe = ((audio: Float32Array, options?: Record<string, unknown>) => Promise<{ text: string } | { text: string }[]>) & { dispose(): Promise<void> };

function transformersEngine(spec: TransformersSpec): LocalEngine {
  let pipe: AsrPipe | null = null;
  return {
    id: spec.id,
    label: spec.label,
    repo: spec.repo,
    approxDownloadMB: spec.approxDownloadMB,
    async load(onProgress) {
      onProgress({ pct: null, text: '检查 WebGPU…' });
      const gpu = await probeGpu();
      const { dtype, mb, note } = spec.pick(gpu);
      const device = gpu.webgpu ? 'webgpu' : 'wasm';
      onProgress({ pct: null, text: '加载 Transformers.js…' });
      const tf = await import('@huggingface/transformers');
      const made = await tf.pipeline('automatic-speech-recognition', spec.repo, {
        device,
        dtype,
        progress_callback: (p) => {
          if (p.status === 'progress_total') onProgress({ pct: Math.min(99, Math.floor(p.progress)), text: `下载中（约 ${mb} MB）` });
          else if (p.status === 'ready') onProgress({ pct: 99, text: '编译模型…' });
        },
      });
      // SDK boundary: the pipeline's generic call signature is wider than the lab's single-clip use.
      pipe = made as unknown as AsrPipe;
      return { device, note: gpu.webgpu ? note : `${WASM_WARNING(gpu.why)}；${note}` };
    },
    async transcribe(pcm, opts) {
      if (!pipe) throw new Error('模型还没有加载。');
      const options = spec.whisper ? whisperCallOptions(opts.mixed, opts.durationMs) : {};
      const t0 = performance.now();
      const out = await pipe(pcm, options);
      const ms = Math.round(performance.now() - t0);
      const text = (Array.isArray(out) ? out.map((o) => o.text).join(' ') : out.text).replace(/\s+/g, ' ').trim();
      return { text, ms };
    },
    async dispose() {
      const p = pipe;
      pipe = null;
      await p?.dispose();
    },
  };
}

const whisperTurbo = transformersEngine({
  id: 'whisperTurbo',
  label: 'Whisper large-v3-turbo（本机，Transformers.js）',
  repo: 'onnx-community/whisper-large-v3-turbo',
  approxDownloadMB: 1540,
  whisper: true,
  pick(gpu) {
    // encoder_model_fp16 1215 MB + decoder_model_merged_q4 319 MB (repository listing, 2026-11-26).
    if (gpu.webgpu && gpu.f16) return { dtype: { encoder_model: 'fp16', decoder_model_merged: 'q4' }, mb: 1540, note: 'WebGPU，编码器 fp16 + 解码器 q4' };
    // encoder_model.onnx + encoder_model.onnx_data 2430 MB.
    if (gpu.webgpu) return { dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' }, mb: 2750, note: '显卡不支持 fp16：编码器 fp32（约 2.4 GB）+ 解码器 q4' };
    // encoder_model_quantized 615 MB + decoder_model_merged_quantized 420 MB.
    return { dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' }, mb: 1035, note: 'WASM，编码器和解码器 q8' };
  },
});

const whisperBase = transformersEngine({
  id: 'whisperBase',
  label: 'Whisper base（本机，Transformers.js，轻量对照）',
  repo: 'onnx-community/whisper-base',
  approxDownloadMB: 200,
  whisper: true,
  pick(gpu) {
    // encoder_model 79 MB + decoder_model_merged_q4 118 MB.
    if (gpu.webgpu) return { dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' }, mb: 200, note: 'WebGPU，编码器 fp32 + 解码器 q4' };
    // encoder_model_quantized 22 MB + decoder_model_merged_quantized 51 MB.
    return { dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' }, mb: 75, note: 'WASM，q8' };
  },
});

const moonshineBase = transformersEngine({
  id: 'moonshineBase',
  label: 'Moonshine base（本机，Transformers.js，只听英文）',
  repo: 'onnx-community/moonshine-base-ONNX',
  approxDownloadMB: 150,
  whisper: false,
  pick(gpu) {
    // encoder_model 77 MB + decoder_model_merged_q4 69 MB.
    if (gpu.webgpu) return { dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' }, mb: 150, note: 'WebGPU，编码器 fp32 + 解码器 q4' };
    // encoder_model_quantized 20 MB + decoder_model_merged_quantized 41 MB.
    return { dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' }, mb: 62, note: 'WASM，q8' };
  },
});

// ---- parakeet.js --------------------------------------------------------------------------------

/** parakeet.js model key; its own MODELS table maps it to ysdede/parakeet-tdt-0.6b-v3-onnx. */
const PARAKEET_KEY = 'parakeet-tdt-0.6b-v3';

function parakeetEngine(): LocalEngine {
  type Model = Awaited<ReturnType<typeof import('parakeet.js')['fromHub']>>;
  let model: Model | null = null;
  return {
    id: 'parakeetV3',
    label: 'Parakeet TDT 0.6B v3（本机，parakeet.js，多语言）',
    repo: 'ysdede/parakeet-tdt-0.6b-v3-onnx',
    approxDownloadMB: 1200,
    async load(onProgress) {
      onProgress({ pct: null, text: '检查 WebGPU…' });
      const gpu = await probeGpu();
      // encoder-model.fp16 1182 MB / encoder-model.onnx + .data 2362 MB / encoder-model.int8 622 MB;
      // decoder_joint-model.int8 17 MB; vocab.txt 0.1 MB. On WebGPU the library runs the decoder on WASM.
      const encoderQuant = gpu.webgpu ? (gpu.f16 ? 'fp16' : 'fp32') : 'int8';
      const mb = encoderQuant === 'fp16' ? 1200 : encoderQuant === 'fp32' ? 2380 : 640;
      const backend = gpu.webgpu ? 'webgpu' : 'wasm';
      onProgress({ pct: null, text: '加载 parakeet.js…' });
      const pk = await import('parakeet.js');
      const seen = new Map<string, number>();
      model = await pk.fromHub(PARAKEET_KEY, {
        backend,
        encoderQuant,
        decoderQuant: 'int8',
        preprocessorBackend: 'js',
        progress: ({ loaded, file }) => {
          seen.set(file, loaded);
          let sum = 0;
          for (const v of seen.values()) sum += v;
          onProgress({ pct: downloadPct(sum, mb), text: `下载中（约 ${mb} MB）：${file}` });
        },
      });
      const note = `${gpu.webgpu ? 'WebGPU（编码器）+ WASM（解码器）' : 'WASM'}，编码器 ${encoderQuant} + 解码器 int8${encoderQuant === 'fp32' ? '（显卡不支持 fp16，下载约 2.4 GB）' : ''}`;
      return { device: backend, note: gpu.webgpu ? note : `${WASM_WARNING(gpu.why)}；${note}` };
    },
    async transcribe(pcm) {
      if (!model) throw new Error('模型还没有加载。');
      const t0 = performance.now();
      const result = await model.transcribe(pcm, 16000);
      const ms = Math.round(performance.now() - t0);
      return { text: result.utterance_text.replace(/\s+/g, ' ').trim(), ms };
    },
    async dispose() {
      // No dispose() in parakeet.js 1.4.4: release the ONNX sessions it holds (untyped fields).
      const m = model as unknown as { encoderSession?: { release?: () => Promise<void> }; joinerSession?: { release?: () => Promise<void> } } | null;
      model = null;
      await m?.encoderSession?.release?.().catch(() => undefined);
      await m?.joinerSession?.release?.().catch(() => undefined);
    },
  };
}

export const LOCAL_ENGINES: readonly LocalEngine[] = [whisperTurbo, whisperBase, moonshineBase, parakeetEngine()];

// ---- the queue ----------------------------------------------------------------------------------

let chain: Promise<unknown> = Promise.resolve();
const runs = new Map<LocalEngineId, number>();

/** Forgets the run count (the engine was reloaded: its next run compiles shaders again). */
export function resetRuns(id: LocalEngineId): void {
  runs.delete(id);
}

/**
 * Runs one transcription after every earlier local one has finished. `first` is true for the
 * engine's first run since it was loaded (that time includes shader compilation).
 */
export function runLocal(engine: LocalEngine, pcm: Float32Array, opts: { mixed: boolean; durationMs: number }): Promise<{ text: string; ms: number; first: boolean }> {
  const job = async () => {
    const n = runs.get(engine.id) ?? 0;
    runs.set(engine.id, n + 1);
    const r = await engine.transcribe(pcm, opts);
    return { ...r, first: n === 0 };
  };
  const p = chain.then(job, job);
  chain = p.catch(() => undefined);
  return p;
}
