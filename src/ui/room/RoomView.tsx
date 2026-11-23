import { useCallback, useState } from 'react';
import type { SessionActions, SessionView } from '@/contracts';
import { AppBar } from './AppBar';
import { CoachCard } from './CoachCard';
import { Conversation } from './Conversation';
import { EditorCard } from './EditorCard';
import { offlineLine, wrapUpSignal } from './format';
import { useRoomHotkeys, useZhHold } from './hotkeys';
import { MicBar } from './MicBar';
import { HiddenNotes, ProblemCard } from './ProblemCard';
import { ChecklistCard, HintsCard } from './SideCards';
import { StartOverlay } from './StartOverlay';
import './room.css';

export interface RoomViewProps {
  view: SessionView;
  actions: SessionActions;
  onLeave(): void;
}

/**
 * The whole room as a function of one `SessionView`. No interview logic lives here: every button
 * and key calls a `SessionActions` method and the next view says what happened.
 */
export function RoomView({ view, actions, onLeave }: RoomViewProps) {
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

  // Latched per session: once the wrap-up has begun the button keeps saying where it leads, even
  // when a later interviewer move (answering a last question) hides the signal again.
  const [wrapUpFor, setWrapUpFor] = useState<string | null>(null);
  const signal = wrapUpSignal(view);
  if (signal && wrapUpFor !== view.id) setWrapUpFor(view.id);
  const wrapUp = signal || wrapUpFor === view.id;

  const end = () => {
    actions.end();
    setWrapUpFor(view.id);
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
            <Conversation
              lines={view.lines}
              maxHints={view.hints.max}
              live={live}
              onReplay={(id, rate) => (rate === undefined ? actions.replay(id) : actions.replay(id, rate))}
              onAsk={(id) => actions.ask(id)}
            />
          </div>
          <div className="col">
            <EditorCard view={view} actions={actions} onAsk={ask} />
          </div>
          <div className="col">
            <CoachCard tips={view.tips} live={live} onZhText={(text) => actions.zhText(text)} />
            <HintsCard hints={view.hints} />
            {debug.enabled && (
              <ChecklistCard checklist={debug.checklist} lastMove={debug.lastMove} elapsedSec={view.elapsedSec} />
            )}
          </div>
        </main>
        <MicBar view={view} actions={actions} hold={hold} wrapUp={wrapUp} onEnd={end} />
        {/* Below the app bar on purpose: Leave, the timer and the meter stay reachable. */}
        {gated && <StartOverlay view={view} onStart={() => actions.start()} />}
      </div>
    </div>
  );
}
