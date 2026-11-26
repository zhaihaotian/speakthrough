import { BusyButton } from '@/ui/components/BusyButton';
import { Notice } from '@/ui/components/Notice';
import { ProgressBar } from '@/ui/components/ProgressBar';
import type { StatusTone } from '@/ui/components/StatusIcon';
import { ReadyRow } from './ReadyRow';
import type { CloudState } from './useCloud';
import type { PythonState } from './usePython';
import type { SpeechPack, SpeechStatus } from './useSpeechPack';
import type { SpeechServerState } from './useSpeechServer';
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

/**
 * Wave 12b: who hears each finished turn again (its audio, after the recogniser's live draft); null
 * while that is not known yet. The local server is asked first when it answers; Gemini Nano is the
 * engine where it does not and Nano takes audio; otherwise the recogniser's text stands.
 */
export function hearingLine(server: SpeechServerState, zh: ZhStatus): string | null {
  if (server.status === 'checking') return null;
  if (server.status === 'up') {
    const model = server.model ? ` (${server.model})` : '';
    const where = server.gpu ? "this computer's GPU" : 'this computer';
    return `Each turn you finish is then heard again by Whisper${model} on ${where}, through the local speech server; the audio stays on this computer.`;
  }
  if (zh === 'checking') return null;
  if (zh === 'audio') return 'Each turn you finish is then heard again by Gemini Nano in Chrome, on this device.';
  return "No model here can listen to audio, so the recogniser's text of each turn is used as it is.";
}

export function SpeechRow({ speech, hearing = null }: { speech: SpeechPack; hearing?: string | null }) {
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
      {hearing !== null && <p className="ready-text hearing-engine">{hearing}</p>}
      {speech.error && <Notice tone="error">{speech.error}</Notice>}
    </ReadyRow>
  );
}

const ZH: Record<ZhStatus, { tone: StatusTone; text: string }> = {
  checking: { tone: 'busy', text: 'Checking Chinese help…' },
  audio: { tone: 'ok', text: 'Chinese help: ready (heard on this device; its text goes to Gemini in the cloud)' },
  ready: { tone: 'ok', text: 'Chinese help: ready (heard and translated on this device; its text goes to Gemini in the cloud)' },
  downloading: { tone: 'busy', text: 'Chinese help: getting the Chinese speech pack and translator onto this device…' },
  idle: { tone: 'info', text: 'Chinese help: gets ready on this device after your first click on this page.' },
  unavailable: { tone: 'info', text: 'Chinese help is not available in this browser. Everything else works without it.' },
};

/** No button: the download (when one is needed at all) starts with the first click anywhere on Setup. */
export function ZhRow({ zh }: { zh: ZhPack }) {
  const { tone, text } = ZH[zh.status];
  const pct = zh.status === 'downloading' && zh.fraction !== null ? ` ${Math.round(zh.fraction * 100)}%` : '';
  const why = zh.status === 'unavailable' && zh.reason ? ` (${zh.reason})` : '';
  return (
    <ReadyRow tone={tone} title="Chinese help" text={`${text}${pct}${why}`}>
      {zh.status === 'downloading' && <ProgressBar value={zh.fraction} label="Chinese help download" />}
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
  /** True when the on-device model is known not to be usable: the interviewer then runs in cloud mode. */
  interviewerNeedsCloud: boolean;
}

/**
 * The check behind this row asks Firebase for an App Check token and never calls a model, so the
 * wording stops at "Firebase is reachable": whether cloud Gemini answers is only known when it is asked.
 * Since wave 11 cloud Gemini writes the interviewer's replies in every interview, and since wave 10
 * no built-in reply takes over when it cannot be reached (the interviewer says nothing instead).
 */
function describeCloud({ cloud, interviewerNeedsCloud }: CloudRowProps): { tone: StatusTone; text: string } {
  switch (cloud.status) {
    case 'offline':
      return {
        tone: 'warn',
        text: "You're offline. Cloud Gemini writes the interviewer's replies, so the interviewer may not answer until you're back online; the full report waits too.",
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
          text: "Firebase is reachable. Cloud Gemini writes the interviewer's replies; this check does not test the model itself.",
        };
    default:
      return {
        tone: 'error',
        text: "Firebase is not reachable right now, and cloud Gemini writes the interviewer's replies. Check your connection, then retry.",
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
