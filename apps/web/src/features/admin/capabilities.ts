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

/**
 * Nothing extra, because the deployed API could not say (an older API has no
 * capabilities route). Unlike NO_CAPABILITIES, this is a settled answer.
 */
export const UNREADABLE_CAPABILITIES: OpsCapabilities = new Set();

/**
 * Whether the deployed API has answered yet. Until it does the page holds the
 * shared empty set; any answer, even "nothing extra" or an unreadable one, is a
 * set of its own.
 */
export function useOpsCapabilitiesAnswered(): boolean {
  return useContext(OpsCapabilitiesContext) !== NO_CAPABILITIES;
}
