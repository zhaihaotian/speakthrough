// A hand-driven stand-in for Chrome's SpeechRecognition, for tests. Nothing happens by itself:
// the test fires `start`, results, errors and `end`, in whatever order it wants to prove safe.

export interface FakeResult {
  text: string;
  final?: boolean;
  confidence?: number;
}

function resultList(items: FakeResult[]): SpeechRecognitionResultList {
  const results = items.map((item) => {
    const alternative = { transcript: item.text, confidence: item.confidence ?? 0 };
    return { 0: alternative, length: 1, isFinal: item.final === true, item: () => alternative };
  });
  const list = { length: results.length, item: (i: number) => results[i] } as Record<string | number, unknown>;
  results.forEach((r, i) => { list[i] = r; });
  return list as unknown as SpeechRecognitionResultList;
}

export class FakeRecognition {
  static instances: FakeRecognition[] = [];
  static availability: AvailabilityStatus | Error = 'available';
  static installResult: boolean | Error = true;
  static availableCalls: SpeechRecognitionAvailabilityOptions[] = [];
  static installCalls: SpeechRecognitionAvailabilityOptions[] = [];
  /** When set, start() throws it (Chrome throws InvalidStateError on a double start). */
  static startThrows: Error | null = null;
  /** v0.3: when set, start(track) throws it (start() without a track still works). */
  static trackThrows: Error | null = null;

  static reset(): void {
    FakeRecognition.instances = [];
    FakeRecognition.availability = 'available';
    FakeRecognition.installResult = true;
    FakeRecognition.availableCalls = [];
    FakeRecognition.installCalls = [];
    FakeRecognition.startThrows = null;
    FakeRecognition.trackThrows = null;
  }

  static async available(options: SpeechRecognitionAvailabilityOptions): Promise<AvailabilityStatus> {
    FakeRecognition.availableCalls.push(options);
    if (FakeRecognition.availability instanceof Error) throw FakeRecognition.availability;
    return FakeRecognition.availability;
  }

  static async install(options: SpeechRecognitionAvailabilityOptions): Promise<boolean> {
    FakeRecognition.installCalls.push(options);
    if (FakeRecognition.installResult instanceof Error) throw FakeRecognition.installResult;
    // Measured: a successful install makes a downloadable pack available at once.
    const status = FakeRecognition.availability;
    if (FakeRecognition.installResult && (status === 'downloadable' || status === 'downloading')) {
      FakeRecognition.availability = 'available';
    }
    return FakeRecognition.installResult;
  }

  /** The most recently created recogniser. */
  static get last(): FakeRecognition {
    const last = FakeRecognition.instances.at(-1);
    if (!last) throw new Error('no recogniser was created');
    return last;
  }

  /** Recognisers that were started and have not ended. Chrome allows one at a time. */
  static get live(): FakeRecognition[] {
    return FakeRecognition.instances.filter((r) => r.startCalls > 0 && !r.ended);
  }

  lang = '';
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  processLocally = false;
  phrases: SpeechRecognitionPhrase[] = [];

  onstart: ((ev: Event) => unknown) | null = null;
  onend: ((ev: Event) => unknown) | null = null;
  onerror: ((ev: SpeechRecognitionErrorEvent) => unknown) | null = null;
  onresult: ((ev: SpeechRecognitionEvent) => unknown) | null = null;

  startCalls = 0;
  /** v0.3: the track each successful start() got (undefined = the recogniser's own microphone). */
  startTracks: (MediaStreamTrack | undefined)[] = [];
  stopCalls = 0;
  abortCalls = 0;
  ended = false;
  private history: FakeResult[] = [];

  constructor() {
    FakeRecognition.instances.push(this);
  }

  start(track?: MediaStreamTrack): void {
    if (FakeRecognition.startThrows) throw FakeRecognition.startThrows;
    if (track && FakeRecognition.trackThrows) throw FakeRecognition.trackThrows;
    this.startCalls += 1;
    this.startTracks.push(track);
  }

  stop(): void { this.stopCalls += 1; }
  abort(): void { this.abortCalls += 1; }

  // ---- what the test drives ------------------------------------------------------------------

  fireStart(): void {
    this.onstart?.({ type: 'start' } as Event);
  }

  /**
   * Chrome's result list holds every result of the session: finals stay, and the open (interim)
   * results after them are replaced on each event. `items` are the results that changed.
   */
  fireResult(...items: FakeResult[]): void {
    const kept = this.history.filter((r) => r.final);
    const resultIndex = kept.length;
    this.history = [...kept, ...items];
    this.onresult?.({ type: 'result', resultIndex, results: resultList(this.history) } as unknown as SpeechRecognitionEvent);
  }

  fireError(error: SpeechRecognitionErrorCode): void {
    this.onerror?.({ type: 'error', error, message: '' } as unknown as SpeechRecognitionErrorEvent);
  }

  fireEnd(): void {
    this.ended = true;
    this.onend?.({ type: 'end' } as Event);
  }
}

export class FakePhrase {
  constructor(public readonly phrase: string, public readonly boost: number = 1) {}
}
