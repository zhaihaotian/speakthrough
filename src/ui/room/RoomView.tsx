import { useCallback, useRef, useState } from 'react';
import type { SessionActions, SessionView } from '@/contracts';
import { AppBar } from './AppBar';
import { CoachCard } from './CoachCard';
import { Conversation } from './Conversation';
import { EditorCard } from './EditorCard';
import { offlineLine } from './format';
import { useRoomHotkeys, useZhHold } from './hotkeys';
import { MicBar } from './MicBar';
import { browserPermissions, useMicPermission } from './micPermission';
import type { PermissionsLike } from './micPermission';
import { HiddenNotes, ProblemCard } from './ProblemCard';
import { ChecklistCard, HintsCard } from './SideCards';
import { StartOverlay } from './StartOverlay';
import './room.css';

export interface RoomViewProps {
  view: SessionView;
  actions: SessionActions;
  onLeave(): void;
  /** Where to read the microphone permission from: the browser by default, a fake or null in tests. */
  permissions?: PermissionsLike | null;
}

/**
 * The whole room as a function of one `SessionView`. No interview logic lives here: every button
 * and key calls a `SessionActions` method and the next view says what happened.
 */
export function RoomView({ view, actions, onLeave, permissions = browserPermissions() }: RoomViewProps) {
  const live = view.status === 'live';
  const gated = view.status === 'idle' || view.status === 'preparing';
  const { debug } = view;

  const hold = useZhHold(
    useCallback(() => actions.zhBegin(), [actions]),
    useCallback(() => actions.zhEnd(), [actions]),
  );
  const ask = useCallback(() => {
    if (live) actions.ask();
  }, [actions, live]);
  useRoomHotkeys(live, ask, hold);

  const permission = useMicPermission(permissions);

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
      <AppBar view={view} onLeave={onLeave} />
      {view.offline && <div className="offline show" role="status">{offlineLine(view.cloudMode)}</div>}

      <div className="roombody">
        <main className="cols" inert={gated}>
          <div className="col">
            <ProblemCard problem={view.problem} />
            {debug.enabled && debug.notes !== null && <HiddenNotes notes={debug.notes} />}
            <Conversation lines={view.lines} maxHints={view.hints.max} live={live} onReplay={replay} onAsk={askLine} />
          </div>
          <div className="col">
            <EditorCard view={view} actions={actions} onAsk={ask} />
          </div>
          <div className="col">
            <CoachCard tips={view.tips} live={live} onZhText={zhText} />
            <HintsCard hints={view.hints} />
            {debug.enabled && (
              <ChecklistCard checklist={debug.checklist} lastMove={debug.lastMove} elapsedSec={view.elapsedSec} />
            )}
          </div>
        </main>
        <MicBar view={view} actions={actions} hold={hold} permission={permission} wrapUp={wrapUp} onEnd={end} />
        {/* Below the app bar on purpose: Leave, the timer and the meter stay reachable. */}
        {gated && <StartOverlay view={view} permission={permission} onStart={() => actions.start()} />}
      </div>
    </div>
  );
}
