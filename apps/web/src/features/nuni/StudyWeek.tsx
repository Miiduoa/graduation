'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { buildPersonalToday, type PersonalImportRecord } from '@campus/shared';
import { currentTimetableTermKey } from '@campus/shared/src/todayPriority';
import { taipeiDayKey } from '@campus/shared/src/taipeiTime';
import { usePersonalTodayRecords } from '@/lib/usePersonalTodayRecords';
import {
  readTodayAgentFollowups,
  subscribeTodayAgentFollowups,
  type TodayAgentFollowupEntry,
} from '@/lib/todayAgentFollowups';
import type { StudyWorkloadScope } from './studyWorkloadClient';
import styles from './StudyWeek.module.css';

const DAY = 86400000;
const weekdays = ['週一', '週二', '週三', '週四', '週五', '週六', '週日'];
const fields = ['title', 'date', 'startTime', 'endTime', 'endDate', 'allDay', 'location'] as const;
const dateLabel = (date: string) => `${Number(date.slice(5, 7))} 月 ${Number(date.slice(8))} 日`;
function duration(minutes: number) {
  if (minutes < 60) return `${minutes} 分鐘`;
  return Math.floor(minutes / 60) + ' 小時' + (minutes % 60 ? ` ${minutes % 60} 分鐘` : '');
}

// The local calendar is the source of displayed times. A preview, tracking entry alone,
// deleted event, or event edited since confirmation cannot count as scheduled study.
export function scheduledStudy(
  records: readonly PersonalImportRecord[],
  proofs: TodayAgentFollowupEntry[],
  schoolId: string,
) {
  const tracked = new Map(proofs.map(({ card }) => [card.mutationId, card]));
  return records
    .flatMap((row) => {
      const card = tracked.get(row.id);
      if (
        !card ||
        card.schoolId !== schoolId ||
        row.schoolId !== schoolId ||
        row.kind !== 'events' ||
        row.batchId !== row.id ||
        row.allDay ||
        !row.date ||
        !row.startTime ||
        !row.endTime ||
        fields.some((key) => row[key] !== card.args[key])
      )
        return [];
      const start = Date.parse(`${row.date}T${row.startTime}:00+08:00`);
      const end = Date.parse(`${row.endDate || row.date}T${row.endTime}:00+08:00`);
      if (!(end > start)) return [];
      return [
        {
          id: row.id,
          date: row.date,
          title: row.title,
          start,
          end,
          time: row.startTime,
          minutes: (end - start) / 60000,
        },
      ];
    })
    .sort((a, b) => a.start - b.start);
}

export function StudyWeek({ scope, now }: { scope: StudyWorkloadScope; now: number }) {
  const data = usePersonalTodayRecords();
  const [offset, setOffset] = useState(0);
  const [all, setAll] = useState(false);
  const [, setRevision] = useState(0);
  const owner = 'platform:' + scope.accountId;
  const schoolId = scope.schoolId;
  useEffect(() => {
    const update = () => setRevision((value) => value + 1);
    const unsubscribe = subscribeTodayAgentFollowups({ owner, schoolId }, update);
    window.addEventListener('storage', update);
    return () => {
      unsubscribe();
      window.removeEventListener('storage', update);
    };
  }, [owner, schoolId]);
  const current =
    data.context.scope.owner === owner &&
    data.schoolId === schoolId &&
    data.context.canPrepareSchoolDraft &&
    data.imported.ready;
  function readSchedule() {
    if (!current) return null;
    try {
      return scheduledStudy(
        data.imported.records,
        readTodayAgentFollowups({ owner, schoolId }),
        schoolId,
      );
    } catch {
      return null;
    }
  }
  const sessions = readSchedule();
  const today = taipeiDayKey(now);
  if (!today || !data.loaded) return <p role="status">正在讀取讀書計畫…</p>;
  if (!current || data.error || !sessions)
    return (
      <p role="alert">
        無法核對這個校園的讀書計畫。{' '}
        <button
          type="button"
          onClick={() => {
            data.retry();
            setRevision((value) => value + 1);
          }}
        >
          重新讀取
        </button>
      </p>
    );
  const local = Date.parse(today + 'T00:00:00Z');
  const monday = local + (offset * 7 - ((new Date(local).getUTCDay() + 6) % 7)) * DAY;
  const dates = weekdays.map((_, i) => new Date(monday + i * DAY).toISOString().slice(0, 10));
  const classes = [...data.imported.records, ...(data.manual ?? [])].filter(
    (row) => row.kind === 'timetable' && row.schoolId === schoolId,
  );
  const shown = sessions.filter((item) => all || dates.includes(item.date));
  const total = shown.reduce((sum, item) => sum + item.minutes, 0);
  const campus = encodeURIComponent(schoolId);
  const week = offset === 0 ? '本週' : '這週';
  return (
    <section className={styles.plan} aria-label="讀書計畫">
      <header>
        <h3>讀書計畫</h3>
        <div className={styles.switcher}>
          <button
            type="button"
            aria-pressed={!all && offset === 0}
            onClick={() => {
              setAll(false);
              setOffset(0);
            }}
          >
            本週
          </button>
          <button type="button" aria-pressed={all} onClick={() => setAll(true)}>
            全部
          </button>
        </div>
      </header>
      {!all && (
        <nav aria-label="切換週次">
          <button type="button" onClick={() => setOffset((value) => value - 1)}>
            上週
          </button>
          <strong aria-live="polite">
            {dateLabel(dates[0])}–{dateLabel(dates[6])}
          </strong>
          <button type="button" onClick={() => setOffset((value) => value + 1)}>
            下週
          </button>
        </nav>
      )}
      <div className={styles.total} aria-live="polite">
        <span>{all ? '全部' : week}安排</span>
        <strong>{duration(total)}</strong>
        <Link href={`/calendar?campus=${campus}`}>行事曆</Link>
      </div>
      {!all && classes.length > 0 && (
        <details open className={styles.term}>
          <summary>學期規劃</summary>
          <div className={styles.week}>
            {dates.map((day, i) => {
              const at = new Date(day + 'T12:00:00+08:00');
              const termKey = currentTimetableTermKey(classes, schoolId, at);
              const schedule = termKey
                ? buildPersonalToday(classes, { schoolId, now: at, termKey })
                : null;
              return (
                <div key={day} aria-current={day === today ? 'date' : undefined}>
                  <strong>
                    {weekdays[i]} {Number(day.slice(-2))}
                  </strong>
                  {schedule?.today.map(({ row, startTime, endTime, originalDate, startAt }) => (
                    <Link
                      key={JSON.stringify([row.id, originalDate, startAt])}
                      href={`/timetable?campus=${campus}&term=${encodeURIComponent(termKey!)}`}
                    >
                      <time>
                        {startTime}–{endTime}
                      </time>
                      {row.title}
                      {row.location && <small>{row.location}</small>}
                    </Link>
                  ))}
                  {shown
                    .filter((item) => item.date === day)
                    .map((item) => (
                      <Link
                        key={item.id}
                        href={`/calendar?campus=${campus}&eventId=${encodeURIComponent(item.id)}`}
                      >
                        <time>{item.time}</time>
                        {item.title}
                      </Link>
                    ))}
                </div>
              );
            })}
          </div>
        </details>
      )}
      <h4>已排程</h4>
      {shown.length === 0 && <p>這個範圍還沒有已核對的讀書時段。</p>}
      {shown.map((item) => (
        <Link
          className={styles.session}
          key={item.id}
          href={`/calendar?campus=${campus}&eventId=${encodeURIComponent(item.id)}`}
        >
          <strong>{item.title}</strong>
          <span>{now < item.start ? '待開始' : now < item.end ? '進行中' : '已結束'}</span>
          <time dateTime={new Date(item.start).toISOString()}>
            {item.date === today ? '今天' : all ? item.date : weekdays[dates.indexOf(item.date)]}{' '}
            {item.time}・{item.minutes} 分鐘
          </time>
        </Link>
      ))}
    </section>
  );
}
