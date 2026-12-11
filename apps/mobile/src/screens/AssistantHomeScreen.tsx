import React from 'react';
import { useOptionalNuniSession } from '../state/nuniSession';
import { CampusAssistantScreen } from './CampusAssistantScreen';
import type { ServiceScreenProps } from './UnavailableFeatureScreen';

/** The assistant tab opens a conversation for the currently verified account. */
export function AssistantHomeScreen(props: ServiceScreenProps) {
  const platform = useOptionalNuniSession();
  const platformReady = Boolean(
    platform?.session && !platform.loading && !platform.pendingLogout && !platform.error,
  );
  return (
    <CampusAssistantScreen
      {...props}
      route={platformReady ? { ...props.route, name: 'NuniTimetableAssistant' } : props.route}
    />
  );
}
