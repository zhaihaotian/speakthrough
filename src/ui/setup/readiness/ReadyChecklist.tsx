import { ModelRow } from './ModelRow';
import { CloudRow, PythonRow, SpeechRow, ZhRow } from './OtherRows';
import type { Readiness } from './index';

interface ReadyChecklistProps {
  readiness: Readiness;
  cloudModeAccepted: boolean;
  onCloudModeChange(accepted: boolean): void;
}

/** The "Get ready" card body: one row per thing the machine needs, each with its state and one action. */
export function ReadyChecklist({ readiness, cloudModeAccepted, onCloudModeChange }: ReadyChecklistProps) {
  const { model } = readiness;
  // While the first probe is out we do not know yet; assume the better case rather than alarm.
  const interviewerNeedsCloud = !model.checking && model.state !== 'available';
  return (
    <ul className="ready-list">
      <ModelRow model={model} cloudModeAccepted={cloudModeAccepted} onCloudModeChange={onCloudModeChange} />
      <SpeechRow speech={readiness.speech} />
      <ZhRow zh={readiness.zh} />
      <PythonRow python={readiness.python} />
      <CloudRow cloud={readiness.cloud} interviewerNeedsCloud={interviewerNeedsCloud} />
    </ul>
  );
}
