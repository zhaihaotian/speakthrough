/**
 * Wave 6, lead decision 7: a headset should mean "I'm wearing headphones" is ticked, because only
 * then can the candidate talk over the interviewer and make it stop to listen. Setup reads the
 * device labels and shows a hint; it never ticks the box itself, since a label is only a guess.
 */

/** One row of `navigator.mediaDevices.enumerateDevices()`, as far as this check needs it. */
export interface AudioDeviceRow {
  kind: string;
  deviceId: string;
  label: string;
}

// Generic words first; then product lines that are always worn (a speakerphone or a desk speaker of
// the same maker must not match, so brands alone are not listed).
// "Headphones" alone is not enough when the label also names speakers: Windows calls the stock
// Realtek laptop output "Speakers / Headphones (Realtek(R) Audio)" whether or not anything is
// plugged in, so that label says nothing about what the candidate wears.
const HEADPHONES = /head\s*-?\s*phones?\b/i;
const SPEAKER = /speakers?\b/i;

// Words and product lines that only a worn device carries; these win even beside "speaker".
const WORN_PATTERNS: readonly RegExp[] = [
  /head\s*-?\s*sets?\b/i,
  /ear\s*-?\s*phones?\b/i,
  /ear\s*-?\s*buds?\b/i,
  /\bbuds\d*\b/i,
  /air\s*pods/i,
  /ear\s*pods/i,
  /hands[\s-]*free/i,
  // Sony model numbers only (WH-1000XM4, WF-C500, WH-CH720N …), not any "WF-" token.
  /\bW[HF]-(\d{3,4}XM\d|C\d{3}|CH\d{3}|XB\d{3}|SP\d{3}|H\d{3}|LS\d{3}|L\d{3})/i,
  /quiet\s*comfort|\bQC\s?\d{2}\b/i,
  /\bbeats\s+(studio|solo|fit|flex|x)\b|powerbeats/i,
  /\bjabra\s+(evolve|elite|biz|talk|engage)/i,
  /\b(voyager|blackwire)\b/i,
  /\barctis\b/i,
  /\bhyperx\s+cloud/i,
  /\bopen\s*(run|move|comm|swim)\b/i,
];

/** Does this device label look like something worn on the head or in the ear? */
export function looksLikeHeadset(label: string): boolean {
  const text = label.trim();
  if (!text) return false;
  if (WORN_PATTERNS.some((pattern) => pattern.test(text))) return true;
  return HEADPHONES.test(text) && !SPEAKER.test(text);
}

/**
 * True when the microphone or the audio output in use looks like a headset. Chrome lists a
 * "default" row for each kind: when it exists, only that one counts, so a headset that is
 * connected but not used does not trigger the hint. Without the microphone permission every
 * label is empty, so this is false.
 */
export function headsetInUse(devices: readonly AudioDeviceRow[]): boolean {
  for (const kind of ['audioinput', 'audiooutput']) {
    const ofKind = devices.filter((device) => device.kind === kind);
    const defaults = ofKind.filter((device) => device.deviceId === 'default');
    const inUse = defaults.length > 0 ? defaults : ofKind;
    if (inUse.some((device) => looksLikeHeadset(device.label))) return true;
  }
  return false;
}
