import { memo, useId } from 'react';
import type { TranscriptLine } from '@/contracts';
import { mmss } from '@/shared/format';
import { SourceBadge } from '@/ui/components/SourceBadge';
import { saidInChineseTitle } from './format';
import { useStickToBottom } from './useStickToBottom';

export interface ConversationProps {
  lines: TranscriptLine[];
  /** For the "Hint 1 of 5" marker. */
  maxHints: number;
  /** False once the interview is over: the replay and ask buttons stop working then. */
  live: boolean;
  onReplay(lineId: string, rate?: number): void;
  onAsk(lineId: string): void;
  /** An interviewer model call for a closed turn is in flight (absent = false). */
  thinking?: boolean;
  /** Demo/debug mode: the engine's own words of a line that Gemini Nano then cleaned up. */
  debug?: boolean;
}

/** Changes whenever the transcript grows or its last line changes, which is when to follow it. */
function growthKey(lines: TranscriptLine[], thinking: boolean): string {
  const last = lines[lines.length - 1];
  const tail = last ? `${lines.length}|${last.id}|${last.text.length}|${last.askChip ? 1 : 0}` : '0';
  return `${tail}|${thinking ? 1 : 0}`;
}

/**
 * Memoised, like each line below: the room re-renders on every keystroke in the editor and every
 * tick of the timer, and a long interview has hundreds of lines that did not change.
 */
export const Conversation = memo(function Conversation({
  lines, maxHints, live, onReplay, onAsk, thinking = false, debug = false,
}: ConversationProps) {
  const scroll = useStickToBottom<HTMLDivElement>(growthKey(lines, thinking));
  return (
    <section className="card convo" aria-labelledby="room-convo-h">
      <h3 id="room-convo-h">Conversation</h3>
      <div
        className="lines"
        ref={scroll.ref}
        onScroll={scroll.onScroll}
        role="log"
        aria-live="polite"
        // Additions only: an open turn grows in place and must not be read out word by word. A line
        // is announced when its turn closes (its text element is replaced then).
        aria-relevant="additions"
        aria-label="Conversation"
        tabIndex={0}
      >
        {lines.length === 0 && (
          <p className="empty">Everything you and the interviewer say shows up here as captions.</p>
        )}
        {lines.map((line) => (
          <Line key={line.id} line={line} maxHints={maxHints} live={live} debug={debug} onReplay={onReplay} onAsk={onAsk} />
        ))}
        {/* Silent on purpose: no sound and no spoken backchannel while the model works. */}
        {thinking && <div className="line thinkingrow">Interviewer is thinking…</div>}
      </div>
      {scroll.hasNew && (
        <button type="button" className="newlines" onClick={scroll.jumpToBottom}>↓ New messages</button>
      )}
    </section>
  );
});

interface LineProps extends Omit<ConversationProps, 'lines' | 'thinking' | 'debug'> {
  line: TranscriptLine;
  debug: boolean;
}

const Line = memo(function Line({ line, maxHints, live, debug, onReplay, onAsk }: LineProps) {
  if (line.who === 'system') {
    return <div className="line sys enter">{line.text}</div>;
  }
  if (line.who === 'you') {
    return <CandidateLine line={line} live={live} debug={debug} onAsk={onAsk} />;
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

interface CandidateLineProps {
  line: TranscriptLine;
  live: boolean;
  debug: boolean;
  onAsk(lineId: string): void;
}

/**
 * `stage` 'draft' is the live caption of an open turn, in a lighter tone; 'heard' is the turn's
 * final text. Absent: draft while the turn is open, heard once it closed.
 */
function CandidateLine({ line, live, debug, onAsk }: CandidateLineProps) {
  const describedBy = useId();
  const open = line.open === true;
  const stage = line.stage ?? (open ? 'draft' : 'heard');
  const draft = stage === 'draft';
  // Debug only: what the engine heard, when Gemini Nano's clean-up changed it.
  const engineWords = debug && !open ? line.heardLocal ?? null : null;
  const note = engineWords !== null && engineWords !== line.text ? `Heard: “${engineWords}”` : '';
  const chinese = line.lang === 'zh' || line.lang === 'mixed';
  const cls = `line you enter${open ? ' open' : ''}${draft ? ' draft' : ' heard'}`;
  return (
    // Hidden from assistive tech while it grows: it is announced once, when the turn closes.
    <div className={cls} aria-hidden={open ? true : undefined} data-stage={draft ? 'draft' : 'heard'}>
      <div className="who">
        You
        {line.tag !== null && <span className="tag">{line.tag}</span>}
        {chinese && (
          <span className="tag zh" title={saidInChineseTitle(line)}>said in Chinese</span>
        )}
        <SourceBadge source={line.source} latencyMs={line.latencyMs} />
        <span className="time mono">{mmss(line.t)}</span>
      </div>
      {/* Keyed on open/closed and on the stage: the closed text is a new node, which the polite log announces. */}
      <span key={`${open ? 'open' : 'closed'}|${stage}`} className="said" aria-describedby={note !== '' ? describedBy : undefined}>
        {line.text}
      </span>
      {note !== '' && <span id={describedBy} className="heardas">{note}</span>}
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
