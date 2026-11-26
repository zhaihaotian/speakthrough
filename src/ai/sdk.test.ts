// The SDK adapter, driven by a fake `firebase/ai` module: these tests pin the exact option
// structure hybrid inference needs (docs/ARCHITECTURE.md §1) without loading Firebase.

import { afterEach, describe, expect, it } from 'vitest';
import { ModelError } from './port';
import type { GenerateRequest } from './port';
import { obj, oneOf, schemaProblems, str } from './schema';
import { createSdkPort, normalizeSdkError } from './sdk';
import type { SdkModule } from './sdk';

type Params = Record<string, unknown> & {
  onDeviceParams?: { createOptions?: Record<string, unknown>; promptOptions?: Record<string, unknown> };
  inCloudParams?: Record<string, unknown> & { generationConfig?: Record<string, unknown> };
  generationConfig?: Record<string, unknown>;
};

interface FakeSdk {
  sdk: SdkModule;
  models: Params[];
  prompts: { prompt: unknown; options: Record<string, unknown> }[];
  loads: number;
  respond: () => unknown;
  stream: () => unknown;
  initialize: (onProgress: (fraction: number) => void) => Promise<void>;
}

function fakeSdk(): FakeSdk {
  const fake: FakeSdk = {
    models: [], prompts: [], loads: 0,
    respond: () => ({ response: { inferenceSource: 'on_device', text: () => '{"ok":true}' } }),
    stream: () => ({ stream: (async function* () { /* empty */ })() }),
    initialize: async () => {},
    sdk: undefined as unknown as SdkModule,
  };
  fake.sdk = {
    InferenceMode: { PREFER_ON_DEVICE: 'prefer_on_device', ONLY_ON_DEVICE: 'only_on_device', ONLY_IN_CLOUD: 'only_in_cloud', PREFER_IN_CLOUD: 'prefer_in_cloud' },
    getGenerativeModel: (_ai: unknown, params: unknown) => {
      fake.models.push(params as Params);
      return {
        generateContent: async (prompt: unknown, options: Record<string, unknown>) => { fake.prompts.push({ prompt, options }); return fake.respond(); },
        generateContentStream: async (prompt: unknown, options: Record<string, unknown>) => { fake.prompts.push({ prompt, options }); return fake.stream(); },
        initializeDeviceModel: (onProgress: (fraction: number) => void) => fake.initialize(onProgress),
      };
    },
  } as unknown as SdkModule;
  return fake;
}

const SCHEMA = obj({ category: oneOf(['a', 'b']), note: str() });
const TEXT_ONLY = [{ type: 'text', languages: ['en'] }];

function request(patch: Partial<GenerateRequest> = {}): GenerateRequest {
  return { mode: 'ONLY_ON_DEVICE', system: 'You label things.', prompt: 'label this', schema: SCHEMA, cloudModel: null, timeoutMs: 8000, signal: new AbortController().signal, ...patch };
}

const globals = globalThis as { LanguageModel?: unknown };
function installLanguageModel(availability: string | (() => Promise<string>) = 'available'): { asked: unknown[] } {
  const asked: unknown[] = [];
  globals.LanguageModel = {
    availability: (options: unknown) => { asked.push(options); return typeof availability === 'string' ? Promise.resolve(availability) : availability(); },
  };
  return { asked };
}

function port(fake: FakeSdk, getAi: () => unknown = () => ({ app: 'test' })) {
  return createSdkPort(getAi, () => { fake.loads += 1; return Promise.resolve(fake.sdk); });
}

afterEach(() => { delete globals.LanguageModel; });

describe('generate: option structure', () => {
  it('ONLY_ON_DEVICE without a LanguageModel API is refused before the SDK is touched (firebase-js-sdk#10635)', async () => {
    const fake = fakeSdk();
    let aiCalls = 0;
    const error: unknown = await port(fake, () => { aiCalls += 1; return {}; }).generate(request()).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ModelError);
    expect((error as ModelError).kind).toBe('unavailable');
    expect(fake.loads).toBe(0);
    expect(aiCalls).toBe(0);
    expect(fake.models).toHaveLength(0);
  });

  it('getAi and the SDK are only loaded when a call is made', async () => {
    installLanguageModel();
    const fake = fakeSdk();
    let aiCalls = 0;
    const p = port(fake, () => { aiCalls += 1; return {}; });
    expect([fake.loads, aiCalls]).toEqual([0, 0]);
    await p.generate(request());
    await p.generate(request());
    expect([fake.loads, aiCalls]).toEqual([1, 2]);
  });

  it('ONLY_ON_DEVICE: text-only expected inputs, system prompt in initialPrompts, schema as responseConstraint, no cloud params', async () => {
    installLanguageModel();
    const fake = fakeSdk();
    const req = request();
    const result = await port(fake).generate(req);
    expect(result).toEqual({ text: '{"ok":true}', source: 'on_device' });
    const params = fake.models[0];
    expect(Object.keys(params ?? {}).sort()).toEqual(['mode', 'onDeviceParams']);
    expect(params?.mode).toBe('only_on_device');
    expect(params?.onDeviceParams?.createOptions).toEqual({
      expectedInputs: TEXT_ONLY,
      expectedOutputs: TEXT_ONLY,
      signal: req.signal,
      initialPrompts: [{ role: 'system', content: [{ type: 'text', value: 'You label things.' }] }],
    });
    expect(params?.onDeviceParams?.promptOptions).toEqual({ signal: req.signal, responseConstraint: SCHEMA, omitResponseConstraintInput: true });
    expect(schemaProblems(params?.onDeviceParams?.promptOptions?.responseConstraint)).toEqual([]);
    expect(fake.prompts[0]).toEqual({ prompt: 'label this', options: { signal: req.signal, timeout: 8000 } });
  });

  it('PREFER_ON_DEVICE: cloud settings live in inCloudParams, never at the top level', async () => {
    installLanguageModel();
    const fake = fakeSdk();
    fake.respond = () => ({ response: { inferenceSource: 'in_cloud', text: () => '{"ok":true}' } });
    const result = await port(fake).generate(request({ mode: 'PREFER_ON_DEVICE', cloudModel: 'gemini-3.5-flash-lite' }));
    expect(result).toEqual({ text: '{"ok":true}', source: 'cloud', model: 'gemini-3.5-flash-lite' });
    const params = fake.models[0];
    expect(Object.keys(params ?? {}).sort()).toEqual(['inCloudParams', 'mode', 'onDeviceParams']);
    expect(params?.mode).toBe('prefer_on_device');
    expect(params?.inCloudParams).toEqual({
      model: 'gemini-3.5-flash-lite',
      systemInstruction: 'You label things.',
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'object',
          properties: { category: { type: 'string', enum: ['a', 'b'] }, note: { type: 'string' } },
          propertyOrdering: ['category', 'note'],
          required: ['category', 'note'],
        },
      },
    });
    expect(JSON.stringify(params?.inCloudParams)).not.toContain('additionalProperties');
    expect(params?.onDeviceParams?.createOptions?.expectedInputs).toEqual(TEXT_ONLY);
  });

  it('ONLY_IN_CLOUD: no on-device params; works without a LanguageModel API', async () => {
    const fake = fakeSdk();
    fake.respond = () => ({ response: { inferenceSource: 'in_cloud', text: () => 'hello' } });
    const result = await port(fake).generate(request({ mode: 'ONLY_IN_CLOUD', cloudModel: 'gemini-3.8-flash', schema: null, system: '' }));
    expect(result).toEqual({ text: 'hello', source: 'cloud', model: 'gemini-3.8-flash' });
    // 3.8 flash runs with no thinking budget (lead mode's interviewer latency, 2026-11-26).
    expect(fake.models[0]).toEqual({ mode: 'only_in_cloud', inCloudParams: { model: 'gemini-3.8-flash', generationConfig: { thinkingConfig: { thinkingBudget: 0 } } } });
  });

  it('a free-text on-device prompt sends no response constraint', async () => {
    installLanguageModel();
    const fake = fakeSdk();
    const req = request({ schema: null, system: '' });
    await port(fake).generate(req);
    expect(fake.models[0]?.onDeviceParams).toEqual({ createOptions: { expectedInputs: TEXT_ONLY, expectedOutputs: TEXT_ONLY, signal: req.signal }, promptOptions: { signal: req.signal } });
  });

  it('refuses a cloud-capable mode without a cloud model', async () => {
    await expect(port(fakeSdk()).generate(request({ mode: 'ONLY_IN_CLOUD', cloudModel: null }))).rejects.toMatchObject({ kind: 'unavailable' });
  });
});

describe('generate: results and errors', () => {
  it('takes the source from response.inferenceSource and nothing else', async () => {
    installLanguageModel();
    const fake = fakeSdk();
    fake.respond = () => ({ response: { text: () => 'hello' } });
    await expect(port(fake).generate(request())).rejects.toBeInstanceOf(ModelError);
  });

  it('treats an empty answer as a failure', async () => {
    installLanguageModel();
    const fake = fakeSdk();
    fake.respond = () => ({ response: { inferenceSource: 'on_device', text: () => '  ' } });
    await expect(port(fake).generate(request())).rejects.toMatchObject({ kind: 'blocked' });
  });

  it('reports a missing Firebase instance as unavailable', async () => {
    installLanguageModel();
    const p = port(fakeSdk(), () => { throw new Error('Firebase is not initialised'); });
    await expect(p.generate(request())).rejects.toMatchObject({ kind: 'unavailable', message: expect.stringContaining('Firebase is not initialised') as unknown });
  });

  it('normalises SDK, fetch and Chrome errors', () => {
    const aiError = (code: string, message: string, status?: number): unknown => Object.assign(new Error(message), { name: 'FirebaseError', code, customErrorData: status ? { status } : undefined });
    expect(normalizeSdkError(aiError('fetch-error', 'Error fetching: [503 ] high demand', 503))).toMatchObject({ kind: 'http', status: 503 });
    expect(normalizeSdkError(aiError('fetch-error', 'quota', 429))).toMatchObject({ kind: 'http', status: 429 });
    expect(normalizeSdkError(aiError('api-not-enabled', 'enable it', 403))).toMatchObject({ kind: 'http', status: 403 });
    expect(normalizeSdkError(new DOMException('Timeout has expired.', 'AbortError')).kind).toBe('timeout');
    expect(normalizeSdkError(new DOMException('The user aborted a request.', 'AbortError')).kind).toBe('aborted');
    expect(normalizeSdkError(new DOMException('unable to create a session', 'UnknownError')).kind).toBe('device');
    expect(normalizeSdkError(new DOMException('The request is not allowed', 'NotAllowedError')).kind).toBe('device');
    expect(normalizeSdkError(aiError('unsupported', 'Inference mode is ONLY_ON_DEVICE, but an on-device model is not available.')).kind).toBe('unavailable');
    expect(normalizeSdkError(aiError('error', 'Error fetching from https://x: Failed to fetch')).kind).toBe('network');
    expect(normalizeSdkError(aiError('response-error', 'Response was blocked')).kind).toBe('blocked');
    expect(normalizeSdkError('weird').kind).toBe('unknown');
    const same = new ModelError('http', 'x', 500);
    expect(normalizeSdkError(same)).toBe(same);
  });

  it('marks a 429 whose details name a per-day quota, so the client can skip that model', () => {
    const quota = Object.assign(new Error('Error fetching: [429 ] Resource has been exhausted (e.g. check quota).'), {
      name: 'FirebaseError', code: 'fetch-error',
      customErrorData: { status: 429, errorDetails: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] },
    });
    const error = normalizeSdkError(quota);
    expect(error).toMatchObject({ kind: 'http', status: 429 });
    expect(error.message).toMatch(/per day/);
    const perMinute = Object.assign(new Error('[429 ] Resource has been exhausted'), {
      name: 'FirebaseError', code: 'fetch-error', customErrorData: { status: 429, errorDetails: [{ violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' }] }] },
    });
    expect(normalizeSdkError(perMinute).message).not.toMatch(/per day/);
  });

  it('passes SDK failures on as ModelErrors', async () => {
    installLanguageModel();
    const fake = fakeSdk();
    fake.respond = () => { throw new DOMException('unable to create a session', 'UnknownError'); };
    await expect(port(fake).generate(request())).rejects.toMatchObject({ name: 'ModelError', kind: 'device' });
  });
});

describe('ttsStream', () => {
  it('asks the voice model for audio and yields decoded chunks as they arrive', async () => {
    const fake = fakeSdk();
    const part = (text: string, mimeType: string) => ({ inlineData: { data: btoa(text), mimeType } });
    fake.stream = () => ({
      stream: (async function* () {
        yield { inferenceSource: 'in_cloud', candidates: [{ content: { parts: [part('abc', 'audio/L16;codec=pcm;rate=24000')] } }] };
        yield { inferenceSource: 'in_cloud', candidates: [{ content: { parts: [{ text: 'ignored' }, part('de', 'audio/L16;codec=pcm;rate=24000')] } }] };
        yield { inferenceSource: 'in_cloud', candidates: [] };
      })(),
    });
    const signal = new AbortController().signal;
    const chunks = [];
    for await (const c of port(fake).ttsStream({ text: 'Say calmly: Hi.', model: 'gemini-3.8-flash-tts', voice: 'Kore', timeoutMs: 12000, signal })) chunks.push(c);
    expect(chunks.map((c) => [new TextDecoder().decode(c.data), c.mimeType, c.source])).toEqual([
      ['abc', 'audio/L16;codec=pcm;rate=24000', 'cloud'], ['de', 'audio/L16;codec=pcm;rate=24000', 'cloud'],
    ]);
    expect(fake.models[0]).toEqual({
      model: 'gemini-3.8-flash-tts',
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } } },
    });
    expect(fake.prompts[0]).toEqual({ prompt: 'Say calmly: Hi.', options: { signal, timeout: 12000 } });
  });

  it('normalises a failing stream', async () => {
    const fake = fakeSdk();
    fake.stream = () => { throw Object.assign(new Error('high demand'), { code: 'fetch-error', customErrorData: { status: 500 } }); };
    const iterate = async (): Promise<void> => {
      for await (const _ of port(fake).ttsStream({ text: 'x', model: 'm', voice: 'Kore', timeoutMs: 1, signal: new AbortController().signal })) { /* drain */ }
    };
    await expect(iterate()).rejects.toMatchObject({ kind: 'http', status: 500 });
  });
});

describe('on-device availability and download', () => {
  it("says 'unsupported' when the browser has no LanguageModel API", async () => {
    expect(await port(fakeSdk()).onDeviceAvailability()).toBe('unsupported');
  });

  it('probes with text-only English options, or Chrome reports the model unavailable', async () => {
    const { asked } = installLanguageModel('downloadable');
    expect(await port(fakeSdk()).onDeviceAvailability()).toBe('downloadable');
    expect(asked).toEqual([{ expectedInputs: TEXT_ONLY, expectedOutputs: TEXT_ONLY }]);
  });

  it('downloads through initializeDeviceModel and checks that the model is ready afterwards', async () => {
    installLanguageModel('available');
    const fake = fakeSdk();
    fake.initialize = async (onProgress) => { onProgress(0.25); onProgress(1); };
    const seen: number[] = [];
    await port(fake).downloadOnDevice((fraction) => seen.push(fraction));
    expect(seen).toEqual([0.25, 1]);
    expect(fake.models[0]).toEqual({ mode: 'only_on_device', onDeviceParams: { createOptions: { expectedInputs: TEXT_ONLY, expectedOutputs: TEXT_ONLY } } });
  });

  it('rejects when the model is still not available after the download, or cannot be downloaded here', async () => {
    installLanguageModel('unavailable');
    await expect(port(fakeSdk()).downloadOnDevice(() => {})).rejects.toMatchObject({ kind: 'device' });
    delete globals.LanguageModel;
    await expect(port(fakeSdk()).downloadOnDevice(() => {})).rejects.toMatchObject({ kind: 'unavailable' });
  });

  it('passes a download failure on (for example no user gesture)', async () => {
    installLanguageModel('downloadable');
    const fake = fakeSdk();
    fake.initialize = () => Promise.reject(new DOMException('Requires a user gesture', 'NotAllowedError'));
    await expect(port(fake).downloadOnDevice(() => {})).rejects.toMatchObject({ kind: 'device' });
  });
});
