import { BusyButton } from '@/ui/components/BusyButton';
import type { StatusTone } from '@/ui/components/StatusIcon';
import { ReadyRow } from './ReadyRow';
import type { Microphone, MicStatus } from './useMicrophone';

const TEXT: Record<MicStatus, { tone: StatusTone; text: string }> = {
  checking: { tone: 'busy', text: 'Checking the microphone permission…' },
  ask: { tone: 'todo', text: 'Allow the microphone so the interviewer can hear you.' },
  asking: { tone: 'busy', text: 'Answer the question Chrome shows next to the address bar.' },
  ready: { tone: 'ok', text: 'The microphone is allowed.' },
  denied: {
    tone: 'error',
    text: 'Chrome blocks the microphone for this page. Click the icon at the left of the address bar, allow the microphone, then press Check again.',
  },
  missing: { tone: 'error', text: 'No microphone was found. Connect one, then press Check again.' },
  failed: { tone: 'error', text: 'The microphone did not open. Close other apps that use it, then press Check again.' },
};

export function MicRow({ mic }: { mic: Microphone }) {
  const { tone, text } = TEXT[mic.status];
  const action = mic.status === 'ready' || mic.status === 'checking' ? null : (
    <BusyButton className={`small${mic.status === 'ask' ? ' primary' : ''}`} busy={mic.status === 'asking'} busyLabel="Waiting…" onClick={mic.allow}>
      {mic.status === 'ask' || mic.status === 'asking' ? 'Allow microphone' : 'Check again'}
    </BusyButton>
  );
  return <ReadyRow tone={tone} title="Microphone" text={text} action={action} />;
}
