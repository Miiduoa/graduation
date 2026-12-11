import React, { useEffect, useState, type ReactNode } from 'react';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import { loadTronClassWorkspaceCapability } from '../services/schoolLoginAvailability';

/**
 * Production builds do not bake the student workspace on. Load the server
 * sign-in-options flag once so coursework and the session bridge re-render
 * when the nuni API enables TronClass.
 */
export function TronClassWorkspaceCapabilityProvider({ children }: { children: ReactNode }) {
  const flagged = isTronClassDataFetchEnabled('student-workspace');
  const [, setReady] = useState(flagged);
  useEffect(() => {
    if (flagged) return;
    let active = true;
    void loadTronClassWorkspaceCapability()
      .then((enabled) => {
        if (active) setReady(enabled || isTronClassDataFetchEnabled('student-workspace'));
      })
      .catch(() => {
        if (active) setReady(isTronClassDataFetchEnabled('student-workspace'));
      });
    return () => {
      active = false;
    };
  }, [flagged]);
  return <>{children}</>;
}
