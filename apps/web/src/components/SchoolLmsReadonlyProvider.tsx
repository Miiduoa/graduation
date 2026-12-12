'use client';

import { createContext, useContext } from 'react';
import { isExplicitPuTronClassScope } from '@/lib/tronClassWorkspaceLink';
import { useOptionalSelectedSchool } from './SelectedSchoolProvider';
import type { CampusLmsMode } from '@/lib/campusServices';

const SchoolLmsReadonlyContext = createContext(false);
const TronClassIntegrationContext = createContext(false);

/** `integrationEnabled` left out keeps the value an outer TronClassIntegrationProvider gave. */
export function SchoolLmsReadonlyProvider({ enabled, integrationEnabled, children }: {
  enabled: boolean;
  integrationEnabled?: boolean;
  children: React.ReactNode;
}) {
  return <SchoolLmsReadonlyContext.Provider value={enabled}>
    {integrationEnabled === undefined
      ? children
      : <TronClassIntegrationProvider enabled={integrationEnabled}>{children}</TronClassIntegrationProvider>}
  </SchoolLmsReadonlyContext.Provider>;
}

/** Server-read `TRONCLASS_INTEGRATION_ENABLED`; never a public build-time variable. */
export function TronClassIntegrationProvider({ enabled, children }: {
  enabled: boolean;
  children: React.ReactNode;
}) {
  return <TronClassIntegrationContext.Provider value={enabled}>{children}</TronClassIntegrationContext.Provider>;
}

export function useSchoolLmsReadonlyEnabled() {
  return useContext(SchoolLmsReadonlyContext);
}

export function useTronClassIntegrationEnabled() {
  return useContext(TronClassIntegrationContext);
}

/** Prefer the bound workspace only for a resolved Providence campus. */
export function useCampusLmsMode(campusSearch: string): CampusLmsMode {
  const readonlyEnabled = useSchoolLmsReadonlyEnabled();
  const integrated = useTronClassIntegrationEnabled();
  const selection = useOptionalSelectedSchool();
  const ready = !selection || (!selection.loading && selection.catalogStatus === 'ready');
  const scope = Object.fromEntries(new URLSearchParams(campusSearch));
  return integrated && ready && isExplicitPuTronClassScope(scope) ? 'tronclass' : readonlyEnabled;
}
