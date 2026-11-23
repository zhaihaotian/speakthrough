import { memo } from 'react';
import type { TranscriptLine } from '@/contracts';
import { mmss } from '@/shared/format';
import { SourceBadge } from '@/ui/components/SourceBadge';
import { useStickToBottom } from './useStickToBottom';

export interface ConversationProps {
  lines: TranscriptLine[];
  /** For the "Hint 1 of 5" marker. */
  maxHints: number;
  /** False once the interview is over: the replay and ask buttons stop working then. */
  live: boolean;
  onReplay(lineId: string, rate?: number): void;
  onAsk(lineId: string): void;
}

/** Changes whenever the transcript grows or its last line changes, which is when to follow it. */
function growthKey(lines: TranscriptLine[]): string {
  const last = lines[lines.length - 1];
  return last ? `${lines.length}|${last.id}|${last.text.length}|${last.askChip ? 1 : 0}` : '0';
}

/**
 * Memoised, like each line below: the room re-renders on every keystroke in the editor and every
 * tick of the timer, and a long interview has hundreds of lines that did not change.
 */
export const Conversation = memo(function Conversation({ lines, maxHints, live, onReplay, onAsk }: ConversationProps) {
  const scroll = useStickToBottom<HTMLDivElement>(growthKey(lines));
  return (
    <section className="card convo" aria-labelledby="room-convo-h">
      <h3 id="room-convo-h">Conversation</h3>
      <div
        className="lines"
        ref={scroll.ref}
        onScroll={scroll.onScroll}
        role="log"
        aria-live="polite"
        aria-relevant="additions text"
        aria-label="Conversation"
        tabIndex={0}
      >
        {lines.length === 0 && (
          <p className="empty">Everything you and the interviewer say shows up here as captions.</p>
        )}
        {lines.map((line) => (
          <Line key={line.id} line={line} maxHints={maxHints} live={live} onReplay={onReplay} onAsk={onAsk} />
        ))}
      </div>
      {scroll.hasNew && (
        <button type="button" className="newlines" onClick={scroll.jumpToBottom}>↓ New messages</button>
      )}
    </section>
  );
});

interface LineProps extends Omit<ConversationProps, 'lines'> {
  line: TranscriptLine;
}

const Line = memo(function Line({ line, maxHints, live, onReplay, onAsk }: LineProps) {
  if (line.who === 'system') {
    return <div className="line sys enter">{line.text}</div>;
  }
  if (line.who === 'you') {
    return (
      <div className="line you enter">
        <div className="who">
          You
          {line.tag !== null && <span className="tag">{line.tag}</span>}
          {line.typed && <span className="tag">typed</span>}
          {/* Only set when the controller recorded where this line was classified. */}
          <SourceBadge source={line.source} latencyMs={line.latencyMs} />
          <span className="time mono">{mmss(line.t)}</span>
        </div>
        {line.text}
        {line.askChip && (
          <div>
            <button type="button" className="chip" disabled={!live} onClick={() => onAsk(line.id)}>
              Ask the interviewer? <kbd>Ctrl+Enter</kbd>
            </button>
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="line ivw enter">
      <div className="who">
        Interviewer
        <SourceBadge source={line.source} latencyMs={line.latencyMs} label />
        {line.hintLevel !== null && <span className="tag hint">Hint {line.hintLevel} of {maxHints}</span>}
        <span className="time mono">{mmss(line.t)}</span>
      </div>
      {line.text}
      <div className="acts">
        <button type="button" disabled={!live} onClick={() => onReplay(line.id)} aria-label="Replay this line">
          ↻ Replay
        </button>
        <button type="button" disabled={!live} onClick={() => onReplay(line.id, 0.8)} aria-label="Slower: replay this line at 0.8× speed">
          🐢 Slower
        </button>
      </div>
    </div>
  );
});
