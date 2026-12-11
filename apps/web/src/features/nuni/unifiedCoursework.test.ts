import { describe, expect, it } from 'vitest';
import type { NuniStudyTask } from '@campus/shared/src/nuniStudyAgenda';
import type { TronClassCourseSummary, TronClassHomeworkItem, TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import { classroomCourses, classroomCourseInDirectory, classroomTasks, groupClassroomTasks, manualClassroomSearch, sortClassroomTasks } from './unifiedCoursework';

const now = Date.parse('2026-12-11T08:00:00+08:00');
const school = (id: number, role?: TronClassCourseSummary['courseRole']): TronClassCourseSummary => ({
  id, name: '資料庫系統', code: `DB${id}`, teachers: [], semester: '115-1', status: 'ongoing',
  href: `https://tronclass.pu.edu.tw/course/${id}/content`, ...(role ? { courseRole: role } : {}),
});
const homework = (id: number, courseId: number, submitted: boolean | null): TronClassHomeworkItem => ({
  id, courseId, courseName: '資料庫系統', title: `作業 ${id}`, submitted,
  deadline: '2026-12-10T12:00:00+08:00', deadlineLabel: '', description: '', href: '',
});
const snapshot = (courses: TronClassCourseSummary[], work: TronClassHomeworkItem[]): TronClassSnapshot => ({
  revision: 'a'.repeat(32), fetchedAt: new Date(now).toISOString(), courses, homework: work,
  announcements: [], materials: [], errors: [], partial: false,
});
const nuniTask: NuniStudyTask = { id: '1', kind: 'assignment', courseId: '1', courseTitle: '平台課程', title: '平台作業',
  dueAt: '2026-12-12T12:00:00+08:00', state: 'open', submittedAt: null, feedback: null, reviewedAt: null };

describe('one classroom directory', () => {
  it('deduplicates source keys without merging courses that only share a name or ID', () => {
    const local = { id: '1', title: '資料庫系統', state: 'active' as const, memberRole: 'student' as const };
    const result = classroomCourses([local, local], [school(1, 'student'), school(1, 'student'), school(2, 'student')]);
    expect(result.map(item => item.key)).toEqual(['nuni:1', 'school:pu:1', 'school:pu:2']);
  });
  it('keeps unconfirmed roles out of both teacher and student filters', () => {
    const result = classroomCourses([], [school(1), school(2, 'student'), school(3, 'teacher')]);
    expect(result.filter(item => classroomCourseInDirectory(item, 'all'))).toHaveLength(3);
    expect(result.filter(item => classroomCourseInDirectory(item, 'teaching')).map(item => item.key)).toEqual(['school:pu:3']);
    expect(result.filter(item => classroomCourseInDirectory(item, 'studying')).map(item => item.key)).toEqual(['school:pu:2']);
  });
  it('uses the same search for course names and source-provided school codes', () => {
    const result = classroomCourses([], [school(41, 'student')]);
    expect(manualClassroomSearch(result, 'ｄｂ４１')).toEqual(result);
    expect(manualClassroomSearch(result, '資料庫')).toEqual(result);
    expect(manualClassroomSearch(result, 'DB42')).toEqual([]);
  });
});

describe('one coursework agenda', () => {
  it('uses confirmed student membership and never turns teacher or unknown work into student tasks', () => {
    const data = snapshot([school(1, 'student'), school(2, 'teacher'), school(3)], [homework(1, 1, false), homework(1, 2, false), homework(1, 3, false), homework(1, 999, false)]);
    expect(classroomTasks([], data).map(item => item.key)).toEqual(['school:pu:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:1:homework:1']);
  });
  it('deduplicates within a source while retaining independent nuni and school task identities', () => {
    const work = homework(1, 1, false);
    const tasks = classroomTasks([nuniTask, nuniTask], snapshot([school(1, 'student')], [work, work]));
    expect(tasks.map(item => item.key)).toEqual(['nuni:1:assignment:1', 'school:pu:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:1:homework:1']);
    expect(tasks[1].task).toBe(work);
  });
  it('preserves unknown and submitted-without-receipt states, without treating deadlines as closure', () => {
    const data = snapshot([school(1, 'student')], [homework(1, 1, false), homework(2, 1, null), homework(3, 1, true)]);
    const tasks = classroomTasks([], data);
    const groups = groupClassroomTasks(tasks, now);
    expect(groups.pending.map(item => item.task.id)).toEqual([1]);
    expect(groups.overdue.map(item => item.task.id)).toEqual([1]);
    expect(groups.submitted.map(item => item.task.id)).toEqual([3]);
    expect(groups.closed).toEqual([]);
    expect(groups.all.map(item => item.task.id)).toEqual([1, 2, 3]);
    expect(tasks.every(item => !('submittedAt' in item.task))).toBe(true);
  });
  it('sorts pending tasks from both sources together by deadline', () => {
    const tasks = classroomTasks([nuniTask], snapshot([school(1, 'student')], [homework(1, 1, false)]));
    expect(sortClassroomTasks(tasks, now).map(item => item.source)).toEqual(['school', 'nuni']);
  });
});
