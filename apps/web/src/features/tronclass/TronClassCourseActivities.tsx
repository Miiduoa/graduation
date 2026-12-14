'use client';

import { useId, useLayoutEffect, useRef, useState } from 'react';
import { tcBuildScoreUrl } from '@campus/shared/src/tronClassCourseLinks';
import { PU_TRONCLASS_LOGIN_SCHOOL, tronClassListedOriginOf } from '@campus/shared/src/tronClassLoginSchools';
import type { TronClassCourseRole } from '@campus/shared/src/tronClassCourseRole';
import type { TronClassClient } from '@/lib/tronClassIntegrationClient';
import type { TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import { SourceLink, tronClassTime } from './TronClassSource';
import { TronClassCourseGrades } from './TronClassCourseGrades';
import { useTronClassSchoolReturn } from './useTronClassSchoolReturn';
import styles from './tronclass.module.css';

type Props = {
  client: Pick<TronClassClient, 'courseGrades'>;
  courseId: number;
  coursePeriod?: 'ended';
  courseName: string;
  /** The course index link, which names the bound school's TronClass; Providence when omitted. */
  courseHref?: string;
  revision: string;
  courseRole?: TronClassCourseRole;
  snapshot: TronClassSnapshot | null;
  loading: boolean;
  readError: string;
  onRefresh: () => void;
  onConnectionChanged: (reason?: unknown) => void;
  onReturn?: () => void;
};

const activityTypeLabels: Record<string, string> = {
  attendance: '點名', survey: '問卷', forum: '討論', discussion: '討論',
  classroom: '課堂活動', live: '直播活動',
};

function CourseActivityLinks({ client, courseId, courseName, courseHref, revision, courseRole, coursePeriod,
  snapshot, loading, readError, onRefresh, onConnectionChanged, onReturn }: Props) {
  const schoolOrigin = tronClassListedOriginOf(courseHref, `/course/${courseId}/content`) ?? PU_TRONCLASS_LOGIN_SCHOOL.lmsOrigin;
  const headingId = useId();
  const waitForReturn = useTronClassSchoolReturn();
  const [visit, setVisit] = useState<'waiting' | 'returned' | null>(null);
  const [gradeRefreshKey, setGradeRefreshKey] = useState(0);
  const [discussionsOnly, setDiscussionsOnly] = useState(false);
  const currentReturn = useRef(onReturn);
  useLayoutEffect(() => { currentReturn.current = onReturn; }, [onReturn]);
  // A directory or account transition must not display a previous course read.
  const currentSnapshot = snapshot?.revision === revision && snapshot.courses.some(course =>
    course.id === courseId && (course.courseRole ?? 'unknown') === (courseRole ?? 'unknown')) ? snapshot : null;
  // Missing is an old/unavailable source contract. Only an explicit array can be empty.
  const suppliedActivities = currentSnapshot?.otherActivities;
  const activities = suppliedActivities?.every(item => item.courseId === courseId)
    ? suppliedActivities : undefined;
  const visibleActivities = discussionsOnly ? activities?.filter(item => item.type === 'discussion' || item.type === 'forum') : activities;
  const sourceErrors = activities === undefined ? [...new Set(currentSnapshot?.errors
    .filter(issue => issue.courseId === courseId && (issue.area === 'materials' || issue.area === 'announcements'))
    .map(issue => issue.message))] : [];

  function open() {
    setVisit('waiting');
    waitForReturn(() => {
      setVisit('returned');
      setGradeRefreshKey(value => value + 1);
      currentReturn.current?.();
    });
  }

  return <>
    <TronClassCourseGrades client={client} courseId={courseId} revision={revision}
      courseRole={courseRole} coursePeriod={coursePeriod} onConnectionChanged={onConnectionChanged} refreshKey={gradeRefreshKey} />
    <section aria-labelledby={headingId} aria-busy={loading}>
    <div className={`${styles.heading} ${styles.activityHeading}`}>
      <h3 id={headingId}>{discussionsOnly ? '課程討論' : '活動清單'}</h3>
      <button className={styles.textButton} disabled={loading} onClick={onRefresh}>重新讀取活動清單</button>
    </div>
    <div className={styles.actions} aria-label="活動範圍">
      <button className={styles.textButton} aria-pressed={!discussionsOnly} onClick={() => setDiscussionsOnly(false)}>全部活動</button>
      <button className={styles.textButton} aria-pressed={discussionsOnly} onClick={() => setDiscussionsOnly(true)}>課程討論</button>
    </div>
    {loading ? <p role="status">正在讀取活動清單…</p>
      : readError ? <p className={styles.error} role="alert">活動清單讀取失敗：{readError}</p>
        : sourceErrors.length > 0 ? <div className={styles.notice} role="alert">
          <p>部分課程來源未完整讀取，活動清單仍無法確認。</p>
          <ul>{sourceErrors.map(message => <li key={message}>{message}</li>)}</ul>
        </div>
        : visibleActivities === undefined ? <p role="status">{discussionsOnly ? '課程討論尚未連接，請查看校方課程來源。' : '目前無法確認這門課的其他活動。可重新讀取，或到校方課程查看。'}</p>
          : visibleActivities.length === 0 ? <p role="status">{discussionsOnly ? '這次同步沒有列出討論串。完整內容請到校方課程查看。' : '這次同步沒有列出其他活動。完整內容請到校方課程查看。'}</p>
            : <>
              <p>請在校方課程中選擇要操作的活動。</p>
              <ul className={`${styles.list} ${styles.activityList}`} aria-label="其他活動清單">
                {visibleActivities.map(item => <li key={`${item.courseId}:${item.id}`} className={styles.contentRow}>
                  <div className={styles.itemContent}>
                    <h4>{item.title}</h4>
                    <p className={styles.state}>{activityTypeLabels[item.type] ?? '其他活動'}</p>
                  </div>
                  <SourceLink href={item.href}
                    label={`到校方課程查看：${item.title}（另開分頁）`} onOpen={open}>
                    到校方課程查看
                  </SourceLink>
                </li>)}
              </ul>
            </>}
    {!loading && !readError && activities !== undefined && currentSnapshot &&
      <p className={styles.sourceStamp}>活動清單讀取於 {tronClassTime(currentSnapshot.fetchedAt)}</p>}
    <div className={styles.actions}>
      <SourceLink href={tcBuildScoreUrl(courseId, schoolOrigin)}
        label={`查看 ${courseName} 的課程成績（校方頁面，另開分頁）`} onOpen={open}>
        查看校方完整成績
      </SourceLink>
      <SourceLink href={`${schoolOrigin}/course/${courseId}/content`}
        label={`開啟 ${courseName} 的課程活動（校方頁面，另開分頁）`} onOpen={open}>
        開啟課程活動
      </SourceLink>
    </div>
    {visit && <p role="status">{visit === 'waiting' ? '完成校方操作後，回到這個分頁繼續。' : '已返回課程。'}</p>}
    </section>
  </>;
}

/** Keep school-owned actions reachable without inventing a native completion receipt. */
export function TronClassCourseActivities(props: Props) {
  if (!Number.isSafeInteger(props.courseId) || props.courseId < 1) {
    return <p role="alert">無法確認這門課，請重新讀取課程清單。</p>;
  }
  return <CourseActivityLinks key={`${props.revision}:${props.courseId}:${props.courseRole ?? 'unknown'}`} {...props} />;
}
