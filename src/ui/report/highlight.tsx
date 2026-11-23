import type { ReactNode } from 'react';

// Same token classes as the walkthrough's editor (theme.css: .k .s .c .n .b): comments, strings,
// keywords, builtins, numbers. A regex pass is enough for read-only snapshots in a report.
const TOKEN = /(#[^\n]*)|("[^"\n]*"|'[^'\n]*')|\b(def|return|for|in|if|and|or|not|else|elif|while|break|continue|pass|None|True|False|import|from|class|lambda|with|as|try|except|finally|raise|is)\b|\b(max|min|enumerate|len|range|str|int|float|bool|dict|set|list|tuple|sorted|sum|abs|zip|map|print)\b|\b(\d+(?:\.\d+)?)\b/g;

function highlightLine(line: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of line.matchAll(TOKEN)) {
    const index = m.index;
    if (index > last) out.push(line.slice(last, index));
    const cls = m[1] !== undefined ? 'c' : m[2] !== undefined ? 's' : m[3] !== undefined ? 'k' : m[4] !== undefined ? 'b' : 'n';
    out.push(<span key={index} className={cls}>{m[0]}</span>);
    last = index + m[0].length;
  }
  if (last < line.length) out.push(line.slice(last));
  return out;
}

/** Read-only Python with line numbers, in the editor's colours. */
export function CodeBlock({ code, label }: { code: string; label: string }) {
  const lines = code.replace(/\s+$/, '').split('\n');
  return (
    // Focusable so the keyboard can scroll long code.
    <div className="code mono rp-code" role="region" aria-label={label} tabIndex={0}>
      {lines.map((line, n) => (
        <div className="ln" key={n}>
          <span className="no" aria-hidden="true">{n + 1}</span>
          <span>{line === '' ? ' ' : highlightLine(line)}</span>
        </div>
      ))}
    </div>
  );
}
