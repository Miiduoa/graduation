import Link from 'next/link';
import { buildCampusClassroomMapHref } from '@campus/shared/src/campusClassroomLookup';
import type { NextTimetableDay } from '@campus/shared/src/nextTimetableDay';
import { useId, useState, type CSSProperties } from 'react';
import {
  formatClock,
  isSameTaipeiDay,
  sortTodayClasses,
  TODAY_COPY,
  type TodayClass,
} from '@campus/shared/src/pickNextAction';
import { courseWeekHref, todayClassFromMeeting } from '@/lib/todayScreen';
import { taipeiDayKey } from '@campus/shared/src/taipeiTime';
import { CLASS_STATE_LABELS, type TodayEvent } from './todayTimeline';
import { useFirstAppearance } from './useFirstAppearance';
import styles from './StudentToday.module.css';

type TimetableLinks = { timetableHref: string; timetableSchoolId?: string | null };

const stateLabels = CLASS_STATE_LABELS;
const forward = ['nav-forward'];

function ClassRow({
  item,
  state,
  index,
  startsYesterday,
  weekLabel = TODAY_COPY.viewWeek,
  timetableHref,
  timetableSchoolId,
}: TimetableLinks & {
  item: TodayClass;
  state?: keyof typeof stateLabels;
  weekLabel?: string;
  /** Position for the first-appearance stagger. */
  index?: number;
  startsYesterday?: boolean;
}) {
  const courseHref = courseWeekHref(item.courseId);
  const mapHref = buildCampusClassroomMapHref({
    schoolId: timetableSchoolId,
    location: item.location,
  });
  const overnight = !isSameTaipeiDay(item.startAt, item.endAt);
  // Rows enter once per page session, never again on refresh or return.
  const enter = useFirstAppearance('class:' + item.id) && index !== undefined;
  return (
    <li
      className={styles.classRowWithMap + (enter ? ' ' + styles.enter : '')}
      style={enter ? ({ '--i': index } as CSSProperties) : undefined}
    >
      <Link
        href={courseHref === '/timetable' ? timetableHref : courseHref}
        transitionTypes={forward}
        className={
          styles.row +
          ' ' +
          styles.scheduleRow +
          (state === 'ongoing' ? ' ' + styles.current : state === 'ended' ? ' ' + styles.ended : '')
        }
      >
        <span className={styles.time}>
          <span>
            {startsYesterday ? '昨天 ' : ''}
            {formatClock(item.startAt)}
          </span>
        </span>
        <span className={styles.rowBody}>
          <span className={styles.rowHeading}>
            <span className={styles.rowTitle}>{item.title}</span>
            {state && <span className={styles.classStatus}>{stateLabels[state]}</span>}
          </span>
          <span className={styles.rowMeta}>
            <span>{item.location || '教室未填'}</span>
            {' · '}
            <span>
              至 {overnight ? (startsYesterday ? '今天 ' : '隔天 ') : ''}
              {formatClock(item.endAt)}
            </span>
          </span>
        </span>
        <span className={styles.srOnly}>
          {courseHref === '/timetable' ? weekLabel : TODAY_COPY.viewCourse}
        </span>
      </Link>
      {mapHref && (
        <Link
          className={styles.classroomLink}
          href={mapHref}
          aria-label={`找教室：${item.location}`}
        >
          找教室
        </Link>
      )}
    </li>
  );
}

export function NextDayClasses({ day, ...links }: TimetableLinks & { day: NextTimetableDay }) {
  const headingId = useId();
  const firstMeetings = day.entries.filter((entry) => entry.startAt === day.entries[0].startAt);
  return (
    <section className={styles.nextDay} aria-labelledby={headingId}>
      <div className={styles.sectionHeading}>
        <h2 id={headingId} className={styles.sectionTitle}>
          <time dateTime={day.date}>{day.dayLabel}</time>的第一堂課
        </h2>
        <Link className={styles.sectionLink} href={links.timetableHref}>
          {TODAY_COPY.viewFullTimetable}
        </Link>
      </div>
      <ul className={styles.list}>
        {firstMeetings.map((entry) => {
          const item = todayClassFromMeeting(entry);
          return (
            <ClassRow
              key={item.id}
              item={item}
              weekLabel={TODAY_COPY.viewFullTimetable}
              state={entry.conflict ? 'conflict' : undefined}
              {...links}
            />
          );
        })}
      </ul>
    </section>
  );
}

function CalendarRow({ item, now }: { item: TodayEvent; now: Date }) {
  const clock = (instant: number) =>
    isSameTaipeiDay(instant, now.getTime())
      ? formatClock(instant)
      : `${taipeiDayKey(instant)} ${formatClock(instant)}`;
  const ongoing = item.startAt <= now.getTime();
  const meta = [item.location, item.allDay ? '' : '至 ' + clock(item.endAt)].filter(Boolean);
  return (
    <li>
      <Link
        href={item.href}
        className={`${styles.row} ${styles.scheduleRow}`}
        transitionTypes={forward}
      >
        <span className={styles.time}>{item.allDay ? '全天' : clock(item.startAt)}</span>
        <span className={styles.rowBody}>
          <span className={styles.rowHeading}>
            <span className={styles.rowTitle}>{item.title}</span>
            <span className={styles.eventStatus}>{ongoing ? '進行中' : '已加入'}</span>
          </span>
          {meta.length > 0 && <span className={styles.rowMeta}>{meta.join(' · ')}</span>}
        </span>
        <span className={styles.srOnly}>查看行程</span>
      </Link>
    </li>
  );
}

export function TodayClassRows({
  classes,
  events = [],
  hiddenId,
  now,
  ...links
}: TimetableLinks & {
  classes: TodayClass[];
  events?: TodayEvent[];
  /** A class shown elsewhere (the 「下一件事」 card); states still count it. */
  hiddenId?: string;
  now: Date;
}) {
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const lessons = hiddenId ? classes.filter((item) => item.id !== hiddenId) : classes;
  const rows = events.length
    ? sortTodayClasses<TodayClass | TodayEvent>([...lessons, ...events], now)
    : lessons;
  const visible = expanded ? rows : rows.slice(0, 4);
  const nextClass = classes.find((item) => item.endAt > now.getTime());

  return (
    <>
      <ul className={styles.list} id={listId}>
        {visible.map((item, index) => {
          if ('allDay' in item)
            return <CalendarRow key={'event:' + item.id} item={item} now={now} />;
          const state =
            item.endAt <= now.getTime()
              ? 'ended'
              : item.startAt <= now.getTime()
                ? 'ongoing'
                : item === nextClass
                  ? 'next'
                  : undefined;
          return (
            <ClassRow
              key={'class:' + item.id}
              item={item}
              state={state}
              index={index}
              startsYesterday={!isSameTaipeiDay(item.startAt, now.getTime())}
              {...links}
            />
          );
        })}
      </ul>
      {rows.length > 4 && (
        <button
          type="button"
          className={styles.more}
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => setExpanded(!expanded)}
        >
          {events.length
            ? expanded
              ? '收起行程'
              : `再看 ${rows.length - visible.length} 筆安排`
            : expanded
              ? '收起課程'
              : `再看 ${rows.length - visible.length} 堂課`}
        </button>
      )}
    </>
  );
}
