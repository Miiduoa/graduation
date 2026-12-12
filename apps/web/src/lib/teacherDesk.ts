import { collection, getDocsFromServer } from 'firebase/firestore';
import { getAuth, getDb, isFirebaseConfigured } from './firebase';
import { authorizeTeacherCourse } from './teacherCourse';

/**
 * Cross-course reads for the desktop teaching workspace (授課工作台 D03, 批改與成績 D04,
 * 點名 D05). Every destination page re-checks the course role on its own; these lists only
 * decide which courses and assignments are offered.
 */

export type TeachingCourse = { id: string; name: string; role: string };

export type GradingQueueItem = {
  courseId: string;
  courseName: string;
  assignmentId: string;
  title: string;
  /** Submitted work without a published grade. */
  pending: number;
  submitted: number;
  dueAt: string | null;
};

export class TeacherDeskError extends Error {
  constructor(
    message: string,
    readonly code: string = 'unknown',
  ) {
    super(message);
  }
}

const TEACHING_ROLES = ['admin', 'owner', 'instructor', 'moderator'];

function requireTeacher(uid: string) {
  if (!isFirebaseConfigured() || !uid || getAuth()?.currentUser?.uid !== uid) {
    throw new TeacherDeskError('請登入課程教師帳號後再試。', 'unauthenticated');
  }
}

function errorCode(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code.replace(/^firestore\//, '') : 'unknown';
}

function iso(value: unknown): string | null {
  if (!value) return null;
  const stamp = value as { toDate?: () => Date };
  const date = typeof stamp.toDate === 'function' ? stamp.toDate() : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

/** Active courses where this account teaches, in the selected school. */
export async function loadTeachingCourses(
  uid: string,
  schoolId: string,
): Promise<TeachingCourse[]> {
  requireTeacher(uid);
  try {
    const snapshot = await getDocsFromServer(collection(getDb(), 'users', uid, 'groups'));
    requireTeacher(uid);
    return snapshot.docs
      .flatMap((entry): TeachingCourse[] => {
        const row = entry.data();
        if (row.type !== 'course' || row.status !== 'active') return [];
        const role = String(row.role ?? '');
        if (!TEACHING_ROLES.includes(role)) return [];
        if (typeof row.schoolId === 'string' && row.schoolId && row.schoolId !== schoolId)
          return [];
        return [
          {
            id: String(row.groupId ?? entry.id),
            name: typeof row.name === 'string' && row.name.trim() ? row.name : '未命名課程',
            role,
          },
        ];
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
  } catch (error) {
    if (error instanceof TeacherDeskError) throw error;
    throw new TeacherDeskError('無法讀取授課課程。', errorCode(error));
  }
}

/** Published text assignments with submission counts, across the given courses. */
export async function loadGradingQueue(
  uid: string,
  courses: readonly TeachingCourse[],
): Promise<GradingQueueItem[]> {
  requireTeacher(uid);
  const db = getDb();
  try {
    const perCourse = await Promise.all(
      courses.map(async (course) => {
        const assignments = await getDocsFromServer(
          collection(db, 'groups', course.id, 'assignments'),
        );
        const open = assignments.docs.filter((entry) => {
          const row = entry.data();
          return row.published !== false && row.status !== 'draft' && row.type === 'assignment';
        });
        return Promise.all(
          open.map(async (entry): Promise<GradingQueueItem> => {
            const row = entry.data();
            const submissions = await getDocsFromServer(
              collection(db, 'groups', course.id, 'assignments', entry.id, 'submissions'),
            );
            const submitted = submissions.docs.filter(
              (doc) => doc.data().userId === doc.id && Boolean(doc.data().submittedAt),
            );
            return {
              courseId: course.id,
              courseName: course.name,
              assignmentId: entry.id,
              title: typeof row.title === 'string' && row.title.trim() ? row.title : '未命名作業',
              submitted: submitted.length,
              pending: submitted.filter((doc) => doc.data().gradePublished !== true).length,
              dueAt: iso(row.dueAt),
            };
          }),
        );
      }),
    );
    requireTeacher(uid);
    return perCourse
      .flat()
      .sort(
        (a, b) => b.pending - a.pending || (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999'),
      );
  } catch (error) {
    if (error instanceof TeacherDeskError) throw error;
    throw new TeacherDeskError('無法讀取待批改作業。', errorCode(error));
  }
}

/** Student display names of a course roster; missing names stay missing. */
export async function loadCourseStudentNames(courseId: string): Promise<Record<string, string>> {
  try {
    const snapshot = await getDocsFromServer(collection(getDb(), 'groups', courseId, 'members'));
    const names: Record<string, string> = {};
    for (const entry of snapshot.docs) {
      const row = entry.data();
      const uid = String(row.uid ?? entry.id);
      if (typeof row.displayName === 'string' && row.displayName.trim()) {
        names[uid] = row.displayName.trim();
      }
    }
    return names;
  } catch {
    return {};
  }
}

/** 「••••1234」: the last four characters of an identifier. */
export function maskIdentifier(value: string): string {
  const tail = value.slice(-4);
  return tail ? `••••${tail}` : '—';
}

/** Student label for grading rows: roster name, else a masked account id. */
export function studentLabel(uid: string, names: Record<string, string>): string {
  return names[uid] ?? `學生 ${maskIdentifier(uid)}`;
}

/** 「MM/DD HH:mm」 in Asia/Taipei. */
export function taipeiShortDateTime(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  const parts = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('month')}/${get('day')} ${get('hour')}:${get('minute')}`;
}

export function teacherGradingHref(
  input: { courseId?: string; assignmentId?: string; student?: string; tab?: string } = {},
): string {
  const params = new URLSearchParams();
  if (input.courseId) params.set('course', input.courseId);
  if (input.assignmentId) params.set('assignment', input.assignmentId);
  if (input.student) params.set('student', input.student);
  if (input.tab && input.tab !== 'queue') params.set('tab', input.tab);
  const query = params.toString();
  return query ? `/teacher/grading?${query}` : '/teacher/grading';
}

export type RosterRow = { uid: string; name: string | null; role: string; status: string };

const ROSTER_ROLE: Record<string, string> = {
  owner: '課程負責老師',
  admin: '課程負責老師',
  instructor: '任課教師',
  moderator: '共同授課教師',
  member: '學生',
  student: '學生',
};

export function rosterRoleLabel(role: string): string {
  return ROSTER_ROLE[role] ?? '—';
}

export function rosterStatusLabel(status: string): string {
  return status === 'active'
    ? '已加入'
    : status === 'invited' || status === 'pending'
      ? '待加入'
      : '—';
}

/** 課程名冊 (R036D): checked against the teacher role before and after the read. */
export async function loadCourseRoster(
  scope: { uid: string; schoolId: string; courseId: string },
  isCurrent: () => boolean = () => true,
): Promise<{ courseName: string; rows: RosterRow[] }> {
  const course = await authorizeTeacherCourse(scope, isCurrent);
  const snapshot = await getDocsFromServer(
    collection(getDb(), 'groups', scope.courseId, 'members'),
  );
  await authorizeTeacherCourse(scope, isCurrent);
  const rows = snapshot.docs.map((entry) => {
    const row = entry.data();
    return {
      uid: String(row.uid ?? entry.id),
      name:
        typeof row.displayName === 'string' && row.displayName.trim()
          ? row.displayName.trim()
          : null,
      role: String(row.role ?? ''),
      status: String(row.status ?? ''),
    };
  });
  const teacherFirst = (role: string) => (TEACHING_ROLES.includes(role) ? 0 : 1);
  rows.sort(
    (a, b) =>
      teacherFirst(a.role) - teacherFirst(b.role) ||
      (a.name ?? '').localeCompare(b.name ?? '', 'zh-Hant'),
  );
  return { courseName: course.name, rows };
}

export type GradingTab = 'queue' | 'gradebook' | 'published';

export function parseGradingTab(value: string | null): GradingTab {
  return value === 'gradebook' || value === 'published' ? value : 'queue';
}

/** Course-tool hrefs: one course opens directly, several go through the course chooser. */
export function courseToolHref(courses: readonly TeachingCourse[], tool: string) {
  if (courses.length === 1) {
    return `/teacher/course/${encodeURIComponent(courses[0].id)}/${tool}`;
  }
  return `/teacher/content?tool=${encodeURIComponent(tool)}`;
}

/**
 * 開啟點名: the current or next class of a taught course today, else the only taught course,
 * else the attendance course chooser.
 */
export function attendanceStartHref(
  courses: readonly TeachingCourse[],
  classes: readonly {
    id?: string;
    title?: string;
    location?: string;
    courseId?: string;
    startAt: number;
    endAt: number;
  }[],
  now: number,
) {
  const taught = new Set(courses.map((course) => course.id));
  const candidates = classes
    .filter((item) => item.courseId && taught.has(item.courseId) && item.endAt > now)
    .sort((a, b) => a.startAt - b.startAt);
  const target = candidates[0]?.courseId ?? (courses.length === 1 ? courses[0].id : null);
  return target
    ? `/teacher/course/${encodeURIComponent(target)}/attendance`
    : '/teacher/attendance';
}
