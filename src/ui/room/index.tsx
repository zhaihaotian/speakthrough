import type { RoomScreenProps } from '@/contracts';
import { useSession, useSettings } from '@/app/context';
import { RoomView } from './RoomView';

/** The interview room. Subscribes to the session and renders it; see RoomView for the layout. */
export function RoomScreen({ session, onLeave }: RoomScreenProps) {
  const view = useSession(session);
  // The session was created with the engine Setup saved; Setup is not open again until the room is left.
  const { speechEngine } = useSettings();
  return <RoomView view={view} actions={session.actions} speechEngine={speechEngine} onLeave={onLeave} />;
}
