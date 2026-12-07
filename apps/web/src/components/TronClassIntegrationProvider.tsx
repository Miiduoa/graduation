'use client';

import { createContext, useContext } from 'react';

const TronClassIntegrationContext = createContext(false);

/** Server-read `TRONCLASS_INTEGRATION_ENABLED`; never a public build-time variable. */
export function TronClassIntegrationProvider({ enabled, children }: {
  enabled: boolean;
  children: React.ReactNode;
}) {
  return <TronClassIntegrationContext.Provider value={enabled}>{children}</TronClassIntegrationContext.Provider>;
}

export function useTronClassIntegrationEnabled() {
  return useContext(TronClassIntegrationContext);
}
