import { MicRow } from './MicRow';
import { NanoRow } from './NanoRow';
import { CloudRow, PythonRow } from './OtherRows';
import type { Readiness } from './index';

/** The Requirements card body: one row per thing the machine needs, each with its state and one action. */
export function ReadyChecklist({ readiness }: { readiness: Readiness }) {
  return (
    <ul className="ready-list">
      <NanoRow model={readiness.model} audio={readiness.audio} />
      <MicRow mic={readiness.mic} />
      <PythonRow python={readiness.python} />
      <CloudRow cloud={readiness.cloud} />
    </ul>
  );
}
