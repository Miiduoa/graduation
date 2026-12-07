'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { createCourseAccess } from '@campus/shared/src/courseAccessClient';
import { formatClock, type TodayClass, type TodayTodo } from '@campus/shared/src/pickNextAction';
import { pickTodayPriority } from '@campus/shared/src/todayPriority';
import { browserRequest } from '@/features/nuni/Session';
import { buildCampusNavigationSearch, campusServiceHref } from '@/lib/campusNavigationLinks';
import {
  COURSE_WORK_OPEN_ASSIGNMENT, COURSE_WORK_OPEN_QUIZ, isCourseWorkPath, parseCourseWorkHash,
} from '@/lib/courseWorkLanding';
import styles from './StudentToday.module.css';

export type ReminderSession = { accountId: string; context: string };

function timetableSource(scopeKey: string | undefined, schoolId: string, session?: ReminderSession) {
  if (!scopeKey) return null;
  try {
    const scope: unknown = JSON.parse(scopeKey);
    if (!Array.isArray(scope) || scope[1] !== schoolId) return null;
    const [owner, , uid] = scope;
    if (session && owner === `platform:${session.accountId}`) return 'platform';
    if (!session && typeof uid === 'string' && uid && owner === `school:${uid}`) return 'school';
  } catch { /* The record has no usable account scope. */ }
  return null;
}

/** Validate the real work anchor before adding the selected campus to the link. */
function workLabel(todo: TodayTodo, coursePath: string) {
  if (!todo.href || !todo.courseId) return null;
  const path = coursePath + encodeURIComponent(todo.courseId);
  if (!isCourseWorkPath(path) || !todo.href.startsWith(path + '#')) return null;
  const work = parseCourseWorkHash(todo.href.slice(path.length));
  if (!work || work.kind === 'material' || todo.id !== todo.courseId + ':' + work.id) return null;
  return work.kind === 'quiz' ? COURSE_WORK_OPEN_QUIZ : COURSE_WORK_OPEN_ASSIGNMENT;
}

function ReviewedStudentWork({ context, schoolId, workspaceId, todo, children }: {
  context: string; schoolId: string; workspaceId: string; todo: TodayTodo; children: ReactNode;
}) {
  const [verified, setVerified] = useState<TodayTodo | null>(null);
  useEffect(() => {
    let current = true;
    const access = createCourseAccess((path, input) => browserRequest(path, context, input));
    void access.workspace(workspaceId, schoolId).then(receipt => {
      if (current && receipt.status === 'reviewed' && receipt.memberRole === 'student') setVerified(todo);
    }).catch(() => { /* An unverified workspace cannot supply a campus reminder. */ });
    return () => { current = false; };
  }, [context, schoolId, workspaceId, todo]);
  return verified === todo ? children : null;
}

/**
 * 「nuni 提醒」: a deadline that falls during a class. Rendered twice by Today,
 * and only one of the two ever shows:
 * - `placement="section"` (default) stands below the 「下一件事」 card and
 *   qualifies it (e.g. the card shows the class);
 * - `placement="hero"` is a one-sentence note inside the card when the card
 *   already shows the same to-do (`heroTodoId`), so the work is not listed twice.
 */
export function TodayDeadlineReminder({
  classes, todos, now, scopeKey, schoolId, search, leavingTodoIds, platformSession,
  placement = 'section', heroTodoId,
}: {
  classes: readonly TodayClass[];
  todos: readonly TodayTodo[];
  now: Date;
  scopeKey?: string;
  schoolId?: string | null;
  search: string;
  leavingTodoIds?: readonly string[];
  platformSession?: ReminderSession;
  placement?: 'section' | 'hero';
  /** The to-do the 「下一件事」 card shows, if any. */
  heroTodoId?: string;
}) {
  if (!schoolId || schoolId === 'personal' || schoolId === 'all') return null;
  const source = timetableSource(scopeKey, schoolId, platformSession);
  const params = new URLSearchParams(search);
  const campuses = [...params.getAll('campus'), ...params.getAll('schoolId')];
  if (!source || !campuses.length || campuses.some(id => id !== schoolId)) return null;
  const coursePath = source === 'school' ? '/course/' : '/classroom/course/';
  const eligible = todos.filter(todo =>
    todo.href?.startsWith(coursePath) && (source !== 'school' || todo.schoolId === schoolId) &&
    !leavingTodoIds?.includes(todo.id) && workLabel(todo, coursePath) !== null,
  );
  const priority = pickTodayPriority(classes, eligible, now);
  if (priority?.kind !== 'deadline-during-class') return null;
  const { todo, course } = priority;
  const label = workLabel(todo, coursePath);
  if (!label || !todo.href || !todo.courseId || todo.dueAt === null) return null;
  const sameAsHero = heroTodoId === todo.id;
  if ((placement === 'hero') !== sameAsHero) return null;
  const period = formatClock(course.startAt) + '–' + formatClock(course.endAt);
  // The card already names the work, its course, deadline and the way to it;
  // the note adds only what the card cannot: the class it collides with.
  const content = placement === 'hero' ? (
    <p className={styles.heroNote} data-testid="today-priority-reminder">
      <span className={styles.reminderKind}>nuni 提醒</span>
      <span>
        {`截止時間在「${course.title}」上課期間（`}
        <span className={styles.nowrap}>{period}</span>
        {'），'}
        {now.getTime() < course.startAt ? '可以趁上課前處理。' : '課已開始，可先查看繳交狀態。'}
      </span>
    </p>
  ) : (
    <section className={styles.reminder} aria-labelledby="today-priority-title" data-testid="today-priority-reminder">
      <h2 id="today-priority-title" className={styles.reminderKind}>nuni 提醒</h2>
      <p className={styles.reminderTitle}>{priority.title}</p>
      <p className={styles.reminderReason}>{priority.reason}</p>
      <Link className={styles.reminderLink} href={campusServiceHref(todo.href, buildCampusNavigationSearch(params))}
        aria-label={label + '：' + todo.title + '，' + todo.courseName + '，' + formatClock(todo.dueAt) + ' 截止'}>
        {label}
      </Link>
    </section>
  );
  return source === 'platform' && platformSession ? (
    <ReviewedStudentWork key={JSON.stringify([scopeKey, platformSession.context, todo.id])}
      context={platformSession.context} schoolId={schoolId} workspaceId={todo.courseId} todo={todo}>
      {content}
    </ReviewedStudentWork>
  ) : content;
}
