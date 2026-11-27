// Ambient types for the Chrome API that lib.dom.d.ts does not declare yet: the Prompt API
// (LanguageModel, Gemini Nano).
// They are `declare var`, so always feature-detect first: `'LanguageModel' in self`.
// Lead-owned: do not add other global declarations elsewhere.

type AvailabilityStatus = 'unavailable' | 'downloadable' | 'downloading' | 'available';

interface CreateMonitor extends EventTarget {
  addEventListener(type: 'downloadprogress', listener: (event: ProgressEvent) => void, options?: boolean | AddEventListenerOptions): void;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void;
}

// ---- Prompt API: LanguageModel (Gemini Nano) --------------------------------------------------

interface LanguageModelExpected {
  type: 'text' | 'image' | 'audio';
  languages?: string[];
}

interface LanguageModelMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | { type: 'text' | 'image' | 'audio'; value: unknown }[];
  prefix?: boolean;
}

interface LanguageModelCreateCoreOptions {
  topK?: number;
  temperature?: number;
  expectedInputs?: LanguageModelExpected[];
  expectedOutputs?: LanguageModelExpected[];
}

interface LanguageModelCreateOptions extends LanguageModelCreateCoreOptions {
  signal?: AbortSignal;
  monitor?: (monitor: CreateMonitor) => void;
  initialPrompts?: LanguageModelMessage[];
}

interface LanguageModelPromptOptions {
  responseConstraint?: object;
  omitResponseConstraintInput?: boolean;
  signal?: AbortSignal;
}

interface LanguageModel extends EventTarget {
  prompt(input: string | LanguageModelMessage[], options?: LanguageModelPromptOptions): Promise<string>;
  promptStreaming(input: string | LanguageModelMessage[], options?: LanguageModelPromptOptions): ReadableStream<string>;
  append(input: string | LanguageModelMessage[], options?: { signal?: AbortSignal }): Promise<void>;
  measureInputUsage(input: string | LanguageModelMessage[], options?: LanguageModelPromptOptions): Promise<number>;
  readonly inputUsage: number;
  readonly inputQuota: number;
  clone(options?: { signal?: AbortSignal }): Promise<LanguageModel>;
  destroy(): void;
}

interface LanguageModelStatic {
  create(options?: LanguageModelCreateOptions): Promise<LanguageModel>;
  availability(options?: LanguageModelCreateCoreOptions): Promise<AvailabilityStatus>;
  params(): Promise<{ defaultTopK: number; maxTopK: number; defaultTemperature: number; maxTemperature: number } | null>;
}
declare var LanguageModel: LanguageModelStatic;

// ---- Vite: raw imports of the Python harness --------------------------------------------------

declare module '*.py?raw' {
  const source: string;
  export default source;
}
