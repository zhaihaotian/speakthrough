import type { InterviewMode, MicCheck } from '@/contracts';
import { MicCheckRow } from './MicCheckRow';
import { ModelRow } from './ModelRow';
import { CloudRow, PythonRow, SpeechRow, ZhRow } from './OtherRows';
import type { Readiness } from './index';

interface ReadyChecklistProps {
  readiness: Readiness;
  /** The mode shown as chosen (see privacy.shownMode). */
  interviewMode: InterviewMode | null;
  createMicCheck(): MicCheck;
  /** Receives the running mic check's cancel function (null when none can run), so Start can end it first. */
  onMicCheck?(cancel: (() => void) | null): void;
}

/** The "Get ready" card body: one row per thing the machine needs, each with its state and one action. */
export function ReadyChecklist({ readiness, interviewMode, createMicCheck, onMicCheck }: ReadyChecklistProps) {
  const { model } = readiness;
  // While the first probe is out we do not know yet; assume the better case rather than alarm.
  const interviewerNeedsCloud = !model.checking && model.state !== 'available';
  return (
    <ul className="ready-list">
      <ModelRow model={model} />
      <SpeechRow speech={readiness.speech} />
      <MicCheckRow create={createMicCheck} onRegister={onMicCheck} />
      <ZhRow zh={readiness.zh} />
      <PythonRow python={readiness.python} />
      <CloudRow cloud={readiness.cloud} interviewerNeedsCloud={interviewerNeedsCloud} hybrid={interviewMode === 'hybrid'} privateMode={interviewMode === 'private'} />
    </ul>
  );
}
