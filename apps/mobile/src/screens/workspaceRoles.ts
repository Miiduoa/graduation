import type React from 'react';
import type { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../state/auth';
import type { useNuniSession } from '../state/nuniSession';
import { usePermissions } from '../hooks/usePermissions';
import { useAccountWork } from '../hooks/useAccountWork';
import { canManageSchoolContent } from '../ui/SchoolManagementGuard';
import { courseVerificationEntryAvailable } from '../services/courseVerification';
import { serviceTicketAccess } from '../services/serviceTickets';

/**
 * M49 切換工作: workspaces the account holds a verified role for. School-side roles come
 * from the signed-in school profile (the same checks the screens' guards use); platform
 * roles come from the nuni server evidence. Nothing is listed while it is unconfirmed.
 */
export type WorkspaceId =
  | 'teacher'
  | 'merchant'
  | 'platformMerchant'
  | 'school'
  | 'courseVerify'
  | 'serviceTickets'
  | 'platform';

export type WorkspaceEntry = {
  id: WorkspaceId;
  /** Figma name (教師工作台, 門市接單, 校方工作台, 平台管理…). */
  name: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  /** Opens the nuni website instead of an in-app screen. */
  web?: boolean;
};

export type WorkspaceRolesState = {
  entries: WorkspaceEntry[];
  /** Platform evidence still loading; school-side entries are already final. */
  pending: boolean;
  failed: boolean;
  retry: () => void;
};

type AuthLike = ReturnType<typeof useAuth>;

export function schoolWorkspaceEntries(
  auth: AuthLike,
  permissions: { isTeacher: boolean },
): WorkspaceEntry[] {
  const entries: WorkspaceEntry[] = [];
  if (!auth.user || !auth.profile || auth.profile.uid !== auth.user.uid) return entries;
  if (permissions.isTeacher) entries.push({ id: 'teacher', name: '教師工作台', icon: 'school-outline' });
  const schoolMerchant =
    auth.profile.role === 'vendor' ||
    Boolean(auth.profile.merchantAssignments?.some((a) => a.status === 'active'));
  if (schoolMerchant) entries.push({ id: 'merchant', name: '門市接單', icon: 'storefront-outline' });
  if (canManageSchoolContent(auth)) entries.push({ id: 'school', name: '校方工作台', icon: 'business-outline' });
  if (courseVerificationEntryAvailable(auth))
    entries.push({ id: 'courseVerify', name: '課程驗證管理', icon: 'shield-checkmark-outline' });
  if (serviceTicketAccess(auth) !== null)
    entries.push({ id: 'serviceTickets', name: '設施與工單', icon: 'construct-outline' });
  return entries;
}

export function useWorkspaceRoles(
  nuni: ReturnType<typeof useNuniSession> | null,
  { read = true }: { read?: boolean } = {},
): WorkspaceRolesState {
  const auth = useAuth();
  const permissions = usePermissions();
  const work = useAccountWork(read ? nuni : null, { readTeaching: false, reuse: 'recent' });
  const entries = schoolWorkspaceEntries(auth, permissions);
  const has = (id: WorkspaceId) => entries.some((entry) => entry.id === id);
  if (work.roles.some((role) => role.id === 'merchant') && !has('merchant'))
    entries.push({ id: 'platformMerchant', name: '門市接單', icon: 'storefront-outline' });
  if (work.roles.some((role) => role.id === 'platform'))
    entries.push({ id: 'platform', name: '平台管理', icon: 'globe-outline', web: true });
  const platformReady =
    !!nuni?.session && !nuni.loading && !nuni.error && !nuni.pendingLogout;
  return {
    entries,
    pending: read && platformReady && work.pending && !work.failed,
    failed: read && platformReady && work.failed,
    retry: work.retry,
  };
}
