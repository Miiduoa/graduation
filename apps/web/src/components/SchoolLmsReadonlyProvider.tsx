'use client';

import { createContext, useContext } from 'react';
import { isExplicitPuTronClassScope } from '@/lib/tronClassWorkspaceLink';
import { useOptionalSelectedSchool } from './SelectedSchoolProvider';
import type { CampusLmsMode } from '@/lib/campusServices';

const SchoolLmsReadonlyContext = createContext(false);
const TronClassIntegrationContext = createContext(false);

export function SchoolLmsReadonlyProvider({ enabled, integrationEnabled = false, children }: {
  enabled: boolean;
  integrationEnabled?: boolean;
  children: React.ReactNode;
}) {
  return <SchoolLmsReadonlyContext.Provider value={enabled}>
    <TronClassIntegrationContext.Provider value={integrationEnabled}>{children}</TronClassIntegrationContext.Provider>
  </SchoolLmsReadonlyContext.Provider>;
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
