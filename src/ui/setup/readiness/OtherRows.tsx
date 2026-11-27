import { BusyButton } from '@/ui/components/BusyButton';
import type { StatusTone } from '@/ui/components/StatusIcon';
import { ReadyRow } from './ReadyRow';
import type { CloudState, CloudStatus } from './useCloud';
import type { PythonState } from './usePython';

export function PythonRow({ python }: { python: PythonState }) {
  if (python.failed) {
    const reason = python.error ? ` (${python.error})` : '';
    return (
      <ReadyRow
        tone="error"
        title="Python"
        text={`Python did not load${reason}. Check your connection, then retry.`}
        action={(
          <BusyButton className="small" busy={python.retrying} busyLabel="Retrying…" onClick={python.retry}>Retry</BusyButton>
        )}
      />
    );
  }
  if (python.status === 'ready' || python.status === 'running') {
    return <ReadyRow tone="ok" title="Python" text="Python is ready. Your code runs in this browser." />;
  }
  return <ReadyRow tone="busy" title="Python" text="Loading Python so your code can run in this browser…" />;
}

/**
 * The check asks Firebase for an App Check token and makes no model request, so it says the
 * connection answers, not that the model will.
 */
const CLOUD: Record<CloudStatus, { tone: StatusTone; text: string }> = {
  offline: { tone: 'error', text: "You're offline. The interviewer and your report are written by Gemini in the cloud: connect to the internet." },
  checking: { tone: 'busy', text: 'Checking the connection to Gemini…' },
  ok: { tone: 'ok', text: "Connected. Gemini in the cloud writes the interviewer's replies and your report." },
  down: { tone: 'error', text: 'Gemini in the cloud cannot be reached right now. Check your connection, then retry.' },
};

export function CloudRow({ cloud }: { cloud: CloudState }) {
  const { tone, text } = CLOUD[cloud.status];
  const action = cloud.status === 'down' ? (
    <BusyButton className="small" busy={false} onClick={cloud.retry}>Retry</BusyButton>
  ) : null;
  return <ReadyRow tone={tone} title="Connection to Gemini" text={text} action={action} />;
}
