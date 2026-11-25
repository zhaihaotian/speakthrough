import type { RoomScreenProps } from '@/contracts';
import { useSession } from '@/app/context';
import { RoomView } from './RoomView';

/** The interview room. Subscribes to the session and renders it; see RoomView for the layout. */
export function RoomScreen({ session, onLeave }: RoomScreenProps) {
  const view = useSession(session);
  return <RoomView view={view} actions={session.actions} onLeave={onLeave} />;
}
