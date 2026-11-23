import { BusyButton } from '@/ui/components/BusyButton';
import { Notice } from '@/ui/components/Notice';
import { ProgressBar } from '@/ui/components/ProgressBar';
import type { StatusTone } from '@/ui/components/StatusIcon';
import { ReadyRow } from './ReadyRow';
import type { CloudState } from './useCloud';
import type { PythonState } from './usePython';
import type { SpeechPack, SpeechStatus } from './useSpeechPack';
import type { ZhPack, ZhStatus } from './useZhPack';

const SPEECH: Record<SpeechStatus, { tone: StatusTone; text: string }> = {
  checking: { tone: 'busy', text: 'Checking speech recognition…' },
  ready: { tone: 'ok', text: 'Speech recognition is ready. Your voice is turned into text on this laptop.' },
  installable: {
    tone: 'todo',
    text: 'Install the English speech pack so your voice is turned into text on this laptop. Until then the browser uses its online speech service.',
  },
  installing: { tone: 'busy', text: 'Installing the English speech pack…' },
  online: {
    tone: 'warn',
    text: 'This browser cannot recognise speech on the device. Its online speech service will hear your voice, or you can type your answers instead.',
  },
  unsupported: { tone: 'info', text: 'This browser has no speech recognition. You can type your answers instead.' },
  unknown: { tone: 'warn', text: 'Speech recognition could not be checked. You can type your answers instead.' },
};

export function SpeechRow({ speech }: { speech: SpeechPack }) {
  const status: SpeechStatus = speech.busy && speech.status === 'installable' ? 'installing' : speech.status;
  const { tone, text } = SPEECH[status];
  let action = null;
  if (speech.status === 'installable') {
    action = (
      <BusyButton className="small primary" busy={speech.busy} busyLabel="Installing…" onClick={speech.install}>
        Install the English speech pack
      </BusyButton>
    );
  } else if (speech.status === 'unknown') {
    action = (
      <BusyButton className="small" busy={speech.busy} busyLabel="Checking…" onClick={speech.recheck}>Check again</BusyButton>
    );
  }
  return (
    <ReadyRow tone={tone} title="Speech recognition" text={text} action={action}>
      {speech.error && <Notice tone="error">{speech.error}</Notice>}
    </ReadyRow>
  );
}

const ZH: Record<ZhStatus, { tone: StatusTone; text: string }> = {
  checking: { tone: 'busy', text: 'Checking Chinese help…' },
  ready: {
    tone: 'ok',
    text: 'Chinese help is ready. Stuck on the English? In the interview, hold the Chinese help button, say it in Chinese, and see how to say it.',
  },
  typed_only: {
    tone: 'ok',
    text: 'Chinese help is ready for typed Chinese. Spoken Chinese is not available in this browser.',
  },
  installable: {
    tone: 'todo',
    text: 'Stuck on the English? Say it in Chinese and see how to say it. Needs a one-time download of the Chinese speech pack and translator.',
  },
  installing: { tone: 'busy', text: 'Installing the Chinese speech pack and translator…' },
  unavailable: { tone: 'info', text: 'Chinese help is not available in this browser. Everything else works without it.' },
};

export function ZhRow({ zh }: { zh: ZhPack }) {
  const status: ZhStatus = zh.busy ? 'installing' : zh.status;
  const { tone, text } = ZH[status];
  const pct = zh.busy && zh.fraction !== null ? ` ${Math.round(zh.fraction * 100)}%` : '';
  const action = zh.status === 'installable' || zh.busy ? (
    <BusyButton className="small" busy={zh.busy} busyLabel="Installing…" onClick={zh.install}>Install Chinese help</BusyButton>
  ) : null;
  return (
    <ReadyRow tone={tone} title="Chinese help" tag="optional" text={`${text}${pct}`} action={action}>
      {status === 'installing' && <ProgressBar value={zh.busy ? zh.fraction : null} label="Chinese help download" />}
      {zh.error && <Notice tone="error">{zh.error}</Notice>}
    </ReadyRow>
  );
}

export function PythonRow({ python }: { python: PythonState }) {
  if (python.failed) {
    const reason = python.error ? ` (${python.error})` : '';
    return (
      <ReadyRow
        tone="error"
        title="Python"
        text={`Python did not load${reason}. Check your connection, then retry. Without it your code cannot be run or tested.`}
        action={(
          <BusyButton className="small" busy={python.retrying} busyLabel="Retrying…" onClick={python.retry}>Retry</BusyButton>
        )}
      />
    );
  }
  if (python.status === 'ready' || python.status === 'running') {
    return <ReadyRow tone="ok" title="Python" text="Python is ready. Your code runs in this browser, not on a server." />;
  }
  return <ReadyRow tone="busy" title="Python" text="Loading Python so your code can run in this browser…" />;
}

interface CloudRowProps {
  cloud: CloudState;
  /** True when the interviewer itself depends on the cloud (no usable on-device model). */
  interviewerNeedsCloud: boolean;
}

/**
 * The check behind this row asks Firebase for an App Check token and never calls a model, so the
 * wording stops at "Firebase is reachable": whether cloud Gemini answers is only known when it is asked.
 */
function describeCloud({ cloud, interviewerNeedsCloud }: CloudRowProps): { tone: StatusTone; text: string } {
  switch (cloud.status) {
    case 'offline':
      return interviewerNeedsCloud
        ? {
          tone: 'warn',
          text: "You're offline, and without an on-device model the interviewer needs the cloud. It can only follow its fixed rules until you're back online.",
        }
        : {
          tone: 'warn',
          text: "You're offline. You can still practice; the full report is generated when you're back online.",
        };
    case 'checking':
      return { tone: 'busy', text: 'Checking the connection to Firebase…' };
    case 'ok':
      return interviewerNeedsCloud
        ? {
          tone: 'ok',
          text: 'Firebase is reachable. Without an on-device model the interviewer runs on cloud Gemini; this check does not test the model itself.',
        }
        : {
          tone: 'ok',
          text: 'Firebase is reachable. Cloud Gemini is only asked when needed (the natural voice, code review, the final report, new problems); this check does not test the model itself.',
        };
    default:
      return interviewerNeedsCloud
        ? {
          tone: 'error',
          text: 'Firebase is not reachable, and without an on-device model the interviewer needs the cloud. Check your connection, then retry.',
        }
        : {
          tone: 'warn',
          text: 'Firebase is not reachable right now. You can still practice; the full report waits until the cloud is back.',
        };
  }
}

export function CloudRow(props: CloudRowProps) {
  const { tone, text } = describeCloud(props);
  const action = props.cloud.status === 'down' ? (
    <BusyButton className="small" busy={false} onClick={props.cloud.retry}>Retry</BusyButton>
  ) : null;
  return <ReadyRow tone={tone} title="Cloud" text={text} action={action} />;
}
