'use client';

import { createContext, useContext } from 'react';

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
