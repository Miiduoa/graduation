import { collection, getDocsFromServer, query, where, limit } from 'firebase/firestore';
import { getDb } from '@/lib/firebase';
import { fetchSchoolDirectoryProfiles } from '@/lib/community/firestore';
import { authorizeTeacherCourse, TeacherCourseError, type TeacherScope } from '@/lib/teacherCourse';
import { isTeacherOverviewId } from '@/lib/teacherOverview';
import { parseAssignmentFocusId } from '@/components/teaching/assignmentDeepLink';

export type ListKind = 'members' | 'quizzes';
export type CourseListRow = {
  id: string;
  name: string;
  status: string;
  dueAt?: string;
  assignmentId?: string | null;
};

const roleLabels = new Map([['owner', '課程擁有者'], ['instructor', '授課教師'],
  ['admin', '管理員'], ['moderator', '協同管理員']]);
const maxRows = 100;

function dateValue(value: unknown): string | undefined {
  const date = typeof value === 'string' ? new Date(value)
    : value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function' ? value.toDate() : null;
  return date instanceof Date && Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

export async function readCourseList(scope: TeacherScope, kind: ListKind, current: () => boolean) {
  const course = await authorizeTeacherCourse(scope, current);
  const ref = collection(getDb(), 'groups', scope.courseId, kind);
  const source = kind === 'members' ? query(ref, where('role', 'in', [...roleLabels.keys()]), limit(maxRows + 1))
    : query(ref, limit(maxRows + 1));
  const results = await getDocsFromServer(source);
  if (!current()) throw new TeacherCourseError('授課權限已變更。');
  const docs = results.docs.slice(0, maxRows);
  const rows: CourseListRow[] = [];
  if (kind === 'members') {
    const staff = docs.filter(entry => {
      const data = entry.data();
      return isTeacherOverviewId(entry.id) && data.status === 'active' && roleLabels.has(data.role) &&
        (data.uid === undefined || data.uid === entry.id) && (data.userId === undefined || data.userId === entry.id);
    });
    const profiles = await fetchSchoolDirectoryProfiles(scope.schoolId, staff.map(entry => entry.id));
    const names = new Map(profiles.map(profile => [profile.uid, profile.displayName]));
    for (const entry of staff) rows.push({
      id: entry.id,
      name: names.get(entry.id) || '未提供姓名',
      status: roleLabels.get(entry.data().role)!,
    });
  } else {
    for (const entry of docs) {
      const quiz = entry.data();
      if (!isTeacherOverviewId(entry.id) || (quiz.groupId !== undefined && quiz.groupId !== scope.courseId)) continue;
      const published = quiz.status !== 'draft' && quiz.published !== false;
      const linkedId = parseAssignmentFocusId(quiz.assignmentId);
      rows.push({
        id: entry.id,
        name: typeof quiz.title === 'string' && quiz.title.trim() ? quiz.title.trim() : '未命名測驗',
        status: quiz.status === 'draft' ? '草稿' : quiz.published === false ? '未發布' : quiz.type === 'exam' ? '考試' : '測驗',
        dueAt: dateValue(quiz.dueAt),
        assignmentId: published && linkedId === quiz.assignmentId ? linkedId : null,
      });
    }
    rows.sort((a, b) => (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999'));
  }
  const verified = await authorizeTeacherCourse(scope, current);
  if (verified.role !== course.role) throw new TeacherCourseError('授課權限已變更。');
  return { course: verified, rows, partial: results.docs.length > maxRows };
}
