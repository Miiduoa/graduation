import { useSyncExternalStore, type AnchorHTMLAttributes, type ReactNode } from 'react';

export const options = new URLSearchParams(location.search);
const scenario = options.get('state') ?? 'ready';
let uid = scenario === 'platform' ? 'cw_platform' : 'teacher';
let campus = 'pu';
let version = 0;
const observers = new Set<() => void>();
const permissionObservers = new Set<{ path: string; receive: (snapshot: unknown) => void }>();
const calls: string[] = [];
const roles: Record<string, string> = { 'course-a': 'instructor', 'course-b': 'admin', 'course-c': 'moderator' };
const names: Record<string, string> = { 'course-a': '資料庫管理', 'course-b': '系統分析', 'course-c': '資訊專題' };
function useVersion() { useSyncExternalStore(listener => { observers.add(listener); return () => { observers.delete(listener); }; }, () => version); }
export function useAuth() { useVersion(); return { user: uid ? { uid } : null, loading: false }; }
export function useSelectedSchool() { useVersion(); return { selectedSchoolId: campus,
  selectedSchool: { name: campus === 'pu' ? '靜宜大學' : '另一所學校' }, loading: false, catalogStatus: 'ready' }; }
export function SiteShell({ title, children }: { title: string; children: ReactNode }) {
  return <main className="teacher-fixture-shell"><h1>{title}</h1>{children}</main>;
}
export function SchoolAccountRequired({ returnUrl }: { returnUrl: string }) { return <a href={returnUrl}>學校帳號登入</a>; }
export function SchoolScopePlaceholder() { return <p>選擇校園</p>; }
export default function Link({ href, children, onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <a {...props} href={href} onClick={event => { onClick?.(event); if (!event.defaultPrevented && href?.startsWith('/')) {
    event.preventDefault(); history.pushState(null, '', href);
  } }}>{children}</a>;
}
export const getDb = () => ({});
export const getAuth = () => ({ currentUser: uid ? { uid } : null });
export const isFirebaseConfigured = () => true;
export const doc = (_db: unknown, ...parts: string[]) => parts.join('/');
export const collection = doc;
export const limit = (value: number) => ({ limit: value });
export const where = (...value: unknown[]) => ({ where: value });
export const query = (path: string, ...constraints: unknown[]) => ({ path, constraints });
function record(path: string) {
  if (path.startsWith('schools/') && path.endsWith('/members/' + uid)) return { status: 'active' };
  const parts = path.split('/');
  if (parts[0] !== 'groups' || !names[parts[1]]) return null;
  return parts[2] === 'members' ? { status: 'active', role: roles[parts[1]] } :
    { name: names[parts[1]], type: 'course', schoolId: 'pu' };
}
const snapshot = (value: unknown) => ({ exists: () => value !== null, data: () => value });
export async function getDocFromServer(path: string) { calls.push(path); return snapshot(record(path)); }
const entry = (id: string, data: Record<string, unknown>) => ({ id, data: () => data });
export async function getDocsFromServer(input: { path: string; constraints: unknown[] }) {
  const path = input.path; calls.push(path);
  if (scenario === 'loading') return new Promise(() => {});
  if (scenario === 'error') throw Error('synthetic unavailable');
  if (path.startsWith('users/')) return { docs: scenario === 'empty' ? [] : Object.keys(names).map(id => entry(id, { type: 'course' })) };
  const courseId = path.split('/')[1];
  if (path.endsWith('/assignments')) return { docs: courseId === 'course-c' ? [] :
    Array.from({ length: scenario === 'partial' ? 21 : 1 }, (_, i) => entry(`work-${i}`, {
      title: courseId === 'course-a' ? '正規化練習' : '期末報告', dueAt: '2026-12-14T10:00:00.000Z' })) };
  if (path.endsWith('/submissions')) return { docs: Array.from({ length: courseId === 'course-a' ? 3 : 1 }, (_, i) =>
    entry(`student-${i}`, { userId: `student-${i}`, submittedAt: '2026-12-12T01:00:00.000Z',
      ...(courseId === 'course-b' ? { gradePublished: true, gradeScore: 0 } : {}) })) };
  if (path.endsWith('/attendanceSessions')) return { docs: courseId === 'course-b' ? [entry('live-exact', {
    schemaVersion: 2, active: true, startedAt: '2026-12-12T01:10:00.000Z', attendeeCount: 12,
  })] : [] };
  throw Error('Unexpected read: ' + path);
}
export function onSnapshot(path: string, receive: (snapshot: unknown) => void) {
  const observer = { path, receive }; permissionObservers.add(observer);
  queueMicrotask(() => { if (permissionObservers.has(observer)) receive(snapshot(record(path))); });
  return () => { permissionObservers.delete(observer); };
}
Object.assign(window, { teacherFixture: { calls,
  revoke() { roles['course-a'] = 'moderator'; permissionObservers.forEach(observer => observer.receive(snapshot(record(observer.path)))); },
  changeSchool(value: string) { campus = value; version++; observers.forEach(observer => observer()); },
  changeAccount(value: string) { uid = value; version++; observers.forEach(observer => observer()); },
} });
