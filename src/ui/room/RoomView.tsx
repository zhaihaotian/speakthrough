import { useCallback, useRef, useState } from 'react';
import type { SessionActions, SessionView, SpeechEngine } from '@/contracts';
import { browserPermissions, usePermission } from '@/ui/components/permissions';
import type { PermissionsLike } from '@/ui/components/permissions';
import { AppBar } from './AppBar';
import { CoachCard } from './CoachCard';
import { Conversation } from './Conversation';
import { EditorCard } from './EditorCard';
import { OFFLINE_LINE } from './format';
import { useRoomHotkeys, useZhHold } from './hotkeys';
import { MicBar } from './MicBar';
import { HiddenNotes, ProblemCard } from './ProblemCard';
import { ChecklistCard, HintsCard } from './SideCards';
import './room.css';

export interface RoomViewProps {
  view: SessionView;
  actions: SessionActions;
  onLeave(): void;
  /** The speech engine this interview runs on, named once in the meter panel. */
  speechEngine?: SpeechEngine | null;
  /** Where to read the microphone permission from: the browser by default, a fake or null in tests. */
  permissions?: PermissionsLike | null;
}

/**
 * The whole room as a function of one `SessionView`. No interview logic lives here: every button
 * and key calls a `SessionActions` method and the next view says what happened.
 */
export function RoomView({ view, actions, onLeave, speechEngine = null, permissions = browserPermissions() }: RoomViewProps) {
  const live = view.status === 'live';
  const { debug } = view;

  const permission = usePermission(permissions, 'microphone');
  // Chinese help listens through the microphone too: with the microphone blocked it cannot hear
  // anything, so neither the button nor the key starts it (an end without a begin is a no-op).
  const zhBlocked = permission === 'denied';
  const hold = useZhHold(
    useCallback(() => {
      if (!zhBlocked) actions.zhBegin();
    }, [actions, zhBlocked]),
    useCallback(() => actions.zhEnd(), [actions]),
  );
  const coachInput = useRef<HTMLInputElement>(null);
  const ask = useCallback(() => {
    if (!live) return;
    // Ctrl+Enter in the coach box sends that box (its button is "Ask" too); the interviewer is not involved.
    const coach = coachInput.current;
    if (coach !== null && document.activeElement === coach && coach.value.trim() !== '') {
      coach.form?.requestSubmit();
      return;
    }
    actions.ask();
  }, [actions, live]);
  useRoomHotkeys(live, ask, hold);

  // Stable, so the memoised conversation and coach cards skip the renders that are not theirs.
  const replay = useCallback(
    (id: string, rate?: number) => (rate === undefined ? actions.replay(id) : actions.replay(id, rate)),
    [actions],
  );
  const askLine = useCallback((id: string) => actions.ask(id), [actions]);
  const zhText = useCallback((text: string) => actions.zhText(text), [actions]);

  // `view.wrapUp` says when the interviewer has begun to wrap up. A press of "End interview" asks
  // for exactly that, and the next press skips to the report whether or not the session has got
  // as far as saying so, so the button changes with the press itself.
  const [endedFor, setEndedFor] = useState<string | null>(null);
  const wrapUp = view.wrapUp || view.status === 'finishing' || view.status === 'ended' || endedFor === view.id;
  // True while the clicks of the double-click that pressed "End interview" are still arriving.
  const endBurst = useRef(false);

  const end = (clicks: number) => {
    if (clicks <= 1) endBurst.current = false;
    if (!wrapUp) {
      endBurst.current = true;
      setEndedFor(view.id);
      actions.end();
      return;
    }
    // The second click of a double-click on "End interview" would skip the self-assessment the
    // first click just asked for. Skipping takes a click of its own.
    if (endBurst.current) return;
    actions.end();
  };

  return (
    <div className="app room" data-status={view.status}>
      <AppBar view={view} speechEngine={speechEngine} onLeave={onLeave} />
      {view.offline && <div className="offline show" role="status">{OFFLINE_LINE}</div>}

      <div className="roombody">
        <main className="cols">
          <div className="col">
            <ProblemCard problem={view.problem} />
            {debug.enabled && debug.notes !== null && <HiddenNotes notes={debug.notes} />}
            <Conversation
              lines={view.lines}
              maxHints={view.hints.max}
              live={live}
              thinking={view.interviewer?.thinking ?? false}
              debug={debug.enabled}
              onReplay={replay}
              onAsk={askLine}
            />
          </div>
          <div className="col">
            <EditorCard view={view} actions={actions} onAsk={ask} />
          </div>
          <div className="col">
            <CoachCard tips={view.tips} live={live} onZhText={zhText} inputRef={coachInput} />
            <HintsCard hints={view.hints} />
            {debug.enabled && (
              <ChecklistCard checklist={debug.checklist} lastMove={debug.lastMove} elapsedSec={view.elapsedSec} />
            )}
          </div>
        </main>
        <MicBar
          view={view}
          hold={hold}
          permission={permission}
          zhBlocked={zhBlocked}
          onAsk={ask}
          wrapUp={wrapUp}
          onEnd={end}
        />
      </div>
    </div>
  );
}
