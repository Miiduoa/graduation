import React, {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import type { RouteProp } from '@react-navigation/native';
import type { PreAuthStackParamList } from '../screens/preAuthTypes';
import { isPublicTabHome } from './publicShell';

type Destination = { route: Pick<RouteProp<PreAuthStackParamList>, 'name' | 'params'>; schoolId: string };

function createHandoff(isCurrent: () => boolean, lastInitialURL: { current: string | null }) {
  let pending: Destination | null = null;
  return {
    initialURL(url: string | null) {
      if (!isCurrent()) return url;
      // The OS may keep reporting the original launch URL across navigator remounts.
      // A different incoming link still takes priority over the campus selection.
      if (pending && url) {
        if (url === lastInitialURL.current) return null;
        pending = null;
      }
      lastInitialURL.current = url;
      return url;
    },
    remember(destination: Destination) {
      if (isCurrent()) pending = destination;
    },
    clear() {
      pending = null;
    },
    consume(schoolId: string | null, currentRoute: string | undefined) {
      const destination = pending;
      pending = null;
      // 選校後導覽重新掛載，仍停在分頁首頁才接續；已開啟其他頁面（例如連結）時放棄。
      return isCurrent() &&
        destination &&
        destination.schoolId === schoolId &&
        isPublicTabHome(currentRoute)
        ? destination.route
        : undefined;
    },
  };
}

const Context = createContext<ReturnType<typeof createHandoff> | null>(null);

/** App-local and one-shot. The school-scoped schedule provider remounts its children on selection. */
export function GuestCampusHandoffProvider({
  identity,
  enabled,
  children,
}: {
  identity: string;
  enabled: boolean;
  children: ReactNode;
}) {
  const generation = useMemo(() => ({ identity, enabled }), [identity, enabled]);
  const active = useRef<typeof generation | null>(null);
  const lastInitialURL = useRef<string | null>(null);
  const handoff = useMemo(
    () => (generation.enabled ? createHandoff(() => active.current === generation, lastInitialURL) : null),
    [generation],
  );
  useLayoutEffect(() => {
    active.current = generation;
    return () => {
      active.current = null;
      handoff?.clear();
    };
  }, [generation, handoff]);
  return <Context.Provider value={handoff}>{children}</Context.Provider>;
}

export function useGuestCampusHandoff() {
  return useContext(Context);
}
