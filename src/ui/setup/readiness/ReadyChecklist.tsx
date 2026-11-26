import type { MicCheck } from '@/contracts';
import { MicCheckRow } from './MicCheckRow';
import { ModelRow } from './ModelRow';
import { CloudRow, PythonRow, SpeechRow, ZhRow, hearingLine } from './OtherRows';
import type { Readiness } from './index';

interface ReadyChecklistProps {
  readiness: Readiness;
  createMicCheck(): MicCheck;
  /** Receives the running mic check's cancel function (null when none can run), so Start can end it first. */
  onMicCheck?(cancel: (() => void) | null): void;
}

/** The "Get ready" card body: one row per thing the machine needs, each with its state and one action. */
export function ReadyChecklist({ readiness, createMicCheck, onMicCheck }: ReadyChecklistProps) {
  const { model } = readiness;
  // While the first probe is out we do not know yet; assume the better case rather than alarm.
  const interviewerNeedsCloud = !model.checking && model.state !== 'available';
  return (
    <ul className="ready-list">
      <ModelRow model={model} />
      <SpeechRow speech={readiness.speech} hearing={hearingLine(readiness.speechServer, readiness.zh.status)} />
      <MicCheckRow create={createMicCheck} onRegister={onMicCheck} localServer={readiness.speechServer.status === 'up'} />
      <ZhRow zh={readiness.zh} />
      <PythonRow python={readiness.python} />
      <CloudRow cloud={readiness.cloud} interviewerNeedsCloud={interviewerNeedsCloud} />
    </ul>
  );
}
