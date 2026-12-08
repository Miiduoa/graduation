'use client';

import { createContext, useContext } from 'react';
import { NO_CAPABILITIES, type OpsCapabilities } from './operationsApi';

/**
 * What the deployed API can do beyond the original management routes.
 * Outside a provider nothing extra is offered.
 */
export const OpsCapabilitiesContext = createContext<OpsCapabilities>(NO_CAPABILITIES);

export function useOpsCapabilities(): OpsCapabilities {
  return useContext(OpsCapabilitiesContext);
}
