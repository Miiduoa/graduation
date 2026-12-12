'use client';

import Link from 'next/link';
import { useEffect, useId, useState } from 'react';
import { getAuth } from '@/lib/firebase';
import { listLeaveReviewQueue } from '@/lib/leaveRequests';
import { leaveFailureCopy, leavePageFailureFromError } from '@/lib/leavePageState';
import { listTeacherAppeals } from '@/lib/timetable/store';
import { CampusIcon } from '@/components/CampusIcon';
import styles from './teacherOverview.module.css';

type Preview = { name: string; date: string; status: string };
type Result = Preview | string;

function displayDay(date: string | null) {
  if (!date || !Number.isFinite(Date.parse(date))) return '';
  return new Intl.DateTimeFormat('zh-TW', { month: 'numeric', day: 'numeric', timeZone: 'Asia/Taipei' })
    .format(new Date(date));
}

function RequestRow({ href, label, result }: { href: string; label: string; result: Result }) {
  const details = useId();
  return <Link href={href} className={styles.request} aria-label={label} aria-describedby={typeof result === 'string' ? details : details + ' ' + details + '-status'}>
    <span>{label}
      <span id={details}>{typeof result === 'string' ? result
        : [result.name, result.date].filter(Boolean).join('・')}</span>
    </span>
    {typeof result === 'object' ? <strong id={details + '-status'}>{result.status}</strong>
      : <CampusIcon name="chevron" size={18} />}
  </Link>;
}

export function TeacherRequests({ uid, schoolId, leaveApiEnabled }: {
  uid: string; schoolId: string; leaveApiEnabled: boolean;
}) {
  const [appeal, setAppeal] = useState<Result>('讀取中…');
  const [leave, setLeave] = useState<Result>(leaveApiEnabled ? '讀取中…' : '尚未開放');
  useEffect(() => {
    let active = true;
    const current = () => active && getAuth()?.currentUser?.uid === uid;
    if (!current()) return;
    // These two queues use separate school assignments. A course role alone grants neither.
    void listTeacherAppeals(schoolId).then(({ rows, courses }) => {
      if (!current()) return;
      const next = rows.find(item => item.status === 'pending' || item.status === 'reviewing');
      setAppeal(courses?.length === 0 ? '尚未指派課程' : next ? {
        name: next.studentName, date: displayDay(next.createdAt),
        status: next.status === 'pending' ? '待審核' : '審核中',
      } : '無待處理申訴');
    }).catch(error => {
      if (current()) setAppeal(error?.code === 'functions/permission-denied' ? '目前沒有審核權限' : '無法讀取申訴');
    });
    if (leaveApiEnabled) void listLeaveReviewQueue(uid, schoolId).then(rows => {
      if (!current()) return;
      const next = rows.find(row => row.status !== 'withdrawn' &&
        row.courses.some(course => course.reviewStatus === 'pending'));
      setLeave(next ? { name: next.studentName, date: displayDay(next.startDate), status: '待核閱' } : '無待核閱請假');
    }).catch(error => {
      if (current()) setLeave(leaveFailureCopy('review', leavePageFailureFromError(error)));
    });
    return () => { active = false; };
  }, [uid, schoolId, leaveApiEnabled]);
  const campus = `?campus=${encodeURIComponent(schoolId)}`;
  return <section className={styles.panel} aria-labelledby="teacher-requests">
    <h2 id="teacher-requests">申請待處理</h2>
    <RequestRow href={`/leave/review${campus}`} label="請假核閱" result={leave} />
    <RequestRow href={`/teacher/appeals${campus}`} label="課務申訴審核" result={appeal} />
  </section>;
}
