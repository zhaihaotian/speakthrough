import type { OnDeviceState } from '@/contracts';
import { BusyButton } from '@/ui/components/BusyButton';
import { ZH_SKIP_ATTR } from './useZhPack';
import { Notice } from '@/ui/components/Notice';
import { ProgressBar } from '@/ui/components/ProgressBar';
import type { StatusTone } from '@/ui/components/StatusIcon';
import { ReadyRow } from './ReadyRow';
import type { OnDeviceModel } from './useOnDeviceModel';

interface ModelRowProps {
  model: OnDeviceModel;
}

/**
 * The cloud-mode agreement: the label of the checkbox under "How the interviewer runs", shown when
 * the on-device model is known not to be usable. The wording is the consent itself, so it is
 * spelled out per situation.
 */
export function cloudConsentLabel(state: OnDeviceState): string {
  if (state === 'unsupported') {
    return 'This browser has no on-device model. To run the interviewer, what I say and type will be sent to Gemini in the cloud.';
  }
  if (state === 'unavailable') {
    return 'This device cannot run the on-device model. To run the interviewer, what I say and type will be sent to Gemini in the cloud.';
  }
  return 'Start without the on-device model: until it is ready, what I say and type will be sent to Gemini in the cloud.';
}

function describe(model: OnDeviceModel): { tone: StatusTone; text: string } {
  if (model.downloading) {
    const pct = model.fraction === null ? '' : ` ${Math.round(model.fraction * 100)}%`;
    return { tone: 'busy', text: `Downloading the on-device model…${pct} Keep this tab open; it can take a few minutes.` };
  }
  if (model.checking) return { tone: 'busy', text: 'Checking for the on-device model…' };
  switch (model.state) {
    case 'available':
      return { tone: 'ok', text: 'The on-device model is ready. It listens to each turn on this laptop when the laptop supports that, helps with Chinese and coaches your English.' };
    case 'downloadable':
      return { tone: 'todo', text: 'This laptop can run the on-device model, which can listen to each turn, help with Chinese and coach your English. It is a one-time download.' };
    case 'downloading':
      return { tone: 'busy', text: 'The browser is downloading the on-device model. This row updates when it is ready.' };
    case 'not_responding':
      return { tone: 'warn', text: 'The on-device model did not answer. The browser may still be starting it.' };
    case 'unavailable':
      return { tone: 'info', text: 'This device cannot run the on-device model, so the interviewer runs in the cloud.' };
    default:
      return { tone: 'info', text: 'This browser has no on-device model, so the interviewer runs in the cloud.' };
  }
}

export function ModelRow({ model }: ModelRowProps) {
  const { tone, text } = describe(model);
  const { state } = model;

  let action = null;
  if (!model.checking && !model.downloading) {
    if (state === 'downloadable') {
      action = (
        <BusyButton className="small primary" busy={false} onClick={model.download} {...{ [ZH_SKIP_ATTR]: true }}>
          Download (about 4 GB, one time)
        </BusyButton>
      );
    } else if (state === 'not_responding') {
      action = (
        <BusyButton className="small" busy={model.refreshing} busyLabel="Retrying…" onClick={model.refresh}>Retry</BusyButton>
      );
    } else if (state === 'downloading' || state === 'unavailable') {
      // 'unavailable' too: Chrome can say it for a moment right after it starts, before it knows better.
      action = (
        <BusyButton className="small" busy={model.refreshing} busyLabel="Checking…" onClick={model.refresh}>Check again</BusyButton>
      );
    }
  }

  return (
    <ReadyRow tone={tone} title="On-device model" text={text} action={action}>
      {model.downloading && <ProgressBar value={model.fraction} label="On-device model download" />}
      {!model.downloading && !model.checking && state === 'downloading' && (
        <ProgressBar value={null} label="On-device model download" />
      )}
      {model.error && <Notice tone="error">{model.error}</Notice>}
    </ReadyRow>
  );
}
