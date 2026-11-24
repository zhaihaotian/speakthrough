import { useCallback, useRef, useState } from 'react';
import type { SessionActions, SessionView } from '@/contracts';
import { AppBar } from './AppBar';
import { CoachCard } from './CoachCard';
import { Conversation } from './Conversation';
import { EditorCard } from './EditorCard';
import { EngineBanner } from './EngineBanner';
import { mostlyChinese, offlineLine } from './format';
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
  /** speaker.deviceVoice(): an English voice on this device; null (the default) = not known. */
  deviceVoice?: boolean | null;
}

/**
 * The whole room as a function of one `SessionView`. No interview logic lives here: every button
 * and key calls a `SessionActions` method and the next view says what happened.
 */
export function RoomView({ view, actions, onLeave, permissions = browserPermissions(), deviceVoice = null }: RoomViewProps) {
  const live = view.status === 'live';
  const gated = view.status === 'idle' || view.status === 'preparing';
  const { debug } = view;

  const permission = useMicPermission(permissions);
  // Chinese help listens through the microphone too: with the microphone blocked it cannot hear
  // anything, so neither the button nor the key starts it (an end without a begin is a no-op).
  const zhBlocked = permission === 'denied';
  const hold = useZhHold(
    useCallback(() => {
      if (!zhBlocked) actions.zhBegin();
    }, [actions, zhBlocked]),
    useCallback(() => actions.zhEnd(), [actions]),
  );
  // The message box lives here so that Ask can send what is typed in it first: otherwise the
  // interviewer would answer the line before it.
  const [draft, setDraft] = useState('');
  const sayInput = useRef<HTMLInputElement>(null);
  const coachInput = useRef<HTMLInputElement>(null);
  const ask = useCallback((withTyped: 'always' | 'ifFocused') => {
    if (!live) return;
    const focused = document.activeElement;
    // Ctrl+Enter in the coach box sends that box (its button is "Ask" too); the interviewer is not involved.
    const coach = coachInput.current;
    if (withTyped === 'ifFocused' && coach !== null && focused === coach && coach.value.trim() !== '') {
      coach.form?.requestSubmit();
      return;
    }
    const box = sayInput.current;
    const typed = box !== null && (withTyped === 'always' || focused === box) ? box.value.trim() : '';
    if (typed !== '') {
      actions.say(typed);
      setDraft('');
      // Chinese goes to the English coach, not into the conversation: there is nothing to answer.
      if (mostlyChinese(typed)) return;
    }
    actions.ask();
  }, [actions, live]);
  // The shortcut, from anywhere: a half-typed message elsewhere on the screen is left alone.
  const askByKey = useCallback(() => ask('ifFocused'), [ask]);
  const askByButton = useCallback(() => ask('always'), [ask]);
  useRoomHotkeys(live, askByKey, hold);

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
      {view.offline && <div className="offline show" role="status">{offlineLine(view.cloudMode, view.interviewer?.engine)}</div>}
      <EngineBanner lastSwitch={view.interviewer?.lastSwitch ?? null} engine={view.interviewer?.engine} />

      <div className="roombody">
        <main className="cols" inert={gated}>
          <div className="col">
            <ProblemCard problem={view.problem} />
            {debug.enabled && debug.notes !== null && <HiddenNotes notes={debug.notes} />}
            <Conversation
              lines={view.lines}
              maxHints={view.hints.max}
              live={live}
              thinking={view.interviewer?.thinking ?? false}
              debug={debug.enabled}
              v03={view.interviewer !== undefined}
              onReplay={replay}
              onAsk={askLine}
            />
          </div>
          <div className="col">
            <EditorCard view={view} actions={actions} onAsk={askByKey} />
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
          actions={actions}
          hold={hold}
          permission={permission}
          zhBlocked={zhBlocked}
          draft={draft}
          onDraft={setDraft}
          inputRef={sayInput}
          onAsk={askByButton}
          wrapUp={wrapUp}
          onEnd={end}
          deviceVoice={deviceVoice}
        />
        {/* Below the app bar on purpose: Leave, the timer and the meter stay reachable. */}
        {gated && <StartOverlay view={view} permission={permission} deviceVoice={deviceVoice} onStart={() => actions.start()} />}
      </div>
    </div>
  );
}
