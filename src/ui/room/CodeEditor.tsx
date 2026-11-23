import { python } from '@codemirror/lang-python';
import CodeMirror from '@uiw/react-codemirror';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { EDITOR_SETUP, editorExtensions } from './editorConfig';

export interface CodeEditorProps {
  value: string;
  onChange(code: string): void;
  /** Ctrl+Enter / Cmd+Enter pressed inside the editor. */
  onAsk(): void;
  readOnly?: boolean;
}

/**
 * The Python pad. Everything handed to CodeMirror keeps a stable identity (the wrapper
 * reconfigures the whole editor when a prop changes identity), so the callbacks go through refs.
 */
export function CodeEditor({ value, onChange, onAsk, readOnly = false }: CodeEditorProps) {
  const latest = useRef({ onChange, onAsk });
  useEffect(() => {
    latest.current = { onChange, onAsk };
  }, [onChange, onAsk]);

  const extensions = useMemo(() => [python(), ...editorExtensions({ onAsk: () => latest.current.onAsk() })], []);
  const handleChange = useCallback((code: string) => latest.current.onChange(code), []);

  return (
    <CodeMirror
      className="codewrap"
      value={value}
      height="100%"
      theme="none"
      basicSetup={EDITOR_SETUP}
      indentWithTab
      extensions={extensions}
      readOnly={readOnly}
      onChange={handleChange}
    />
  );
}
