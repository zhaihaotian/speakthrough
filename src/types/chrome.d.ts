// Ambient types for Chrome APIs that lib.dom.d.ts does not declare yet: on-device speech
// recognition, the Prompt API (LanguageModel), Translator and LanguageDetector.
// They are `declare var`, so always feature-detect first: `'LanguageModel' in self`.
// Lead-owned: do not add other global declarations elsewhere.

type AvailabilityStatus = 'unavailable' | 'downloadable' | 'downloading' | 'available';

interface CreateMonitor extends EventTarget {
  addEventListener(type: 'downloadprogress', listener: (event: ProgressEvent) => void, options?: boolean | AddEventListenerOptions): void;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void;
}

// ---- Web Speech API: SpeechRecognition -------------------------------------------------------

interface SpeechRecognitionPhrase {
  readonly phrase: string;
  readonly boost: number;
}
declare var SpeechRecognitionPhrase: { new (phrase: string, boost?: number): SpeechRecognitionPhrase };

interface SpeechRecognitionAvailabilityOptions {
  langs: string[];
  processLocally?: boolean;
  /** Chrome 158: on this device only 'command' is available on-device (device-measurements.md). */
  quality?: 'command' | 'dictation' | 'conversation';
}

interface SpeechRecognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  /** Chrome 139+: true = recognise on this device; audio is not sent to a server. */
  processLocally: boolean;
  /** Contextual biasing; only honoured when processLocally is true. */
  phrases: SpeechRecognitionPhrase[];
  /** Chrome 158 (on the prototype; v0.3 probes it): the recogniser writes punctuation it infers. */
  unspokenPunctuation?: boolean;
  /** Chrome 158: recogniser tier; leave the default (dictation/conversation drop phrases and are not on-device here). */
  quality?: 'command' | 'dictation' | 'conversation';
  /** Works with processLocally true and false when the track comes from getUserMedia or WebAudio (measured). */
  start(audioTrack?: MediaStreamTrack): void;
  stop(): void;
  abort(): void;
  onaudiostart: ((this: SpeechRecognition, ev: Event) => unknown) | null;
  onaudioend: ((this: SpeechRecognition, ev: Event) => unknown) | null;
  onsoundstart: ((this: SpeechRecognition, ev: Event) => unknown) | null;
  onsoundend: ((this: SpeechRecognition, ev: Event) => unknown) | null;
  onspeechstart: ((this: SpeechRecognition, ev: Event) => unknown) | null;
  onspeechend: ((this: SpeechRecognition, ev: Event) => unknown) | null;
  onstart: ((this: SpeechRecognition, ev: Event) => unknown) | null;
  onend: ((this: SpeechRecognition, ev: Event) => unknown) | null;
  onerror: ((this: SpeechRecognition, ev: SpeechRecognitionErrorEvent) => unknown) | null;
  onnomatch: ((this: SpeechRecognition, ev: SpeechRecognitionEvent) => unknown) | null;
  onresult: ((this: SpeechRecognition, ev: SpeechRecognitionEvent) => unknown) | null;
}

interface SpeechRecognitionStatic {
  new (): SpeechRecognition;
  available(options: SpeechRecognitionAvailabilityOptions): Promise<AvailabilityStatus>;
  install(options: SpeechRecognitionAvailabilityOptions): Promise<boolean>;
}
declare var SpeechRecognition: SpeechRecognitionStatic;
declare var webkitSpeechRecognition: SpeechRecognitionStatic;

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

// ---- Translator and LanguageDetector ----------------------------------------------------------

interface TranslatorCoreOptions {
  sourceLanguage: string;
  targetLanguage: string;
}

interface Translator {
  translate(input: string, options?: { signal?: AbortSignal }): Promise<string>;
  translateStreaming(input: string, options?: { signal?: AbortSignal }): ReadableStream<string>;
  readonly sourceLanguage: string;
  readonly targetLanguage: string;
  destroy(): void;
}

interface TranslatorStatic {
  create(options: TranslatorCoreOptions & { monitor?: (monitor: CreateMonitor) => void; signal?: AbortSignal }): Promise<Translator>;
  availability(options: TranslatorCoreOptions): Promise<AvailabilityStatus>;
}
declare var Translator: TranslatorStatic;

interface LanguageDetector {
  detect(input: string, options?: { signal?: AbortSignal }): Promise<{ detectedLanguage: string; confidence: number }[]>;
  destroy(): void;
}

interface LanguageDetectorStatic {
  create(options?: { expectedInputLanguages?: string[]; monitor?: (monitor: CreateMonitor) => void; signal?: AbortSignal }): Promise<LanguageDetector>;
  availability(options?: { expectedInputLanguages?: string[] }): Promise<AvailabilityStatus>;
}
declare var LanguageDetector: LanguageDetectorStatic;

// ---- Vite: raw imports of the Python harness --------------------------------------------------

declare module '*.py?raw' {
  const source: string;
  export default source;
}
