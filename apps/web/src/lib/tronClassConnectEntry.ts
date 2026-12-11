'use client';

import { getSchoolTronClassEntry } from '@campus/shared/src/schoolLearningPlatforms';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { useOptionalAuth } from '@/components/AuthGuard';
import {
  schoolPreferenceKey,
  useOptionalSelectedSchool,
} from '@/components/SelectedSchoolProvider';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { useSignInOptions } from '@/lib/signInOptions';

/**
 * Login-page visibility for the in-nuni TronClass connect button.
 * Same school / flag gates 08805104 used, without requiring destination === '/'.
 * v2 bottom tabs send guests to /login?returnUrl=/timetable or /profile; those
 * must still show the primary workspace link when Providence is selected.
 */
export function isLoginTronClassWorkspaceAvailable(input: {
  schoolTask?: boolean;
  officialLms: boolean;
  schoolId?: string | null;
  tronClassWorkspace: boolean;
  optionsLoading?: boolean;
  optionsError?: boolean;
}): boolean {
  if (input.schoolTask || input.optionsLoading || input.optionsError) return false;
  if (!input.officialLms || !input.tronClassWorkspace || !isProvidenceSchoolId(input.schoolId)) {
    return false;
  }
  return true;
}

export type TronClassConnectEntryBlockReason =
  | 'signedIn'
  | 'optionsLoading'
  | 'optionsError'
  | 'tronClassWorkspace'
  | 'school';

export type TronClassConnectEntryVisibleInput = {
  signedIn: boolean;
  schoolId?: string | null;
  schoolName?: string | null;
  tronClassWorkspace: boolean;
  optionsLoading?: boolean;
  optionsError?: boolean;
};

/** School-account Firebase uid minted by Providence student / teacher login. */
export function isProvidenceSchoolAccountUid(uid?: string | null): boolean {
  return typeof uid === 'string' && uid.startsWith('pu-');
}

/**
 * Persistent-entry identity: a nuni platform session or a Firebase school /
 * Google-linked account. Guests and in-flight logout stay unsigned.
 */
export function isTronClassConnectSignedIn(input: {
  platformSession?: boolean;
  platformLoading?: boolean;
  platformPendingLogout?: boolean;
  platformError?: boolean;
  firebaseUid?: string | null;
  firebaseLoading?: boolean;
  firebaseError?: boolean;
  firebaseAnonymous?: boolean;
}): boolean {
  // The Firebase school-session bridge can outlive the platform session
  // briefly during explicit logout. Do not let that stale user reopen the entry.
  if (input.platformPendingLogout) return false;
  const platformSignedIn = Boolean(
    input.platformSession &&
      !input.platformLoading &&
      !input.platformError,
  );
  const firebaseSignedIn = Boolean(
    input.firebaseUid &&
      !input.firebaseLoading &&
      !input.firebaseError &&
      !input.firebaseAnonymous,
  );
  return platformSignedIn || firebaseSignedIn;
}

/**
 * School used only to decide whether the connect entry belongs on campus
 * surfaces. A Providence school-account uid wins so a 學號 student still sees
 * it after login even if browse-school state was reset. Guest browse
 * preference is a fallback for Google / nuni login, which does not write 校籍
 * and uses a different preference key than the guest session.
 */
export function resolveTronClassConnectSchoolId(input: {
  selectedSchoolId?: string | null;
  firebaseUid?: string | null;
  guestSchoolId?: string | null;
}): string | null {
  if (isProvidenceSchoolAccountUid(input.firebaseUid)) return 'pu';
  if (isProvidenceSchoolId(input.selectedSchoolId)) return input.selectedSchoolId ?? null;
  if (!input.selectedSchoolId && isProvidenceSchoolId(input.guestSchoolId)) {
    return input.guestSchoolId ?? null;
  }
  return input.selectedSchoolId ?? null;
}

export function readGuestBrowseSchoolId(): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(schoolPreferenceKey(null)) ?? '');
    if (
      stored &&
      typeof stored === 'object' &&
      'schoolId' in stored &&
      typeof stored.schoolId === 'string'
    ) {
      return stored.schoolId;
    }
  } catch {
    // Guest preference is only a fallback; invalid storage does not hide a resolved school.
  }
  return null;
}

export function tronClassConnectEntryBlockReason(
  input: TronClassConnectEntryVisibleInput,
): TronClassConnectEntryBlockReason | null {
  if (!input.signedIn) return 'signedIn';
  if (input.optionsLoading) return 'optionsLoading';
  if (input.optionsError) return 'optionsError';
  if (!input.tronClassWorkspace) return 'tronClassWorkspace';
  if (!isProvidenceSchoolId(input.schoolId) || !getSchoolTronClassEntry(input.schoolId, input.schoolName)) {
    return 'school';
  }
  return null;
}

/**
 * Persistent /tronclass entry on today, timetable, me, course sub-nav and
 * services. Guests stay hidden; a logged-in Providence student must keep the
 * entry even without a nuni platform session. Connect API auth is unchanged.
 */
export function isTronClassConnectEntryVisible(input: TronClassConnectEntryVisibleInput): boolean {
  return tronClassConnectEntryBlockReason(input) === null;
}

export function useTronClassConnectEntryVisible(): boolean {
  const platform = useOptionalNuniSession();
  const firebase = useOptionalAuth();
  const selection = useOptionalSelectedSchool();
  const selectedSchoolId = selection?.selectedSchoolId ?? selection?.selectedSchool?.id ?? null;
  const schoolId = resolveTronClassConnectSchoolId({
    selectedSchoolId,
    firebaseUid: firebase?.user?.uid ?? null,
    guestSchoolId: readGuestBrowseSchoolId(),
  });
  const schoolName =
    schoolId && schoolId === selectedSchoolId ? selection?.selectedSchool?.name ?? null : null;
  const directoryReady = !selection || !selection.loading;
  const options = useSignInOptions(schoolId, Boolean(schoolId) || directoryReady, 'school');
  return isTronClassConnectEntryVisible({
    signedIn: isTronClassConnectSignedIn({
      platformSession: Boolean(platform?.session),
      platformLoading: Boolean(platform?.loading),
      platformPendingLogout: Boolean(platform?.pendingLogout),
      platformError: Boolean(platform?.error),
      firebaseUid: firebase?.user?.uid ?? null,
      firebaseLoading: Boolean(firebase?.loading),
      firebaseError: Boolean(firebase?.error),
      firebaseAnonymous: Boolean(firebase?.user?.isAnonymous),
    }),
    schoolId,
    schoolName,
    tronClassWorkspace: options.tronClassWorkspace,
    optionsLoading: options.loading,
    optionsError: Boolean(options.error),
  });
}
