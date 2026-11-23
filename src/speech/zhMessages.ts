// What Chinese help tells the user when something is missing or fails.

/** User-facing messages: plain English, true in every mode. */
export const ZH_MESSAGES = {
  noSpeech: "Chinese help needs Chrome's on-device speech recognition, which this browser does not have.",
  noTranslator: "Chinese help needs Chrome's on-device translator, which this browser does not have.",
  packMissing: 'The Chinese speech pack is not installed yet. Install Chinese help first, then try again.',
  packFailed: 'Chrome could not install the Chinese speech pack. Please try again.',
  micBlocked: 'The microphone is blocked, so Chinese help cannot listen. Allow the microphone for this site and try again.',
  noMic: 'No microphone was found, so Chinese help cannot listen.',
  serviceBlocked: 'Chrome did not allow on-device Chinese speech recognition on this page.',
  speechFailed: 'Chinese speech recognition stopped unexpectedly. Please try again.',
  translatorMissing: 'The Chinese-to-English translator is not installed yet. Install Chinese help first, then try again.',
  translatorUnavailable: 'Chrome cannot translate Chinese to English on this device.',
  translatorFailed: 'Chrome could not install the Chinese-to-English translator. Please try again.',
  translateFailed: "Chrome's translator could not translate that. Please try again.",
} as const;
