'use client';

import { useId, useLayoutEffect, useRef, useState } from 'react';
import { tcBuildScoreUrl } from '@campus/shared/src/tronClassCourseLinks';
import type { TronClassCourseRole } from '@campus/shared/src/tronClassCourseRole';
import { SourceLink } from './TronClassSource';
import { useTronClassSchoolReturn } from './useTronClassSchoolReturn';
import styles from './tronclass.module.css';

type Props = {
  courseId: number;
  courseName: string;
  revision: string;
  courseRole?: TronClassCourseRole;
  onReturn?: () => void;
};

function CourseActivityLinks({ courseId, courseName, onReturn }: Omit<Props, 'revision' | 'courseRole'>) {
  const headingId = useId();
  const waitForReturn = useTronClassSchoolReturn();
  const [visit, setVisit] = useState<'waiting' | 'returned' | null>(null);
  const currentReturn = useRef(onReturn);
  useLayoutEffect(() => { currentReturn.current = onReturn; }, [onReturn]);

  function open() {
    setVisit('waiting');
    waitForReturn(() => {
      setVisit('returned');
      currentReturn.current?.();
    });
  }

  return <section aria-labelledby={headingId}>
    <h3 id={headingId}>成績與其他活動</h3>
    <p>在玩課雲開啟「{courseName}」，原課程會保留在這裡。</p>
    <div className={styles.actions}>
      <SourceLink href={tcBuildScoreUrl(courseId)}
        label={`查看 ${courseName} 的課程成績（校方頁面，另開分頁）`} onOpen={open}>
        查看課程成績
      </SourceLink>
      <SourceLink href={`https://tronclass.pu.edu.tw/course/${courseId}/content`}
        label={`開啟 ${courseName} 的課程活動（校方頁面，另開分頁）`} onOpen={open}>
        開啟課程活動
      </SourceLink>
    </div>
    {visit && <p role="status">{visit === 'waiting' ? '完成校方操作後，回到這個分頁繼續。' : '已返回課程。'}</p>}
  </section>;
}

/** Keep school-owned actions reachable without inventing a native completion receipt. */
export function TronClassCourseActivities(props: Props) {
  if (!Number.isSafeInteger(props.courseId) || props.courseId < 1) {
    return <p role="alert">無法確認這門課，請重新讀取課程清單。</p>;
  }
  return <CourseActivityLinks key={`${props.revision}:${props.courseId}:${props.courseRole ?? 'unknown'}`} {...props} />;
}
