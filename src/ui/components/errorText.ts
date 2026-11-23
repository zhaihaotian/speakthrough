/** Turns whatever was thrown into one plain sentence fragment for the UI (no stack, no "Error:" prefix). */
export function errorText(err: unknown, fallback = 'something went wrong'): string {
  let text = '';
  if (err instanceof Error) text = err.message;
  else if (typeof err === 'string') text = err;
  else if (typeof err === 'object' && err !== null && 'message' in err && typeof err.message === 'string') text = err.message;
  text = text.replace(/^(Uncaught\s+)?([A-Za-z]*Error):\s*/, '').trim();
  if (!text) return fallback;
  // SDK messages can run to paragraphs; one line is enough to act on.
  const firstLine = text.split('\n')[0] ?? text;
  const short = firstLine.length > 200 ? `${firstLine.slice(0, 197)}…` : firstLine;
  return short.replace(/[.。]+$/, '');
}
