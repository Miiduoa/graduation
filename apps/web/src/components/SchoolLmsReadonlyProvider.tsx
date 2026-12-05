'use client';

import { createContext, useContext } from 'react';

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
