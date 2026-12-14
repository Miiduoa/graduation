'use client';

import { createContext } from 'react';

export type SchoolSessionSignIn = {
  /**
   * True while a platform sign-in (for example TronClass) may still become the
   * school session: the first platform check, or the first school-session check
   * for the signed-in platform account, has not finished. Readers then treat a
   * missing school user as "still checking", never as "signed out".
   */
  settling: boolean;
  /** The current platform account signed in with TronClass (or has it linked). */
  tronClass: boolean;
};

export const NO_SCHOOL_SESSION_SIGN_IN: SchoolSessionSignIn = { settling: false, tronClass: false };

export const SchoolSessionSignInContext = createContext<SchoolSessionSignIn>(NO_SCHOOL_SESSION_SIGN_IN);

/** Set by TronClassSchoolSessionBridge; a no-op outside SchoolSessionNoticeProvider. */
export const SchoolSessionSignInPublisherContext = createContext<(value: SchoolSessionSignIn) => void>(
  () => undefined,
);
