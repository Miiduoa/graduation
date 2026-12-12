import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
import {
  currentSemesterStartUtc,
  rocSchoolYear,
} from '@campus/shared/src/campusAnnouncementQuality';
import { parseTaipeiInstant } from '@campus/shared/src/taipeiTime';
import { getAuth, getDb } from '@/lib/firebase';
import { loadAcademicRecords } from '@/lib/academicClient';
import { isPublishedHomeGrade } from '@/lib/homeOverview';
import { mapInBatches } from '@/lib/lmsStudentGrades';
import { readPersonalImports } from '@/lib/personalImports';
import { loadPersonalTimetable } from '@/lib/timetable/store';

export type Scope = { uid: string | null; schoolId: string; owner: string };
export type Course = { id: string; name: string; credits: number | null };
export type Grade = Course & { semester: string; grade: number };
export type Submission = {
  id: string;
  title: string;
  at: number;
  late: boolean | null;
  score: number | null;
};
export type Report = {
  week: string;
  summary: string;
  submissions: number;
  achievements: number;
  rate: number | null;
};
export type LegacyReport = { week: string; unverified: true };
export type Analytics = {
  courseSourcesIncomplete?: boolean;
  grades: Grade[] | null;
  courses: Course[] | null;
  submissions: Submission[] | null;
  weekly: Report | LegacyReport | false | null;
};
const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const validId = (value: unknown): value is string =>
  typeof value === 'string' && !!value && !value.includes('/') && value !== '.' && value !== '..';
function requireOwner(scope: Scope, active: () => boolean) {
  const user = getAuth()?.currentUser;
  if (
    !validId(scope.schoolId) ||
    !validId(scope.uid) ||
    !user ||
    user.uid !== scope.uid ||
    user.isAnonymous ||
    !active()
  )
    throw new Error('帳號或學校已變更');
  return scope.uid;
}
function personalCollection(scope: Scope, name: string, active: () => boolean) {
  return collection(getDb(), 'users', requireOwner(scope, active), 'schools', scope.schoolId, name);
}
function instant(value: unknown) {
  if (value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function')
    value = value.toDate();
  return value instanceof Date || typeof value === 'string' || typeof value === 'number'
    ? parseTaipeiInstant(value)
    : null;
}
export function semesters(now: Date) {
  let year = rocSchoolYear(now);
  let term = currentSemesterStartUtc(now).getUTCMonth() === 7 ? 1 : 2;
  return Array.from({ length: 4 }, () => {
    const current = `${year}-${term}`;
    if (term === 1) {
      year--;
      term = 2;
    } else term = 1;
    return current;
  });
}
export function reportKeys(now: Date) {
  const monday = new Date(now.getTime() + 8 * 3600000);
  monday.setUTCHours(0, 0, 0, 0);
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  const day = 86400000;
  const thursday = new Date(+monday + 3 * day);
  const year = thursday.getUTCFullYear();
  const week = Math.ceil(((+thursday - Date.UTC(year, 0, 1)) / day + 1) / 7);
  return [
    `${monday.toISOString().slice(0, 10)}_${new Date(+monday + 6 * day).toISOString().slice(0, 10)}`,
    `${year}-W${String(week).padStart(2, '0')}`,
  ];
}
function gradeRecord(id: string, row: Record<string, unknown>, scope: Scope): Grade {
  if (
    (row.schoolId !== undefined && row.schoolId !== scope.schoolId) ||
    (row.uid !== undefined && row.uid !== scope.uid) ||
    !validId(id) ||
    typeof row.courseName !== 'string' ||
    !row.courseName.trim() ||
    typeof row.semester !== 'string' ||
    !/^\d{2,4}-[12]$/.test(row.semester) ||
    !finite(row.grade) ||
    row.grade < 0 ||
    row.grade > 100 ||
    (row.credits != null && (!finite(row.credits) || row.credits < 0))
  )
    throw new Error('個人成績格式不完整');
  return {
    id,
    name: row.courseName,
    semester: row.semester,
    credits: finite(row.credits) ? row.credits : null,
    grade: row.grade,
  };
}
export async function loadGrades(scope: Scope, active: () => boolean) {
  const rows = await getDocsFromServer(
    query(personalCollection(scope, 'grades', active), orderBy('semester', 'desc'), limit(30)),
  );
  requireOwner(scope, active);
  return rows.docs.map((d) => gradeRecord(d.id, d.data(), scope));
}
async function loadReport(
  scope: Scope,
  active: () => boolean,
  now: Date,
): Promise<Report | LegacyReport | false> {
  const refs = personalCollection(scope, 'weeklyReports', active);
  for (const key of reportKeys(now)) {
    const snap = await getDocFromServer(doc(refs, key));
    requireOwner(scope, active);
    if (!snap.exists()) continue;
    const row = snap.data();
    const stats = row.stats;
    if (row.schoolId !== undefined && row.schoolId !== scope.schoolId)
      throw new Error('週報學校不符');
    if (row.schoolScopeVersion !== 1) return { week: key, unverified: true };
    if (
      row.schoolId !== scope.schoolId ||
      row.weekId !== key ||
      typeof row.summary !== 'string' ||
      !stats ||
      !Number.isSafeInteger(stats.totalSubmissions) ||
      stats.totalSubmissions < 0 ||
      !Number.isSafeInteger(stats.newAchievements) ||
      stats.newAchievements < 0 ||
      (stats.onTimeRate !== null &&
        (!finite(stats.onTimeRate) || stats.onTimeRate < 0 || stats.onTimeRate > 100))
    )
      throw new Error('週報格式不完整');
    return {
      week: key,
      summary: row.summary,
      submissions: stats.totalSubmissions,
      achievements: stats.newAchievements,
      rate: stats.totalSubmissions ? stats.onTimeRate : null,
    };
  }
  return false;
}
async function loadCourses(scope: Scope, now: Date) {
  const table = await loadPersonalTimetable(scope.uid, scope.schoolId, scope.owner);
  const term = semesters(now)[0];
  const result = new Map<string, Course>();
  const current =
    !table.meta.year ||
    !table.meta.semester ||
    `${table.meta.year}-${table.meta.semester}` === term;
  if (current)
    for (const c of table.courses) {
      if (!result.has(c.name)) result.set(c.name, { id: c.id, name: c.name, credits: null });
    }
  for (const row of readPersonalImports(scope)) {
    if (
      row.kind !== 'timetable' ||
      row.schoolId !== scope.schoolId ||
      `${row.academicYear}-${row.semester}` !== term
    )
      continue;
    const key = row.courseCode || row.title;
    const same = result.get(row.title);
    if (same?.credits === null) result.delete(row.title);
    if (!result.has(key))
      result.set(key, {
        id: same?.id || `import:${row.id}`,
        name: row.title,
        credits: finite(row.credits) ? row.credits : null,
      });
  }
  return [...result.values()];
}
async function officialCourses(scope: Scope, active: () => boolean, now: Date): Promise<Course[]> {
  if (scope.schoolId !== 'pu' || !scope.uid) return [];
  const snapshot = await loadAcademicRecords(
    'courses',
    requireOwner(scope, active),
    scope.schoolId,
  );
  requireOwner(scope, active);
  if (snapshot.ownerUid !== scope.uid || snapshot.schoolId !== scope.schoolId)
    throw new Error('無法核對校務課表範圍');
  const term = semesters(now)[0].replace('-', '');
  const courses = new Map<string, Course>();
  for (const row of snapshot.records.courses) {
    const sourceTerm = row.semester || snapshot.records.semester;
    if (!sourceTerm) throw new Error('校務課表缺少學期');
    if (sourceTerm.replace('-', '') !== term) continue;
    const id = 'school:' + encodeURIComponent(row.code || row.id);
    if (!courses.has(id)) courses.set(id, { id, name: row.name, credits: row.credits });
  }
  return [...courses.values()];
}
function mergeCourses(personal: Course[] | null, official: Course[] | null) {
  if (!personal && !official) return null;
  const rows = [...(personal || [])];
  const matched = new Set<string>();
  for (const course of official || []) {
    const i = rows.findIndex(
      (row) =>
        !matched.has(row.id) &&
        row.name === course.name &&
        (row.credits === null || row.credits === course.credits),
    );
    if (i < 0) rows.push(course);
    else rows[i] = { ...rows[i], credits: course.credits };
    matched.add(i < 0 ? course.id : rows[i].id);
  }
  return rows;
}
async function loadSubmissions(scope: Scope, active: () => boolean) {
  const uid = requireOwner(scope, active);
  const db = getDb();
  const memberships = await getDocsFromServer(
    query(collection(db, 'users', uid, 'groups'), limit(101)),
  );
  if (memberships.size > 100) throw new Error('課程清單尚未完整讀取');
  const groups = memberships.docs.filter((m) => {
    const row = m.data();
    return (
      row.type === 'course' &&
      row.status === 'active' &&
      !['owner', 'instructor', 'moderator'].includes(row.role) &&
      (!row.schoolId || row.schoolId === scope.schoolId) &&
      (!row.groupId || row.groupId === m.id)
    );
  });
  const results = await mapInBatches(groups, 3, async (member) => {
    requireOwner(scope, active);
    const group = doc(db, 'groups', member.id);
    const checked = await getDocFromServer(group);
    if (!checked.exists() || !checked.data().schoolId) throw new Error('課程所屬學校未確認');
    if (checked.data().schoolId !== scope.schoolId) return [];
    const assignments = await getDocsFromServer(
      query(collection(group, 'assignments'), limit(101)),
    );
    if (assignments.size > 100) throw new Error('作業清單尚未完整讀取');
    const published = assignments.docs.filter((a) => {
      const r = a.data();
      return r.published !== false && r.status !== 'draft' && !['quiz', 'exam'].includes(r.type);
    });
    return (
      await mapInBatches(published, 5, async (assignment) => {
        requireOwner(scope, active);
        const snapshot = await getDocFromServer(doc(assignment.ref, 'submissions', uid));
        if (!snapshot.exists()) return [];
        const row = snapshot.data();
        const a = assignment.data();
        if ([row.uid, row.userId, row.studentId].some((id) => id !== undefined && id !== uid))
          throw new Error('繳交者未確認');
        if (row.submittedAt == null) return [];
        const at = instant(row.submittedAt);
        if (at === null) throw new Error('繳交時間未確認');
        const due = instant(a.dueAt);
        return [
          {
            id: `${member.id}/${assignment.id}`,
            title: typeof a.title === 'string' ? a.title : '作業',
            at,
            late: typeof row.isLate === 'boolean' ? row.isLate : due === null ? null : at > due,
            score: isPublishedHomeGrade(row) && finite(row.gradeScore) ? row.gradeScore : null,
          },
        ];
      })
    ).flat();
  });
  requireOwner(scope, active);
  return results
    .flat()
    .sort((a, b) => b.at - a.at)
    .slice(0, 50);
}
export async function loadAnalytics(
  scope: Scope,
  active: () => boolean,
  now = new Date(),
): Promise<Analytics> {
  const [grades, personal, official, submissions, weekly] = await Promise.all([
    loadGrades(scope, active).catch(() => null),
    loadCourses(scope, now).catch(() => null),
    officialCourses(scope, active, now).catch(() => null),
    loadSubmissions(scope, active).catch(() => null),
    loadReport(scope, active, now).catch(() => null),
  ]);
  return {
    grades,
    courses: mergeCourses(personal, official),
    submissions,
    weekly,
    ...(personal === null || official === null ? { courseSourcesIncomplete: true } : {}),
  };
}
export type SaveResult =
  | { kind: 'conflict'; existing: Grade }
  | { kind: 'confirmed' | 'unconfirmed' | 'mismatch' | 'failed' };
function sameGrade(a: Grade, b: Grade) {
  return (
    a.id === b.id &&
    a.semester === b.semester &&
    a.grade === b.grade &&
    a.credits === b.credits &&
    a.name === b.name
  );
}
export async function verifyGrade(
  scope: Scope,
  wanted: Grade,
  active: () => boolean,
): Promise<SaveResult> {
  try {
    const ref = doc(personalCollection(scope, 'grades', active), wanted.id);
    const snap = await getDocFromServer(ref);
    requireOwner(scope, active);
    if (!snap.exists() || !sameGrade(gradeRecord(snap.id, snap.data(), scope), wanted))
      return { kind: 'mismatch' };
    const visible = await loadGrades(scope, active);
    return { kind: visible.some((g) => sameGrade(g, wanted)) ? 'confirmed' : 'mismatch' };
  } catch {
    return { kind: 'unconfirmed' };
  }
}
export async function saveGrade(
  scope: Scope,
  wanted: Grade,
  previous: Grade | undefined,
  active: () => boolean,
): Promise<SaveResult> {
  const fields = {
    courseName: wanted.name,
    credits: wanted.credits,
    semester: wanted.semester,
    grade: wanted.grade,
    schoolId: scope.schoolId,
  };
  try {
    gradeRecord(wanted.id, fields, scope);
    const ref = doc(personalCollection(scope, 'grades', active), wanted.id);
    const result = await runTransaction(getDb(), async (tx) => {
      const snap = await tx.get(ref);
      requireOwner(scope, active);
      if (snap.exists()) {
        const existing = gradeRecord(snap.id, snap.data(), scope);
        if (sameGrade(existing, wanted)) return null;
        if (!previous || !sameGrade(existing, previous)) return existing;
      } else if (previous) throw new Error('這筆成績已移除');
      tx.set(ref, { ...fields, updatedAt: serverTimestamp() }, { merge: true });
      return null;
    });
    if (result) return { kind: 'conflict', existing: result };
  } catch (error) {
    const code = (error as { code?: string })?.code;
    return {
      kind: ['unavailable', 'deadline-exceeded', 'unknown'].includes(code || '')
        ? 'unconfirmed'
        : 'failed',
    };
  }
  return verifyGrade(scope, wanted, active);
}
