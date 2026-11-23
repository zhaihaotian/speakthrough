// Stand-ins for Chrome's Translator and LanguageDetector statics.

export class FakeTranslatorApi {
  state: AvailabilityStatus | Error = 'available';
  createError: Error | null = null;
  /** Fractions fired as downloadprogress events before create() resolves. */
  progress: number[] = [];
  translateError: Error | null = null;
  /** When true, translate() never answers. */
  hang = false;
  availabilityCalls: TranslatorCoreOptions[] = [];
  createCalls: TranslatorCoreOptions[] = [];
  translated: string[] = [];

  availability = async (options: TranslatorCoreOptions): Promise<AvailabilityStatus> => {
    this.availabilityCalls.push(options);
    if (this.state instanceof Error) throw this.state;
    return this.state;
  };

  create = async (options: Parameters<TranslatorStatic['create']>[0]): Promise<Translator> => {
    this.createCalls.push({ sourceLanguage: options.sourceLanguage, targetLanguage: options.targetLanguage });
    if (options.monitor) {
      const monitor = new EventTarget();
      options.monitor(monitor as CreateMonitor);
      for (const loaded of this.progress) {
        monitor.dispatchEvent(Object.assign(new Event('downloadprogress'), { loaded, total: 1 }));
      }
    }
    if (this.createError) throw this.createError;
    this.state = 'available';
    return {
      sourceLanguage: options.sourceLanguage,
      targetLanguage: options.targetLanguage,
      translate: (input: string): Promise<string> => {
        this.translated.push(input);
        if (this.hang) return new Promise<string>(() => {});
        if (this.translateError) return Promise.reject(this.translateError);
        return Promise.resolve(` EN[${input}] `);
      },
      translateStreaming: () => { throw new Error('not used'); },
      destroy: () => {},
    };
  };
}

export class FakeDetectorApi {
  state: AvailabilityStatus = 'available';
  /** What detect() answers: the top language and its confidence, or an error. */
  answer: { detectedLanguage: string; confidence: number } | Error = { detectedLanguage: 'zh', confidence: 0.99 };
  createCalls = 0;
  detected: string[] = [];

  availability = async (): Promise<AvailabilityStatus> => this.state;

  create = async (): Promise<LanguageDetector> => {
    this.createCalls += 1;
    return {
      detect: async (input: string) => {
        this.detected.push(input);
        if (this.answer instanceof Error) throw this.answer;
        return [this.answer, { detectedLanguage: 'und', confidence: 0.01 }];
      },
      destroy: () => {},
    };
  };
}
