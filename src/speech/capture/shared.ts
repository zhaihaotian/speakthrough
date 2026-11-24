// The interview's live capture, for the Chinese hold. ZhHelp and SpeechInput are separate factories
// with no shared dependency in the contract, and Chrome allows one microphone prompt per click, so
// the hold borrows the interview's track and clips instead of opening its own.

export interface SharedCapture {
  /** The interview's microphone track while capture is open; null otherwise. */
  track(): MediaStreamTrack | null;
  /** As SpeechInput.clip: null when capture is not live or the range left the buffer. */
  clip(from: number, to: number): Promise<Blob | null>;
}

let current: SharedCapture | null = null;

export function publishCapture(capture: SharedCapture | null): void {
  current = capture;
}

export function sharedCapture(): SharedCapture | null {
  return current;
}
