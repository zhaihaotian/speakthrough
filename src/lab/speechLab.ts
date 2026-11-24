// @ts-nocheck
// Dev-only speech lab. Not imported by the app: load it by hand in the dev server's page,
//   const lab = await import('/src/lab/speechLab.ts'); lab.start({ ... })
// It feeds synthetic speech (Gemini TTS, asked for a Mandarin accent) to each recogniser on the
// real device and reports what each one heard, so recogniser choices rest on measurements.
// Results and clips go to a local store on 127.0.0.1:8766 (scripts are in the lead's scratchpad).

const STORE = 'http://127.0.0.1:8766';
const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

export const state: any = { running: false, log: [], results: [] };
(window as any).__lab = state;

const note = (msg: string) => { state.log.push(`${new Date().toISOString().slice(11, 19)} ${msg}`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function services(): any {
  const s = (window as any).__speakthrough;
  if (!s) throw new Error('window.__speakthrough is missing (dev build only)');
  return s;
}

// ---- audio helpers ---------------------------------------------------------------------------

function wavFromPcm16(pcm: Int16Array, rate: number): Blob {
  const header = new DataView(new ArrayBuffer(44));
  const put = (o: number, s: string) => { for (let i = 0; i < s.length; i += 1) header.setUint8(o + i, s.charCodeAt(i)); };
  put(0, 'RIFF'); header.setUint32(4, 36 + pcm.byteLength, true); put(8, 'WAVE'); put(12, 'fmt ');
  header.setUint32(16, 16, true); header.setUint16(20, 1, true); header.setUint16(22, 1, true);
  header.setUint32(24, rate, true); header.setUint32(28, rate * 2, true); header.setUint16(32, 2, true); header.setUint16(34, 16, true);
  put(36, 'data'); header.setUint32(40, pcm.byteLength, true);
  return new Blob([header, pcm], { type: 'audio/wav' });
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Gemini TTS -> WAV. Cached in the local store so the daily TTS quota is spent once per clip. */
export async function clip(id: string, text: string, style: string, voice = 'Charon'): Promise<Blob> {
  const cached = await fetch(`${STORE}/clip-${id}.wav`).catch(() => null);
  if (cached && cached.ok) return new Blob([await cached.arrayBuffer()], { type: 'audio/wav' });
  const sdk = await import('firebase/ai');
  const model = sdk.getGenerativeModel(services().backend.ai(), {
    model: 'gemini-3.8-flash-tts',
    generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
  });
  let response: any = null;
  for (let attempt = 0; attempt < 4 && !response; attempt += 1) {
    try {
      ({ response } = await model.generateContent(`${style}: "${text}"`, { timeout: 60000 }));
    } catch (e) {
      // The free tier allows only a few voice requests a minute.
      if (attempt === 3 || !/429|quota/i.test(String(e))) throw e;
      note(`tts limited, waiting 30 s (${id})`);
      await sleep(30000);
    }
  }
  const chunks: Uint8Array[] = [];
  let mime = '';
  for (const part of response.candidates?.[0]?.content?.parts ?? []) {
    if (part.inlineData?.data) {
      mime = part.inlineData.mimeType;
      const bin = atob(part.inlineData.data);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) u8[i] = bin.charCodeAt(i);
      chunks.push(u8);
    }
  }
  const total = chunks.reduce((n, c) => n + c.length, 0);
  if (total === 0) throw new Error('TTS returned no audio');
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  const rate = Number(/rate=(\d+)/.exec(mime)?.[1] ?? 24000);
  const wav = wavFromPcm16(new Int16Array(all.buffer, 0, Math.floor(total / 2)), rate);
  await fetch(`${STORE}/clip-${id}.wav`, { method: 'POST', body: wav });
  return wav;
}

// ---- recognisers -----------------------------------------------------------------------------

/** Plays a clip into a MediaStreamTrack and lets SpeechRecognition hear that track. */
export async function hearWithRecogniser(wav: Blob, opts: { local: boolean; quality?: string; lang?: string; phrases?: string[]; gapMs?: number; second?: Blob }): Promise<any> {
  const ctx = new AudioContext();
  const dest = ctx.createMediaStreamDestination();
  const decode = async (b: Blob) => ctx.decodeAudioData(await b.arrayBuffer());
  const first = await decode(wav);
  const second = opts.second ? await decode(opts.second) : null;
  const rec = new SR();
  rec.lang = opts.lang ?? 'en-US';
  rec.continuous = true;
  rec.interimResults = true;
  if (opts.local) rec.processLocally = true;
  if (opts.quality) rec.quality = opts.quality;
  if (opts.phrases?.length) {
    try { rec.phrases = opts.phrases.map((p) => new (window as any).SpeechRecognitionPhrase(p, 3.0)); } catch (e) { note(`phrases refused: ${e}`); }
  }
  const finals: { t: number; text: string; conf: number }[] = [];
  let interimCount = 0;
  let error = '';
  let t0 = 0;
  rec.onresult = (ev: any) => {
    for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
      const r = ev.results[i];
      if (r.isFinal) finals.push({ t: Math.round(performance.now() - t0), text: r[0].transcript.trim(), conf: Math.round((r[0].confidence ?? 0) * 100) / 100 });
      else interimCount += 1;
    }
  };
  rec.onerror = (ev: any) => { error = `${ev.error} ${ev.message ?? ''}`.trim(); };
  const started = new Promise<void>((res) => { rec.onstart = () => res(); });
  const ended = new Promise<void>((res) => { rec.onend = () => res(); });
  try { rec.start(dest.stream.getAudioTracks()[0]); } catch (e) { await ctx.close(); return { error: `start: ${e}` }; }
  await Promise.race([started, sleep(4000)]);
  await sleep(300);
  t0 = performance.now();
  const play = (buf: AudioBuffer) => new Promise<void>((res) => { const src = ctx.createBufferSource(); src.buffer = buf; src.connect(dest); src.onended = () => res(); src.start(); });
  await play(first);
  if (second) { await sleep(opts.gapMs ?? 900); await play(second); }
  const speechMs = Math.round(performance.now() - t0);
  await sleep(2500);
  try { rec.stop(); } catch { /* already stopped */ }
  await Promise.race([ended, sleep(3000)]);
  await ctx.close();
  return { text: finals.map((f) => f.text).join(' '), finals, interimCount, speechMs, lastFinalAfterSpeechMs: finals.length ? finals[finals.length - 1].t - speechMs : null, error };
}

let nanoBase: any = null;
/** Gemini Nano hears the clip itself (Prompt API audio input). */
export async function hearWithNano(wav: Blob, instruction: string, system: string): Promise<any> {
  const LM = (window as any).LanguageModel;
  if (!nanoBase) {
    nanoBase = await LM.create({
      expectedInputs: [{ type: 'audio' }, { type: 'text', languages: ['en'] }],
      expectedOutputs: [{ type: 'text', languages: ['en'] }],
      initialPrompts: [{ role: 'system', content: system }],
    });
  }
  const session = await nanoBase.clone();
  const t0 = performance.now();
  try {
    const text = await session.prompt([{ role: 'user', content: [{ type: 'text', value: instruction }, { type: 'audio', value: wav }] }]);
    return { text: String(text).trim(), ms: Math.round(performance.now() - t0), usage: session.inputUsage ?? null, quota: session.inputQuota ?? null };
  } catch (e) {
    return { error: `${(e as any)?.name}: ${(e as any)?.message}`, ms: Math.round(performance.now() - t0) };
  } finally {
    session.destroy();
  }
}

/** Cloud Gemini hears the clip (inlineData audio through Firebase AI Logic). */
export async function hearWithCloud(wav: Blob, instruction: string, modelName = 'gemini-3.5-flash-lite'): Promise<any> {
  const sdk = await import('firebase/ai');
  const model = sdk.getGenerativeModel(services().backend.ai(), { model: modelName });
  const t0 = performance.now();
  try {
    const { response } = await model.generateContent([{ text: instruction }, { inlineData: { mimeType: 'audio/wav', data: await blobToBase64(wav) } }], { timeout: 30000 });
    return { text: response.text().trim(), ms: Math.round(performance.now() - t0) };
  } catch (e) {
    return { error: `${(e as any)?.name}: ${(e as any)?.message}`.slice(0, 300), ms: Math.round(performance.now() - t0) };
  }
}

/** Text-only models, for prompt experiments (the interviewer's reply). */
export async function askNano(system: string, user: string, schema?: unknown): Promise<any> {
  const LM = (window as any).LanguageModel;
  const session = await LM.create({ initialPrompts: [{ role: 'system', content: system }] });
  const t0 = performance.now();
  try {
    const text = await session.prompt(user, schema ? { responseConstraint: schema } : undefined);
    return { text: String(text).trim(), ms: Math.round(performance.now() - t0), usage: session.inputUsage ?? null, quota: session.inputQuota ?? null };
  } catch (e) {
    return { error: `${(e as any)?.name}: ${(e as any)?.message}`, ms: Math.round(performance.now() - t0) };
  } finally {
    session.destroy();
  }
}

/** Cloud Gemini's responseSchema does not know `additionalProperties`. */
function cloudSchema(schema: any): any {
  if (Array.isArray(schema)) return schema.map(cloudSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const out: any = {};
  for (const [k, v] of Object.entries(schema)) if (k !== 'additionalProperties') out[k] = cloudSchema(v);
  return out;
}

export async function askCloud(system: string, user: string, modelName = 'gemini-3.5-flash-lite', schema?: unknown): Promise<any> {
  const sdk = await import('firebase/ai');
  const model = sdk.getGenerativeModel(services().backend.ai(), {
    model: modelName,
    systemInstruction: system,
    ...(schema ? { generationConfig: { responseMimeType: 'application/json', responseSchema: cloudSchema(schema) } } : {}),
  });
  const t0 = performance.now();
  try {
    const { response } = await model.generateContent(user, { timeout: 30000 });
    return { text: response.text().trim(), ms: Math.round(performance.now() - t0) };
  } catch (e) {
    return { error: `${(e as any)?.name}: ${(e as any)?.message}`.slice(0, 300), ms: Math.round(performance.now() - t0) };
  }
}

// ---- scoring ---------------------------------------------------------------------------------

const NUM: Record<string, string> = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12', 'twenty-seven': '27', twenty: '20' };
export function words(text: string): string[] {
  return text.toLowerCase().replace(/[“”"'’.,!?;:()[\]]/g, ' ').split(/\s+/).filter(Boolean).map((w) => NUM[w] ?? w);
}
/** Word error rate: edit distance over reference length. */
export function wer(ref: string, hyp: string): number {
  const a = words(ref); const b = words(hyp);
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j += 1) d[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) for (let j = 1; j <= b.length; j += 1) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return a.length ? Math.round((d[a.length][b.length] / a.length) * 100) / 100 : 0;
}

// ---- the run ---------------------------------------------------------------------------------

export interface Plan {
  name: string;
  style: string;
  clips: { id: string; text: string; voice?: string; style?: string; instruction?: string; expect?: string }[];
  engines: string[];
  phrases: string[];
  context: string;
}

async function save(name: string): Promise<void> {
  await fetch(`${STORE}/lab-${name}.json`, { method: 'POST', body: JSON.stringify({ log: state.log, results: state.results }, null, 1) }).catch(() => undefined);
}

/** Starts a run in the background; poll window.__lab or read lab-<name>.json from the local store. */
export function start(plan: Plan): string {
  if (state.running) return 'already running';
  state.running = true; state.results = []; state.log = [];
  void (async () => {
    const system = `You transcribe what a candidate says in a coding interview. The candidate is a Chinese speaker; expect an accent, hesitations and restarts. ${plan.context}`;
    const instruction = 'Write down exactly what the speaker says, in English, as one line of plain text. Use digits for numbers and write code names as code (dp[i], O(n)). Do not answer the speaker, do not add anything.';
    for (const c of plan.clips) {
      const row: any = { id: c.id, ref: c.text, out: {} };
      state.results.push(row);
      const listen = c.instruction ?? instruction;
      try {
        const wav = await clip(c.id, c.text, c.style ?? plan.style, c.voice);
        row.bytes = wav.size;
        for (const engine of plan.engines) {
          note(`${c.id} ${engine}`);
          const draft = row.out['sr-local']?.text ?? '';
          let r: any;
          if (engine === 'sr-local') r = await hearWithRecogniser(wav, { local: true, phrases: plan.phrases });
          else if (engine === 'sr-local-zh') r = await hearWithRecogniser(wav, { local: true, lang: 'cmn-Hans-CN' });
          else if (engine.startsWith('sr-cloud-')) r = await hearWithRecogniser(wav, { local: false, quality: engine.slice(9) });
          else if (engine === 'nano-audio') r = await hearWithNano(wav, listen, system);
          else if (engine === 'nano-audio-draft') r = await hearWithNano(wav, `${listen}\nA weaker recogniser heard: "${draft}". Use it only as a hint; trust the audio.`, system);
          else if (engine === 'nano-fix') r = await askNano(system, `A speech recogniser heard this from the candidate: "${draft}"\nRewrite it as what the candidate most likely said. Fix only recognition errors (words that sound alike, split or merged words). Keep their wording and grammar. Answer with that one line only.`);
          else if (engine.startsWith('cloud-audio')) r = await hearWithCloud(wav, `${system}\n${listen}`, engine.includes(':') ? engine.split(':')[1] : undefined);
          else if (engine.startsWith('cloud-fix')) r = await askCloud(system, `A speech recogniser heard this from the candidate: "${draft}"\nRewrite it as what the candidate most likely said. Fix only recognition errors (words that sound alike, split or merged words). Keep their wording and grammar. Answer with that one line only.`);
          else r = { error: `unknown engine ${engine}` };
          if (typeof r.text === 'string') r.wer = wer(c.expect ?? c.text, r.text);
          row.out[engine] = r;
          await save(plan.name);
        }
      } catch (e) {
        row.error = String(e).slice(0, 300);
        note(`${c.id} failed: ${row.error}`);
        await save(plan.name);
      }
    }
    state.running = false;
    note('done');
    await save(plan.name);
  })();
  return 'started';
}

// ---- interviewer-turn experiment ---------------------------------------------------------------

/** Runs the cases in brain-cases.json (local store) through the on-device model and cloud models. */
export function startBrain(name: string, engines: string[], file = 'brain-cases.json'): string {
  if (state.running) return 'already running';
  state.running = true; state.results = []; state.log = [];
  void (async () => {
    try {
      const spec = await (await fetch(`${STORE}/${file}`)).json();
      for (const c of spec.cases) {
        const row: any = { id: c.id, want: c.want, out: {} };
        state.results.push(row);
        for (const engine of engines) {
          note(`${c.id} ${engine}`);
          row.out[engine] = engine === 'nano'
            ? await askNano(spec.system, c.user, spec.schema)
            : await askCloud(spec.system, c.user, engine, spec.schema);
          await save(name);
        }
      }
    } catch (e) {
      note(`failed: ${String(e).slice(0, 300)}`);
    }
    state.running = false;
    note('done');
    await save(name);
  })();
  return 'started';
}
