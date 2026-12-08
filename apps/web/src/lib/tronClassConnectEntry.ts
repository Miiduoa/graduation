'use client';

import { getSchoolTronClassEntry } from '@campus/shared/src/schoolLearningPlatforms';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { useSignInOptions } from '@/lib/signInOptions';

/**
 * Same visibility 08805104 used for the internal /tronclass link, plus a
 * platform session so restored v2 surfaces stay hidden from guests.
 */
export function isTronClassConnectEntryVisible(input: {
  platformSignedIn: boolean;
  schoolId?: string | null;
  schoolName?: string | null;
  tronClassWorkspace: boolean;
  optionsLoading?: boolean;
  optionsError?: boolean;
}): boolean {
  if (!input.platformSignedIn || input.optionsLoading || input.optionsError) return false;
  if (!input.tronClassWorkspace || !isProvidenceSchoolId(input.schoolId)) return false;
  return Boolean(getSchoolTronClassEntry(input.schoolId, input.schoolName));
}

export function useTronClassConnectEntryVisible(): boolean {
  const platform = useOptionalNuniSession();
  const selection = useOptionalSelectedSchool();
  const schoolId = selection?.selectedSchoolId ?? selection?.selectedSchool?.id ?? null;
  const schoolName = selection?.selectedSchool?.name ?? null;
  const directoryReady = !selection || !selection.loading;
  const options = useSignInOptions(schoolId, directoryReady, 'school');
  return isTronClassConnectEntryVisible({
    platformSignedIn: Boolean(
      platform &&
        !platform.loading &&
        !platform.pendingLogout &&
        !platform.error &&
        platform.session,
    ),
    schoolId,
    schoolName,
    tronClassWorkspace: options.tronClassWorkspace,
    optionsLoading: options.loading,
    optionsError: Boolean(options.error),
  });
}
