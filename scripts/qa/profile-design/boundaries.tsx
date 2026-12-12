import { fixtureOptions } from '../interface-design/boundaries';

export * from '../interface-design/boundaries';
export { default } from '../interface-design/boundaries';

// This fixture replaces data and router boundaries only. The profile, account
// disclosures, shell, controls and styles are the actual product components.
const state = fixtureOptions.get('profileState') ?? 'ready';
const role = fixtureOptions.get('role') ?? 'student';
const user = {
  uid: 'synthetic-profile-student',
  displayName: '測試同學',
  email: 'student@example.invalid',
};
const hasSchool = role !== 'guest' && role !== 'platform';
const session = {
  platformAccountId: 'synthetic-profile-account',
  context: 'synthetic-profile-session',
  displayName: '測試同學',
  isPlatformOperator: false,
};

export const useAuth = () => ({
  user: hasSchool && !['identity-error', 'loading'].includes(state) ? user : null,
  loading: state === 'loading',
  error: state === 'identity-error' ? new Error('Synthetic identity read failure') : null,
  signOutUser: async () => {},
});
export const useOptionalAuth = useAuth;

export const useNuniSession = () => ({
  session: role === 'guest' || state === 'loading' ? null : session,
  loading: state === 'loading',
  pendingLogout: false,
  error: null,
  refresh: async () => {},
  logout: async () => {},
});
export const useOptionalNuniSession = useNuniSession;
export const getAuth = () => ({ currentUser: hasSchool ? user : null });
export const getDb = () => ({ synthetic: true });
export const isFirebaseConfigured = () => false;

export function doc(...segments: unknown[]) {
  return { segments };
}

export async function getDocFromServer() {
  if (state === 'profile-error') throw new Error('Synthetic profile read failure');
  return {
    exists: () => state !== 'empty',
    data: () => ({
      displayName: state === 'long-name' ? '這是一個測試長姓名與窄螢幕換行的合成帳號' : '測試同學',
      studentId: 'TEST-0001',
      department: '資訊管理學系',
      grade: '四年級',
    }),
  };
}

export const loadOwnCampusPosts = async () => ({ items: [], cursor: null, hasMore: false });

export async function browserRequest(action: string) {
  switch (action) {
    case 'sign-in-options': return { google: true, studentId: true };
    case 'memberships': return { memberships: [] };
    case 'class-workspaces': return { workspaces: [] };
    case 'merchant-applications': return { applications: [] };
    case 'merchant-workspaces': return { workspaces: [] };
    default: throw new Error('Network disabled in profile fixture: ' + action);
  }
}
