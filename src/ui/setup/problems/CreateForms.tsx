import { useId, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { Difficulty } from '@/contracts';
import { ChoiceGroup } from '@/ui/components/ChoiceGroup';
import type { Choice } from '@/ui/components/ChoiceGroup';
import { Notice } from '@/ui/components/Notice';
import { ProgressBar } from '@/ui/components/ProgressBar';
import { PASTE_MAX_CHARS, PASTE_MIN_CHARS, TOPIC_MAX_CHARS } from './createProblem';
import type { CreateStage } from './createProblem';

const STAGE_TEXT: Record<CreateStage, string> = {
  // The cloud layer retries a busy model for a while, so "up to a minute" would not always be true.
  writing: "Writing the interviewer's notes and tests… usually under a minute, longer when the cloud is busy",
  checking: 'Checking every test and example against the solution, on this device…',
  saving: 'Saving the problem in this browser…',
};

interface FormState {
  /** Stage of this form's own job; null when it is not running. */
  stage: CreateStage | null;
  /** The other form's job is running: one cloud job at a time. */
  blocked: boolean;
  online: boolean;
  error: string | null;
  onCancel(): void;
}

function Progress({ stage, onCancel }: { stage: CreateStage; onCancel(): void }) {
  return (
    <div className="create-progress">
      <ProgressBar value={null} label="Preparing the problem" />
      <div className="row">
        <span className="grow" role="status">{STAGE_TEXT[stage]}</span>
        {/* Once saving starts the work is done; cancelling then would hide a problem that exists. */}
        <button type="button" className="btn small" disabled={stage === 'saving'} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

/** Submit row shared by both forms: the button, or the progress of the running job, then any failure. */
function Submit({ state, label, canSubmit, why }: { state: FormState; label: string; canSubmit: boolean; why: ReactNode }) {
  const reason = !state.online
    ? "You're offline. This needs the cloud, so it will work when you're back online."
    : state.blocked ? 'Another problem is being prepared. One at a time.' : why;
  return (
    <>
      {state.stage ? (
        <Progress stage={state.stage} onCancel={state.onCancel} />
      ) : (
        <div className="row">
          <button type="submit" className="btn primary" disabled={!canSubmit || state.blocked || !state.online}>{label}</button>
          {reason && <span className="muted create-why">{reason}</span>}
        </div>
      )}
      {state.error && !state.stage && <Notice tone="error">{state.error}</Notice>}
    </>
  );
}

export function PasteForm({ state, onSubmit }: { state: FormState; onSubmit(pasted: string): void }) {
  const fieldId = useId();
  const noteId = useId();
  const [text, setText] = useState('');
  const length = text.trim().length;
  const tooLong = length > PASTE_MAX_CHARS;
  const canSubmit = length >= PASTE_MIN_CHARS && !tooLong;
  const why = tooLong
    ? `That is ${length.toLocaleString('en-US')} characters. Keep it under ${PASTE_MAX_CHARS.toLocaleString('en-US')}.`
    : length > 0 && length < PASTE_MIN_CHARS ? 'Paste the whole statement: a few sentences at least.' : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (canSubmit && !state.stage && !state.blocked && state.online) onSubmit(text.trim());
  };

  return (
    <form className="create-form" onSubmit={submit}>
      <label htmlFor={fieldId} className="create-label">Paste a problem statement</label>
      <textarea
        id={fieldId}
        rows={7}
        placeholder="The full statement, with its examples if it has any."
        value={text}
        readOnly={state.stage !== null}
        aria-describedby={noteId}
        onChange={(event) => setText(event.currentTarget.value)}
      />
      <p id={noteId} className="muted fineprint">
        Your pasted text is sent to cloud Gemini for this one request, to write the interviewer&apos;s notes and
        tests. The finished problem is saved in this browser only.
      </p>
      <Submit state={state} label="Prepare this problem" canSubmit={canSubmit} why={why} />
    </form>
  );
}

const LEVELS: readonly Choice<Difficulty>[] = [
  { value: 'easy', label: 'Easy' },
  { value: 'medium', label: 'Medium' },
  { value: 'hard', label: 'Hard' },
];

const TOPIC_IDEAS = [
  'arrays', 'strings', 'hash map', 'two pointers', 'sliding window', 'stack', 'queue', 'linked list',
  'binary search', 'trees', 'graphs', 'heap', 'intervals', 'dynamic programming', 'backtracking',
];

export function GenerateForm({ state, onSubmit }: { state: FormState; onSubmit(topic: string, difficulty: Difficulty): void }) {
  const fieldId = useId();
  const listId = useId();
  const noteId = useId();
  const [topic, setTopic] = useState('');
  const [difficulty, setDifficulty] = useState<Difficulty>('medium');
  const running = state.stage !== null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!running && !state.blocked && state.online) onSubmit(topic.trim(), difficulty);
  };

  return (
    <form className="create-form" onSubmit={submit}>
      <label htmlFor={fieldId} className="create-label">Topic <span className="muted">(optional)</span></label>
      <input
        id={fieldId}
        type="text"
        list={listId}
        maxLength={TOPIC_MAX_CHARS}
        placeholder="For example: sliding window, binary search"
        value={topic}
        readOnly={running}
        aria-describedby={noteId}
        onChange={(event) => setTopic(event.currentTarget.value)}
      />
      <datalist id={listId}>
        {TOPIC_IDEAS.map((idea) => <option key={idea} value={idea} />)}
      </datalist>
      <ChoiceGroup
        legend="Difficulty"
        layout="segmented"
        value={difficulty}
        options={LEVELS}
        onChange={(level) => setDifficulty(level)}
        disabled={running}
      />
      <p id={noteId} className="muted fineprint">
        Cloud Gemini writes a new problem with its notes and tests. Only the topic and difficulty are sent.
        The finished problem is saved in this browser.
      </p>
      <Submit state={state} label="Generate a new one" canSubmit why={null} />
    </form>
  );
}

export type { FormState };
