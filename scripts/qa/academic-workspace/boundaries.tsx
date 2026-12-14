import { useMemo, useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from 'react';
import { NuniError, type NuniAssignment, type NuniMaterial, type NuniQuiz, type NuniWorkspace } from '@campus/shared/src/nuni';
import type { TronClassCourseworkView } from '@/lib/useTronClassCoursework';

// This fixture replaces data and router boundaries only. CourseUI, its parsers,
// MutationForm, WorkspaceList, StudyAgenda and their styles remain product code.
const options = new URLSearchParams(location.search);
export const fixtureOptions = options;
const routeQuery = new URLSearchParams(options);
for (const key of ['theme', 'scenario']) routeQuery.delete(key);
if (!routeQuery.has('campus')) routeQuery.set('campus', 'pu');
const listeners = new Set<() => void>();
let route = { pathname: '/classroom', search: routeQuery.toString() };
history.replaceState({}, '', route.pathname + '?' + route.search);
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const snapshot = () => route;
function updateRoute(next: typeof route) {
  route = next;
  listeners.forEach(listener => listener());
}
function useFixtureRoute() { return useSyncExternalStore(subscribe, snapshot, snapshot); }

const accountId = 'pa_11111111-1111-4111-8111-111111111111';
const context = 'a'.repeat(43);
const uid = (prefix: string, index: number) => `${prefix}_${String(index).padStart(8, '0')}-1111-4111-8111-111111111111`;
const titles = ['網頁程式設計', '資料庫管理', '管理資訊系統', '數據分析與視覺化實務', '服務設計與跨領域創新專題：校園生活數位應用', '專題研究', '程式設計入門'];
const courses: NuniWorkspace[] = titles.map((title, index) => ({
  id: uid('cw', index + 1), title,
  state: index === 6 ? 'archived' : 'active',
  memberRole: index === 5 ? 'owner-teacher' : 'student',
}));
const due = (offset: number) => new Date(Date.parse('2026-12-14T10:00:00.000Z') + offset * 86_400_000).toISOString();
const assignmentTitles = ['期末網站操作流程', '資料庫關聯設計', '資訊系統案例分析', '視覺化圖表報告', '校園服務設計提案'];
const assignments = new Map(courses.map((course, index) => {
  const assignment: NuniAssignment = {
    id: uid('cwa', index + 1), workspaceId: course.id,
    title: assignmentTitles[index] ?? '專題進度整理', instructions: '本機驗收使用的合成課業內容。',
    state: 'open', createdAt: '2026-12-01T00:00:00.000Z', closedAt: null,
    dueAt: due(index === 0 ? -1 : index + 1), unitId: null, unitTitle: null,
    submissionCount: index === 3 ? 1 : 0,
    mySubmission: index === 3 ? {
      assignmentId: uid('cwa', index + 1), platformAccountId: accountId,
      displayName: '合成學生', body: '合成的已繳交內容。', state: 'submitted',
      submittedAt: '2026-12-13T04:00:00.000Z', teacherFeedback: '圖表標示完整。',
      reviewedAt: '2026-12-14T01:00:00.000Z', files: [],
    } : null,
  };
  return [course.id, [assignment]] as const;
}));
const quizzes = new Map(courses.map((course, index) => {
  const quiz: NuniQuiz = {
    id: uid('cwq', index + 1), workspaceId: course.id,
    title: index === 0 ? '前端互動概念練習' : '單元小測', prompt: '本機驗收使用的合成測驗。',
    state: 'open', createdAt: '2026-12-01T00:00:00.000Z', closedAt: null,
    dueAt: due(index + 2), unitId: null, unitTitle: null, responseCount: 0, myResponse: null,
  };
  return [course.id, index < 2 ? [quiz] : []] as const;
}));
const materials = new Map(courses.map((course, index) => {
  const material: NuniMaterial = {
    id: uid('cwm', index + 1), workspaceId: course.id,
    title: index === 0 ? '期末網站設計教材' : `${course.title}講義`,
    body: '合成教材：操作流程、介面設計與測試練習。', unitId: null, unitTitle: null,
    createdByPlatformAccountId: accountId, createdAt: '2026-12-12T00:00:00.000Z',
  };
  return [course.id, [material]] as const;
}));

const ledger = {
  requests: [] as Array<{ path: string; input?: unknown; query?: unknown }>,
  navigations: [] as string[],
  unexpected: [] as string[],
  refreshes: 0,
  failNextList: options.get('scenario') === 'read-error',
  failNextJoin: false,
};
function unexpected(name: string): never {
  ledger.unexpected.push(name);
  throw new Error('Academic workspace QA blocks external infrastructure: ' + name);
}
export function navigate(href: string, replace = false) {
  const url = new URL(href, location.origin);
  if (url.origin !== location.origin) return unexpected('external-navigation:' + href);
  ledger.navigations.push(url.pathname + url.search + url.hash);
  history[replace ? 'replaceState' : 'pushState']({}, '', url.pathname + url.search + url.hash);
  updateRoute({ pathname: url.pathname, search: url.search.slice(1) });
}
addEventListener('popstate', () => updateRoute({ pathname: location.pathname, search: location.search.slice(1) }));
export const useLinkStatus = () => ({ pending: false });
export default function Link({
  href = '/', onClick, children, replace, prefetch: _prefetch, scroll: _scroll,
  transitionTypes: _transitionTypes, onNavigate, ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & {
  replace?: boolean; prefetch?: unknown; scroll?: boolean; transitionTypes?: string[];
  onNavigate?: (event: { preventDefault(): void }) => void;
}) {
  // Next-only options are intentionally consumed rather than passed to the DOM.
  void _prefetch;
  void _scroll;
  void _transitionTypes;
  function follow(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.currentTarget.hasAttribute('download')) return;
    if (new URL(event.currentTarget.href).origin !== location.origin) return unexpected('external-link');
    event.preventDefault();
    let cancelled = false;
    onNavigate?.({ preventDefault: () => { cancelled = true; } });
    if (!cancelled) navigate(String(href), replace);
  }
  return <a {...props} href={href} onClick={follow}>{children}</a>;
}
export const usePathname = () => useFixtureRoute().pathname;
export function useSearchParams() {
  const query = useFixtureRoute().search;
  return useMemo(() => new URLSearchParams(query), [query]);
}
export const useRouter = () => ({ push: (href: string) => navigate(href), replace: (href: string) => navigate(href, true) });
export const useNuniSession = () => ({
  session: { platformAccountId: accountId, context }, loading: false, error: null,
  pendingLogout: false, refresh: async () => { ledger.refreshes += 1; },
});
export const useOptionalNuniSession = useNuniSession;
export const useAuth = () => ({ user: null, loading: false, error: null });
export const useOptionalAuth = useAuth;
const school = { id: 'pu', code: 'PU', name: '靜宜大學', shortName: '靜宜', status: 'open' };
export const useSelectedSchool = () => ({
  schools: [school], selectedSchool: school, selectedSchoolId: school.id,
  loading: false, catalogStatus: 'ready', selectSchool: () => unexpected('switch-school'),
});
export const useOptionalSelectedSchool = useSelectedSchool;
export const useSchoolLmsReadonlyEnabled = () => true;
export const useTronClassIntegrationEnabled = () => true;
export const useTronClassConnectEnabled = () => true;
const disabledSchool = { view: { phase: 'disabled', connection: null, snapshot: null, message: '', reconnect: false }, load: async () => {} };
export const useTronClassCoursework = () => disabledSchool;
const schoolRevision = 'b'.repeat(32);
export const fixtureSchoolCoursework = options.get('scenario') === 'school' ? {
  view: {
    phase: 'ready', message: '', reconnect: false,
    connection: { schoolId: 'pu', connected: true, revision: schoolRevision,
      account: 'synthetic-school-account', userName: '合成學生', expiresAt: '2026-12-15T10:00:00.000Z' },
    snapshot: {
      revision: schoolRevision, fetchedAt: '2026-12-14T10:00:00.000Z', partial: false, errors: [],
      courses: [{ id: 42, name: '行動應用程式設計', code: 'QA042', teachers: ['合成老師'],
        semester: '115-1', schedule: '週三 13:10–16:00｜資訊館 302', status: 'active',
        href: 'https://tronclass.pu.edu.tw/course/42/content', courseRole: 'student', studentAuthorized: true }],
      homework: [{ id: 4201, courseId: 42, courseName: '行動應用程式設計', title: '行動介面實作',
        deadline: due(1), deadlineLabel: '', submitted: false, description: '本機合成作業。',
        href: 'https://tronclass.pu.edu.tw/course/42/content' }],
      materials: [], announcements: [],
    },
  } satisfies TronClassCourseworkView,
  load: async () => {},
} : undefined;
export const usePersonalTodayRecords = () => ({
  context: { scope: { owner: 'platform:' + accountId, schoolId: 'pu' }, canPrepareSchoolDraft: true },
  imported: { records: [], loading: false, ready: true, error: '', retry: () => {} },
  manual: [], retry: () => {}, loaded: true, error: '', schoolId: 'pu', scopeKey: accountId + ':pu',
});

export async function browserRequest(path: string, session?: string, input?: Record<string, unknown>, _options?: unknown, query?: unknown) {
  ledger.requests.push({ path, ...(input ? { input } : {}), ...(query ? { query } : {}) });
  if (session !== context) return unexpected('session-mismatch:' + path);
  if (path === 'class-workspaces/join' && input) {
    if (ledger.failNextJoin) {
      ledger.failNextJoin = false;
      throw new NuniError(422, 'INVALID_INPUT');
    }
    return structuredClone(courses[0]);
  }
  if (path === 'class-workspaces' && input) return { ...courses[5], title: String(input.title) };
  if (input) return unexpected('unhandled-write:' + path);
  if (path === 'class-workspaces') {
    if (ledger.failNextList) {
      ledger.failNextList = false;
      throw new NuniError(503, 'SERVICE_UNAVAILABLE');
    }
    return { workspaces: options.get('scenario') === 'empty' ? [] : structuredClone(courses) };
  }
  const match = /^class-workspaces\/(cw_[a-z0-9-]+)\/(assignments|quizzes|materials\/page)$/.exec(path);
  if (!match) return unexpected('unhandled-read:' + path);
  if (match[2] === 'assignments') return { assignments: structuredClone(assignments.get(match[1]) ?? []) };
  if (match[2] === 'quizzes') return { quizzes: structuredClone(quizzes.get(match[1]) ?? []) };
  return { materials: structuredClone(materials.get(match[1]) ?? []), nextCursor: null };
}
export const browserUpload = () => unexpected('upload');
window.fetch = async input => unexpected('fetch:' + String(input));
Object.assign(window, {
  __academicWorkspaceQA: {
    snapshot: () => ({ ...ledger, route, fixture: 'synthetic', courses }),
    failNextList: () => { ledger.failNextList = true; },
    failNextJoin: () => { ledger.failNextJoin = true; },
    navigate,
  },
});
