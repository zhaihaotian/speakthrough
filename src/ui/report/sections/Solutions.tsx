import type { SolutionVersion } from '@/contracts';
import { Disclosure } from '../Disclosure';
import { testsLine, versionPassed } from '../format';
import type { Jump } from '../format';
import { CodeBlock } from '../highlight';
import { TimeLink } from '../TimeLink';

interface SolutionsProps {
  solutions: readonly SolutionVersion[];
  followUps: readonly string[];
  onJump: Jump | null;
}

/**
 * Every "I'm done" snapshot with its hidden-test result, then the follow-ups the interviewer asked.
 * Whether a follow-up was also discussed is the checklist's to say: this list only knows it was asked.
 */
export function Solutions({ solutions, followUps, onJump }: SolutionsProps) {
  return (
    <section className="card" aria-labelledby="rp-solutions">
      <h3 id="rp-solutions">Your solutions</h3>
      <div>
        {solutions.length === 0 && (
          <p className="rp-empty">
            No version was saved: the interview ended before you said you were done, so the hidden tests never ran.
          </p>
        )}
        {solutions.map((v) => (
          <div className="solrow" key={v.version}>
            <span className="v">v{v.version}</span>
            <div className="rp-solmain">
              <div>{v.label ?? `Version ${v.version}`}</div>
              <div className={`meta ${versionPassed(v) ? 'rp-pass' : 'rp-fail'}`}>
                <span aria-hidden="true">{versionPassed(v) ? '✓ ' : '• '}</span>{testsLine(v)}
              </div>
              <Disclosure show={`Show the code of v${v.version}`} hide={`Hide the code of v${v.version}`}>
                <CodeBlock code={v.code} label={`Code of version ${v.version}`} />
              </Disclosure>
            </div>
            <TimeLink sec={v.atSec} onJump={onJump} />
          </div>
        ))}
        {followUps.map((question, i) => (
          <div className="solrow" key={`f${i}`}>
            <span className="v" aria-hidden="true">+</span>
            <div className="rp-solmain">
              <div>Follow-up: {question}</div>
              <div className="meta">Asked by the interviewer</div>
            </div>
            <span />
          </div>
        ))}
      </div>
    </section>
  );
}
