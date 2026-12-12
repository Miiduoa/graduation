'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { buildCampusClassroomMapHref } from '@campus/shared/src/campusClassroomLookup';
import {
  formatClock,
  formatTodoDueLine,
  formatUpcomingDueLine,
  isSameTaipeiDay,
} from '@campus/shared/src/pickNextAction';
import { TODAY_COPY } from '@campus/shared/src/pickNextAction';
import { assignmentHref, assignmentSubmitHref, courseWeekHref } from '@/lib/todayScreen';
import { TODAY_SOURCE_LABELS, type TodayFocus } from './todayTimeline';
import { useFirstAppearance } from './useFirstAppearance';
import styles from './StudentToday.module.css';

const forward = ['nav-forward'];

/** The greeting fades in once, when the client clock first knows it. */
export function TodayGreeting({ text }: { text: string }) {
  const firstAppearance = useFirstAppearance('greeting:' + text);
  return <span className={firstAppearance ? styles.greetingText : undefined}>{text}</span>;
}

/**
 * The one focal point of Today: the next class (time and room) or the nearest
 * due work, with at most two actions. Without a confirmed item it shows one
 * calm line instead, so an unread source never looks like an empty day.
 */
export function TodayHero({
  focus,
  now,
  timetableHref,
  timetableSchoolId,
  showSource = false,
  children,
}: {
  focus: Exclude<TodayFocus, { kind: 'none' }> | null;
  now: Date;
  timetableHref: string;
  timetableSchoolId?: string | null;
  showSource?: boolean;
  /** Status content when there is no confirmed next item. */
  children?: ReactNode;
}) {
  // The card enters once per page session, not on every refresh or return.
  const firstAppearance = useFirstAppearance('hero');
  return (
    <section
      className={
        styles.hero +
        (firstAppearance ? ' ' + styles.enter : '') +
        (focus ? '' : ' ' + styles.heroQuiet) +
        (focus?.kind === 'todo' && focus.overdue ? ' ' + styles.overdue : '') +
        (focus?.kind === 'todo' && !focus.overdue && focus.soon ? ' ' + styles.dueSoon : '')
      }
      aria-labelledby="today-next-title"
      data-testid="next-action"
      data-focus-kind={focus?.kind ?? 'none'}
    >
      <div className={styles.heroHeading}>
        <h2 id="today-next-title" className={styles.heroEyebrow}>
          下一件事
        </h2>
        {focus && (
          <span
            className={
              styles.heroState +
              (focus.kind === 'class' && focus.state === 'ongoing' ? ' ' + styles.current : '')
            }
          >
            {focus.label}
          </span>
        )}
      </div>
      {focus?.kind === 'class' ? (
        <ClassFocus
          focus={focus}
          now={now}
          timetableHref={timetableHref}
          timetableSchoolId={timetableSchoolId}
        />
      ) : focus?.kind === 'todo' ? (
        <TodoFocus focus={focus} now={now} showSource={showSource} />
      ) : (
        <div className={styles.heroStatus}>{children}</div>
      )}
    </section>
  );
}

function ClassFocus({
  focus,
  now,
  timetableHref,
  timetableSchoolId,
}: {
  focus: Extract<TodayFocus, { kind: 'class' }>;
  now: Date;
  timetableHref: string;
  timetableSchoolId?: string | null;
}) {
  const item = focus.item;
  const courseHref = courseWeekHref(item.courseId);
  const mapHref = buildCampusClassroomMapHref({
    schoolId: timetableSchoolId,
    location: item.location,
  });
  const startsYesterday = !isSameTaipeiDay(item.startAt, now.getTime());
  const overnight = !isSameTaipeiDay(item.startAt, item.endAt);
  return (
    <div className={styles.heroBody}>
      <Link
        href={courseHref === '/timetable' ? timetableHref : courseHref}
        className={styles.heroMain}
        transitionTypes={forward}
      >
        <span className={styles.heroTime}>
          <span>
            {startsYesterday ? '昨天 ' : ''}
            {formatClock(item.startAt)}
          </span>
          <small>
            至 {overnight ? (startsYesterday ? '今天 ' : '隔天 ') : ''}
            {formatClock(item.endAt)}
          </small>
        </span>
        <span className={styles.heroTitle}>{item.title}</span>
        <span className={styles.heroMeta}>{item.location || '教室未填'}</span>
        <span className={styles.srOnly}>
          {courseHref === '/timetable' ? TODAY_COPY.viewWeek : TODAY_COPY.viewCourse}
        </span>
      </Link>
      {mapHref && (
        <div className={styles.heroActions}>
          <Link
            className={styles.heroAction}
            href={mapHref}
            aria-label={`找教室：${item.location}`}
          >
            找教室
          </Link>
        </div>
      )}
    </div>
  );
}

function TodoFocus({
  focus,
  now,
  showSource,
}: {
  focus: Extract<TodayFocus, { kind: 'todo' }>;
  now: Date;
  showSource: boolean;
}) {
  const item = focus.item;
  const dueLine =
    !focus.overdue && item.dueAt !== null && !isSameTaipeiDay(item.dueAt, now.getTime())
      ? formatUpcomingDueLine(item)
      : formatTodoDueLine(item, now);
  const detail = assignmentHref(item);
  const planningHref = item.planningHref && item.planningHref !== detail ? item.planningHref : null;
  // A quiz opens its own form. Never generate an assignment submit anchor for it,
  // or promise a late submission when the course hasn't confirmed that option.
  const quiz = item.kind === 'quiz';
  const reviewOnly = focus.overdue && !!item.kind && item.acceptsLate !== true;
  const action = planningHref ?? (quiz || reviewOnly ? detail : assignmentSubmitHref(item));
  const singleLink = !!item.kind && detail === action;
  const label = quiz
    ? '查看測驗'
    : reviewOnly
      ? '查看作業要求'
      : focus.overdue && item.acceptsLate
        ? '前往補交'
        : singleLink
          ? '準備作業'
          : TODAY_COPY.goSubmit;
  return (
    <div className={styles.workFocus}>
      <Link href={detail} className={styles.heroMain} transitionTypes={forward}>
        <span className={styles.rowDeadline}>
          {dueLine}
          <svg
            aria-hidden="true"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M4 12h16M13 5l7 7-7 7" />
          </svg>
        </span>
        <span className={styles.heroMeta}>
          {item.courseName}
          {showSource && item.source ? (
            <span className={styles.sourceLabel}>{TODAY_SOURCE_LABELS[item.source]}</span>
          ) : null}
        </span>
        <span className={styles.heroTitle}>{item.title}</span>
        {singleLink && <span className={styles.heroAction}>{label}</span>}
        {detail !== action && <span className={styles.detailLabel}>查看作業要求</span>}
      </Link>
      {!singleLink && (
        <Link className={styles.heroAction} href={action}>
          {label}
        </Link>
      )}
    </div>
  );
}
