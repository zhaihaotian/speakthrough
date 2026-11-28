import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import type { MicCheck, SpeechEngine } from '@/contracts';
import { BusyButton } from '@/ui/components/BusyButton';
import { CopyButton } from '@/ui/components/CopyButton';
import { StatusIcon } from '@/ui/components/StatusIcon';
import type { StatusTone } from '@/ui/components/StatusIcon';
import type { NanoAudio } from '../readiness/useNanoAudio';
import type { OnDeviceModel } from '../readiness/useOnDeviceModel';
import { WHISPER_COMMAND, WHISPER_WHERE } from './engineText';
import { EngineTest } from './EngineTest';
import type { Whisper, WhisperStatus } from './useWhisper';
import './engine.css';

interface EngineCardProps {
  engine: SpeechEngine | null;
  onPick(engine: SpeechEngine): void;
  whisper: Whisper;
  model: OnDeviceModel;
  audio: NanoAudio;
  /** The chosen engine answers. */
  ready: boolean;
  createMicCheck(): MicCheck;
  onMicCheck(cancel: (() => void) | null): void;
}

const BLOCKED = 'Chrome blocks this page from reaching the speech server. Click the icon at the left of the address bar, '
  + 'allow apps on this device (local network access), then reload the page.';

function whisperState(w: Whisper): { tone: StatusTone; text: string } {
  const texts: Record<WhisperStatus, { tone: StatusTone; text: string }> = {
    idle: { tone: 'todo', text: 'Start the server with the command above, then press Connect. If Chrome asks to let this page reach apps on this device, allow it.' },
    checking: { tone: 'busy', text: 'Connecting to the speech server…' },
    ready: { tone: 'ok', text: w.model ? `Ready: Whisper ${w.model} answers on the GPU.` : 'Ready: Whisper answers on the GPU.' },
    cpu: { tone: 'error', text: `The server answers, but runs on the ${w.device ?? 'CPU'}, not the GPU. Start it on the GPU.` },
    down: { tone: 'error', text: 'The speech server does not answer at 127.0.0.1:8770. Start it with the command above; this card checks again every 3 seconds.' },
    blocked: { tone: 'error', text: BLOCKED },
  };
  return texts[w.status];
}

/** Whether Nano can be the engine: its audio input, once the model itself is there. */
function nanoState(model: OnDeviceModel, audio: NanoAudio): { tone: StatusTone; text: string; impossible: boolean } {
  const no = (text: string) => ({ tone: 'error' as const, text, impossible: true });
  if (model.state === 'unsupported' || model.state === 'unavailable') return no('This browser or device has no Gemini Nano.');
  if (model.checking || model.state !== 'available') return { tone: 'todo', text: 'Waits for Gemini Nano in Requirements.', impossible: false };
  switch (audio.state) {
    case null:
      return { tone: 'busy', text: 'Checking whether Gemini Nano takes audio here…', impossible: false };
    case 'available':
      return { tone: 'ok', text: 'Ready: Gemini Nano hears your voice inside Chrome.', impossible: false };
    case 'downloadable':
    case 'downloading':
      return { tone: 'todo', text: 'Get its audio input in the Gemini Nano row of Requirements.', impossible: false };
    case 'not_responding':
      return { tone: 'warn', text: 'Its audio input did not answer. Press Check again in the Gemini Nano row.', impossible: false };
    default:
      return no('Gemini Nano cannot take audio on this device. Pick Whisper.');
  }
}

function Status({ tone, text }: { tone: StatusTone; text: string }) {
  return (
    <p className="engine-status" aria-live="polite">
      <StatusIcon tone={tone} />
      <span>{text}</span>
    </p>
  );
}

interface ChoiceProps {
  name: string;
  value: SpeechEngine;
  title: string;
  sub: string;
  on: boolean;
  disabled?: boolean;
  onPick(engine: SpeechEngine): void;
  children: ReactNode;
}

function Choice({ name, value, title, sub, on, disabled = false, onPick, children }: ChoiceProps) {
  return (
    <div className={`engine-choice${on ? ' on' : ''}${disabled ? ' disabled' : ''}`}>
      <label className="engine-pick">
        <input type="radio" name={name} value={value} checked={on} disabled={disabled} onChange={() => onPick(value)} />
        <span className="engine-title">{title}</span>
        <span className="engine-sub">{sub}</span>
      </label>
      <div className="engine-body">{children}</div>
    </div>
  );
}

/** The speech engine: one for the whole interview, chosen here and remembered. */
export function EngineCard({ engine, onPick, whisper, model, audio, ready, createMicCheck, onMicCheck }: EngineCardProps) {
  const name = useId();
  const [manualCopy, setManualCopy] = useState(false);
  const nano = nanoState(model, audio);
  const w = whisperState(whisper);
  return (
    <div className="engine-card">
      <p className="engine-intro muted">One engine hears everything you say in the interview: your answers, Chinese help and the test below.</p>
      <fieldset className="engine-choices">
        <legend className="sr-only">Speech engine</legend>
        <Choice name={name} value="whisper" title="Whisper on your GPU" sub="Whisper large-v3-turbo, on a speech server on this computer" on={engine === 'whisper'} onPick={onPick}>
          {engine === 'whisper' && (
            <>
              <div className="engine-command">
                <code className={manualCopy ? 'mono picked' : 'mono'}>{WHISPER_COMMAND}</code>
                <CopyButton label="Copy" getText={() => WHISPER_COMMAND} onBlocked={() => setManualCopy(true)} />
              </div>
              <p className="engine-where">{WHISPER_WHERE}</p>
              <Status tone={w.tone} text={w.text} />
              {whisper.status !== 'ready' && whisper.status !== 'blocked' && (
                <BusyButton className="small primary" busy={whisper.status === 'checking'} busyLabel="Connecting…" onClick={whisper.connect}>
                  Connect
                </BusyButton>
              )}
            </>
          )}
        </Choice>
        <Choice name={name} value="nano" title="Gemini Nano in Chrome" sub="Gemini Nano's audio input" on={engine === 'nano'} disabled={nano.impossible && engine !== 'nano'} onPick={onPick}>
          {(engine === 'nano' || nano.impossible) && <Status tone={nano.tone} text={nano.text} />}
        </Choice>
      </fieldset>
      {engine !== null && <EngineTest key={engine} engine={engine} ready={ready} create={createMicCheck} onRegister={onMicCheck} />}
    </div>
  );
}
