// 16-bit PCM mono WAV, the format Gemini Nano's audio input was measured with.

/** The bytes of a canonical 44-byte-header WAV file. */
export function wavBytes(samples: Int16Array, sampleRate: number): ArrayBuffer {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const ascii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // integer PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  ascii(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, samples[i] ?? 0, true);
  return buffer;
}

export function wavBlob(samples: Int16Array, sampleRate: number): Blob {
  return new Blob([wavBytes(samples, sampleRate)], { type: 'audio/wav' });
}

/**
 * The same WAV with `ms` of digital silence after it. Takes the canonical 44-byte-header PCM16 mono
 * WAV this file writes; anything else is returned unchanged.
 */
export async function withTrailingSilence(wav: Blob, ms: number): Promise<Blob> {
  const bytes = await wav.arrayBuffer();
  if (ms <= 0 || bytes.byteLength < 44) return wav;
  const view = new DataView(bytes);
  const tag = (offset: number): string => String.fromCharCode(...new Uint8Array(bytes, offset, 4));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE' || tag(36) !== 'data' || view.getUint16(22, true) !== 1 || view.getUint16(34, true) !== 16) return wav;
  const sampleRate = view.getUint32(24, true);
  const samples = new Int16Array(bytes.slice(44, 44 + view.getUint32(40, true)));
  const padded = new Int16Array(samples.length + Math.round((sampleRate * ms) / 1000));
  padded.set(samples);
  return wavBlob(padded, sampleRate);
}
