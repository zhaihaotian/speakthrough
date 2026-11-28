import { BusyButton } from '@/ui/components/BusyButton';
import { Notice } from '@/ui/components/Notice';
import { ProgressBar } from '@/ui/components/ProgressBar';
import type { StatusTone } from '@/ui/components/StatusIcon';
import { ReadyRow } from './ReadyRow';
import type { NanoAudio } from './useNanoAudio';
import type { OnDeviceModel } from './useOnDeviceModel';

export const NANO_TITLE = 'Gemini Nano in Chrome';
// A phone's Chrome has no Gemini Nano for pages, so "Chrome" alone would not say what is missing.
const NEEDS_NANO = 'Speakthrough needs desktop Chrome with Gemini Nano.';

function pct(fraction: number | null): string {
  return fraction === null ? '' : ` ${Math.round(fraction * 100)}%`;
}

function describe(model: OnDeviceModel, audio: NanoAudio): { tone: StatusTone; text: string } {
  if (model.downloading) {
    return { tone: 'busy', text: `Downloading Gemini Nano…${pct(model.fraction)} Keep this tab open; it can take a few minutes.` };
  }
  if (model.checking) return { tone: 'busy', text: 'Checking for Gemini Nano in Chrome…' };
  switch (model.state) {
    case 'available':
      break;
    case 'downloadable':
      return { tone: 'todo', text: 'Gemini Nano runs inside Chrome on this laptop. It is a one-time download.' };
    case 'downloading':
      return { tone: 'busy', text: 'Chrome is downloading Gemini Nano. This row updates when it is ready.' };
    case 'not_responding':
      return { tone: 'warn', text: 'Gemini Nano did not answer. Chrome may still be starting it.' };
    case 'unavailable':
      return { tone: 'error', text: `${NEEDS_NANO} This device cannot run it.` };
    default:
      return { tone: 'error', text: `${NEEDS_NANO} This browser does not have it.` };
  }
  if (audio.downloading) return { tone: 'busy', text: `Gemini Nano is ready. Downloading its audio input…${pct(audio.fraction)}` };
  switch (audio.state) {
    case null:
      return { tone: 'busy', text: 'Gemini Nano is ready. Checking its audio input…' };
    case 'available':
      return { tone: 'ok', text: 'Gemini Nano is ready, with audio input.' };
    case 'downloadable':
      return { tone: 'ok', text: 'Gemini Nano is ready. To use it as the speech engine, download its audio input too.' };
    case 'downloading':
      return { tone: 'ok', text: 'Gemini Nano is ready. Chrome is downloading its audio input.' };
    case 'not_responding':
      return { tone: 'ok', text: 'Gemini Nano is ready. Its audio input did not answer the check.' };
    default:
      return { tone: 'ok', text: 'Gemini Nano is ready. It cannot take audio on this device; choose Whisper as the speech engine.' };
  }
}

function modelAction(model: OnDeviceModel) {
  if (model.checking || model.downloading) return null;
  switch (model.state) {
    case 'downloadable':
      return <BusyButton className="small primary" busy={false} onClick={model.download}>Download Gemini Nano (about 4 GB)</BusyButton>;
    case 'not_responding':
      return <BusyButton className="small" busy={model.refreshing} busyLabel="Retrying…" onClick={model.refresh}>Retry</BusyButton>;
    // 'unavailable' too: Chrome can say it for a moment right after it starts, before it knows better.
    case 'downloading':
    case 'unavailable':
      return <BusyButton className="small" busy={model.refreshing} busyLabel="Checking…" onClick={model.refresh}>Check again</BusyButton>;
    default:
      return null;
  }
}

function audioAction(audio: NanoAudio) {
  if (audio.downloading) return null;
  if (audio.state === 'downloadable') {
    return <BusyButton className="small" busy={false} onClick={audio.download}>Download audio input</BusyButton>;
  }
  if (audio.state === 'downloading' || audio.state === 'not_responding') {
    return <BusyButton className="small" busy={audio.refreshing} busyLabel="Checking…" onClick={audio.refresh}>Check again</BusyButton>;
  }
  return null;
}

/** Requirement 1: the model downloaded (Start waits for it), and its audio input for the Nano speech engine. */
export function NanoRow({ model, audio }: { model: OnDeviceModel; audio: NanoAudio }) {
  const { tone, text } = describe(model, audio);
  const ready = model.state === 'available' && !model.checking && !model.downloading;
  const action = ready ? audioAction(audio) : modelAction(model);
  return (
    <ReadyRow tone={tone} title={NANO_TITLE} text={text} action={action}>
      {model.downloading && <ProgressBar value={model.fraction} label="Gemini Nano download" />}
      {!model.downloading && !model.checking && model.state === 'downloading' && (
        <ProgressBar value={null} label="Gemini Nano download" />
      )}
      {ready && audio.downloading && <ProgressBar value={audio.fraction} label="Audio input download" />}
      {model.error && <Notice tone="error">{model.error}</Notice>}
      {ready && audio.error && <Notice tone="error">{audio.error}</Notice>}
    </ReadyRow>
  );
}
