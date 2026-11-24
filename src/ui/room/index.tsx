import type { RoomScreenProps } from '@/contracts';
import { useServices, useSession } from '@/app/context';
import { useDeviceVoice } from '@/ui/setup/useDeviceVoice';
import { RoomView } from './RoomView';

/** The interview room. Subscribes to the session and renders it; see RoomView for the layout. */
export function RoomScreen({ session, onLeave }: RoomScreenProps) {
  const view = useSession(session);
  // Private mode on a browser without a device voice is text only (lead decision 2): the start
  // overlay says so, from the same answer Setup showed.
  const deviceVoice = useDeviceVoice(useServices().speaker);
  return <RoomView view={view} actions={session.actions} onLeave={onLeave} deviceVoice={deviceVoice} />;
}
