import './components.css';
import { useEffect, useRef, useState } from 'react';

/** True when the text reached the clipboard. Tries the async API first, then the old command. */
async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Blocked (permissions, insecure context, not focused): fall through to the old way.
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  try {
    area.select();
    return typeof document.execCommand === 'function' && document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
  }
}

interface CopyButtonProps {
  label: string;
  /** Built on click, so the text is never stale. */
  getText: () => string;
  /** The clipboard was not available: the caller shows the text for a manual copy. */
  onBlocked: (text: string) => void;
}

export function CopyButton({ label, getText, onBlocked }: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, []);

  const copy = async () => {
    let text: string;
    try {
      text = getText();
    } catch (err) {
      console.error('[copy] could not build the text to copy', err);
      return;
    }
    setBusy(true);
    const ok = await writeClipboard(text);
    if (!alive.current) return;
    setBusy(false);
    if (!ok) {
      onBlocked(text);
      return;
    }
    setCopied(true);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      setCopied(false);
    }, 2500);
  };

  return (
    <>
      <button type="button" className="btn" onClick={() => void copy()} disabled={busy}>{label}</button>
      <span className="sr-only" role="status" aria-live="polite">{copied ? 'Copied to the clipboard' : ''}</span>
      {copied && <span className="copied-note" aria-hidden="true">Copied ✓</span>}
    </>
  );
}
