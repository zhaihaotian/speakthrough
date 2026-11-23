// The CodeMirror stand-in for DOM tests. Kept free of any import from the room's components: the
// `vi.mock` factory that loads this file runs while '@uiw/react-codemirror' is being resolved, and
// importing the editor from here would wait on that same resolution forever.

import { createElement } from 'react';

interface EditorStandInProps {
  value?: string;
  readOnly?: boolean;
  onChange?: (value: string) => void;
}

/**
 * Module factory for `vi.mock('@uiw/react-codemirror', …)`: a textarea with the same value /
 * onChange / readOnly contract. The real editor needs layout, which happy-dom does not have.
 */
export function codeMirrorMock(): { default: (props: EditorStandInProps) => ReturnType<typeof createElement> } {
  return {
    default: ({ value, readOnly, onChange }: EditorStandInProps) =>
      createElement('textarea', {
        'aria-label': 'Python code editor, solution.py',
        'data-testid': 'code-editor',
        value: value ?? '',
        readOnly: readOnly ?? false,
        onChange: (e: { target: { value: string } }) => onChange?.(e.target.value),
      }),
  };
}
