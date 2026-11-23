import { createContext, useContext, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import type { MeterSnapshot, Services, SessionStore, SessionView, Settings } from '@/contracts';

const ServicesContext = createContext<Services | null>(null);

export function ServicesProvider({ services, children }: { services: Services; children: ReactNode }) {
  return <ServicesContext.Provider value={services}>{children}</ServicesContext.Provider>;
}

/** The service bundle. Every screen gets its dependencies from here; never construct services in components. */
export function useServices(): Services {
  const services = useContext(ServicesContext);
  if (!services) throw new Error('useServices() needs <ServicesProvider>');
  return services;
}

/** Subscribes a component to the session; re-renders on every state change. */
export function useSession(session: SessionStore): SessionView {
  return useSyncExternalStore(session.subscribe, session.getState, session.getState);
}

export function useSettings(): Settings {
  const services = useServices();
  return useSyncExternalStore(services.onSettings, services.settings, services.settings);
}

export function useOnline(): boolean {
  const services = useServices();
  return useSyncExternalStore(services.onOnline, services.online, services.online);
}

export function useMeter(): MeterSnapshot {
  const { meter } = useServices();
  return useSyncExternalStore(meter.subscribe, meter.snapshot, meter.snapshot);
}
