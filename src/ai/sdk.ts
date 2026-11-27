// The only file that touches the Firebase AI Logic SDK. It turns a ModelPort request into the
// SDK's hybrid-inference options (ONLY_ON_DEVICE or ONLY_IN_CLOUD) and normalises what comes back. `firebase/ai` is loaded with a
// dynamic import so everything else in src/ai can be unit-tested on Node without Firebase.
//
// SDK facts this file depends on (checked against @firebase/ai 13.4.0, see docs/ARCHITECTURE.md §1):
// - With `mode` set, top-level model / systemInstruction / generationConfig are ignored: cloud
//   settings go in `inCloudParams`, on-device ones in `onDeviceParams`.
// - The default expectedInputs ask for image input, which makes Chrome report the model as
//   unavailable; text-only English must be passed explicitly.
// - `onDeviceParams.promptOptions` is handed to Chrome's session.prompt() untouched.
// - Without a LanguageModel global the SDK calls the cloud even in ONLY_ON_DEVICE mode
//   (firebase-js-sdk#10635), so that case is refused here before the SDK is involved.

import type { AI, GenerationConfig, GenerativeModel, HybridParams, OnDeviceParams } from 'firebase/ai';
import type { InferenceModeName } from '@/contracts';
import { ModelError } from './port';
import type { GenerateRequest, GenerateResult, ModelPort, ModelSource, TtsChunk, TtsRequest } from './port';
import { toCloudSchema } from './schema';

/** The part of `firebase/ai` this adapter uses; tests pass a fake with the same shape. */
export interface SdkModule {
  getGenerativeModel: typeof import('firebase/ai').getGenerativeModel;
  InferenceMode: Record<InferenceModeName, HybridParams['mode']>;
}

const TEXT_ONLY_EN: LanguageModelExpected[] = [{ type: 'text', languages: ['en'] }];

export function hasLanguageModel(): boolean {
  return 'LanguageModel' in globalThis;
}

function coreOptions(): { expectedInputs: LanguageModelExpected[]; expectedOutputs: LanguageModelExpected[] } {
  // Fresh arrays per call: the SDK keeps and may fill in the object it is given.
  return { expectedInputs: [...TEXT_ONLY_EN], expectedOutputs: [...TEXT_ONLY_EN] };
}

function mapSource(source: unknown): ModelSource {
  if (source === 'on_device') return 'on_device';
  if (source === 'in_cloud') return 'cloud';
  // The meter may only show what the SDK reported, so an answer without a source is not usable.
  throw new ModelError('unknown', 'the SDK did not report where the response was produced');
}

/** Maps SDK errors (AIError), fetch aborts and Chrome DOMExceptions onto ModelError kinds. */
export function normalizeSdkError(err: unknown): ModelError {
  if (err instanceof ModelError) return err;
  // SDK boundary: AIError and DOMException are read by shape, so no SDK class is needed at run time.
  const e = (typeof err === 'object' && err !== null ? err : {}) as {
    name?: unknown; code?: unknown; message?: unknown; customErrorData?: { status?: unknown; errorDetails?: unknown } | null;
  };
  const message = typeof e.message === 'string' && e.message ? e.message : String(err);
  const name = typeof e.name === 'string' ? e.name : '';
  const code = typeof e.code === 'string' ? e.code : '';
  const status = e.customErrorData?.status;
  if (typeof status === 'number') {
    // The quota that ran out is named in the details ("…PerDayPerProjectPerModel-FreeTier"), not
    // always in the message. Only that fact is carried over; the details hold no request content.
    const daily = status === 429 && /per_?day/i.test(safeJson(e.customErrorData?.errorDetails));
    return new ModelError('http', daily && !/per[\s_-]?day|daily/i.test(message) ? `${message} (per day quota)` : message, status);
  }
  if (name === 'TimeoutError' || (name === 'AbortError' && /time(?:d)?\s*out|timeout/i.test(message))) return new ModelError('timeout', message);
  if (name === 'AbortError') return new ModelError('aborted', message);
  if (code === 'response-error' || code === 'parse-failed') return new ModelError('blocked', message);
  if (['unsupported', 'api-not-enabled', 'no-model', 'no-api-key', 'no-app-id', 'no-project-id'].includes(code)) return new ModelError('unavailable', message);
  if (code === 'fetch-error' || (code === 'error' && /fetch/i.test(message)) || name === 'TypeError') return new ModelError('network', message);
  if (typeof DOMException !== 'undefined' && err instanceof DOMException) return new ModelError('device', message);
  return new ModelError('unknown', message);
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return '';
  }
}

function base64ToBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function onDeviceParams(req: GenerateRequest): OnDeviceParams {
  // Chrome's prompt() options. The SDK's own type only lists responseConstraint, but the object
  // is passed through as-is, so signal and omitResponseConstraintInput reach Chrome.
  const promptOptions: LanguageModelPromptOptions = { signal: req.signal };
  if (req.schema) {
    promptOptions.responseConstraint = req.schema;
    // The schema constrains decoding; do not also spend input tokens on it. Every prompt
    // describes its JSON in words and examples instead.
    promptOptions.omitResponseConstraintInput = true;
  }
  return {
    createOptions: {
      ...coreOptions(),
      signal: req.signal,
      // On-device there is no systemInstruction: the system prompt opens the session.
      ...(req.system ? { initialPrompts: [{ role: 'system' as const, content: [{ type: 'text' as const, value: req.system }] }] } : {}),
    },
    promptOptions,
  };
}

function inCloudParams(req: GenerateRequest, model: string): NonNullable<HybridParams['inCloudParams']> {
  const config: GenerationConfig = {
    ...(req.schema ? { responseMimeType: 'application/json', responseSchema: toCloudSchema(req.schema) } : {}),
    ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
    // 3.8 flash thinks by default (3-8 s a turn); with no thinking budget it answers in ~2.5 s.
    ...(model.startsWith('gemini-3.8-flash') && !model.endsWith('-tts') ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
  };
  const generationConfig: GenerationConfig | undefined = Object.keys(config).length > 0 ? config : undefined;
  return {
    model,
    ...(req.system ? { systemInstruction: req.system } : {}),
    ...(generationConfig ? { generationConfig } : {}),
  };
}

export function createSdkPort(getAi: () => unknown, loadSdk: () => Promise<SdkModule> = () => import('firebase/ai')): ModelPort {
  let sdkPromise: Promise<SdkModule> | null = null;
  // The SDK keeps one Chrome session per model object so the model stays loaded; holding the
  // latest object keeps Gemini Nano warm between calls. Each call still gets a fresh session.
  const warm: { model: GenerativeModel | null } = { model: null };

  async function open(): Promise<{ sdk: SdkModule; ai: AI }> {
    try {
      sdkPromise ??= loadSdk();
      const sdk = await sdkPromise;
      // SDK boundary: AiDeps.getAi is typed unknown so the contracts stay free of Firebase types.
      return { sdk, ai: getAi() as AI };
    } catch (err) {
      sdkPromise = null;
      throw new ModelError('unavailable', `Firebase AI is not available: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return {
    async generate(req: GenerateRequest): Promise<GenerateResult> {
      const deviceOnly = req.mode === 'ONLY_ON_DEVICE';
      const { cloudModel } = req;
      if (deviceOnly && !hasLanguageModel()) throw new ModelError('unavailable', 'this browser has no on-device model');
      if (!deviceOnly && !cloudModel) throw new ModelError('unavailable', 'no cloud model was given');
      const { sdk, ai } = await open();
      try {
        // One mode per call, and only that mode's parameters: nothing for the SDK to switch to.
        const params: HybridParams = deviceOnly || !cloudModel
          ? { mode: sdk.InferenceMode.ONLY_ON_DEVICE, onDeviceParams: onDeviceParams(req) }
          : { mode: sdk.InferenceMode.ONLY_IN_CLOUD, inCloudParams: inCloudParams(req, cloudModel) };
        const model = sdk.getGenerativeModel(ai, params);
        if (deviceOnly) warm.model = model;
        const { response } = await model.generateContent(req.prompt, { signal: req.signal, timeout: req.timeoutMs });
        const source = mapSource(response.inferenceSource);
        const text = response.text();
        if (!text.trim()) throw new ModelError('blocked', 'the model returned no text');
        return source === 'cloud' && req.cloudModel ? { text, source, model: req.cloudModel } : { text, source };
      } catch (err) {
        throw normalizeSdkError(err);
      }
    },

    async *ttsStream(req: TtsRequest): AsyncGenerator<TtsChunk> {
      const { sdk, ai } = await open();
      try {
        // Plain cloud model: speech has no on-device path, so there is no hybrid mode to set.
        const model = sdk.getGenerativeModel(ai, {
          model: req.model,
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: req.voice } } },
          },
        });
        const result = await model.generateContentStream(req.text, { signal: req.signal, timeout: req.timeoutMs });
        for await (const chunk of result.stream) {
          const source = mapSource(chunk.inferenceSource);
          for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
            if ('inlineData' in part && part.inlineData?.data) {
              yield { data: base64ToBuffer(part.inlineData.data), mimeType: part.inlineData.mimeType, source };
            }
          }
        }
      } catch (err) {
        throw normalizeSdkError(err);
      }
    },

    async onDeviceAvailability(): Promise<AvailabilityStatus | 'unsupported'> {
      if (!hasLanguageModel()) return 'unsupported';
      return LanguageModel.availability(coreOptions());
    },

    async downloadOnDevice(onProgress: (fraction: number) => void): Promise<void> {
      if (!hasLanguageModel()) throw new ModelError('unavailable', 'this browser has no on-device model');
      const { sdk, ai } = await open();
      try {
        const model = sdk.getGenerativeModel(ai, { mode: sdk.InferenceMode.ONLY_ON_DEVICE, onDeviceParams: { createOptions: coreOptions() } });
        warm.model = model;
        await model.initializeDeviceModel(onProgress);
        // initializeDeviceModel also resolves when there was nothing to download; make sure of the result.
        const now = await LanguageModel.availability(coreOptions());
        if (now !== 'available') throw new ModelError('device', `the on-device model is ${now} after the download`);
      } catch (err) {
        throw normalizeSdkError(err);
      }
    },
  };
}
