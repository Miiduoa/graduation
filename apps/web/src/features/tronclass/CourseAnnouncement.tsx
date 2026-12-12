'use client';

import { useMemo } from 'react';
import type {
  TronClassAnnouncement,
  TronClassHomeworkItem,
  TronClassSnapshot,
} from '@/lib/tronClassIntegrationTypes';
import { SourceLink, tronClassTime } from './TronClassSource';
import styles from './CourseAnnouncement.module.css';

function normalized(value: string) {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

// The school feed contains no foreign key on an announcement. Only offer a
// shortcut when a full title occurs and identifies a single item in this course.
export function relatedCoursework(item: TronClassAnnouncement, snapshot: TronClassSnapshot) {
  const course = snapshot.courses.find((row) => row.id === item.courseId);
  if (
    !course ||
    course.courseRole !== 'student' ||
    snapshot.partial ||
    snapshot.errors.length > 0 ||
    !snapshot.revision
  )
    return null;
  const text = normalized(item.title + '\n' + item.content);
  const referenced = (row: { courseId: number | null; title: string }) => {
    if (row.courseId !== course.id) return false;
    const title = normalized(row.title);
    if (title.length < 4) return false;
    const at = text.indexOf(title);
    if (at < 0) return false;
    // In particular, "Homework 1" is not a reference to "Homework 10".
    return (
      !(/[a-z0-9]$/.test(title) && /[a-z0-9]/.test(text.charAt(at + title.length))) &&
      !(/^[a-z0-9]/.test(title) && /[a-z0-9]/.test(text.charAt(at - 1)))
    );
  };
  const homework = snapshot.homework.filter(referenced);
  const materials = snapshot.materials.filter(referenced);
  return {
    homework: homework.length === 1 ? homework[0] : undefined,
    material: materials.length === 1 ? materials[0] : undefined,
  };
}

export function CourseAnnouncement({
  item,
  snapshot,
  disabled,
  read,
  mark,
  onHomework,
  onMaterial,
}: {
  item: TronClassAnnouncement;
  snapshot: TronClassSnapshot | null;
  disabled: boolean;
  read: boolean;
  mark: (value: boolean) => void;
  onHomework: (item: TronClassHomeworkItem) => void;
  onMaterial: (title: string) => void;
}) {
  const related = useMemo(() => snapshot && relatedCoursework(item, snapshot), [item, snapshot]);
  const homework = related?.homework;
  const material = related?.material;
  return (
    <article className={styles.notice}>
      <div className={styles.top}>
        <span>{item.courseName || '學校公告'}</span>
        <button
          type="button"
          aria-pressed={read}
          aria-label={'在本頁標記已讀 ' + item.title}
          onClick={() => mark(!read)}
        >
          {read ? '已讀' : '標為已讀'}
        </button>
      </div>
      <h3>{item.title}</h3>
      {item.publishedAt && (
        <time dateTime={item.publishedAt}>{tronClassTime(item.publishedAt)}</time>
      )}
      {homework?.deadline && (
        <div className={styles.due}>
          <strong>{tronClassTime(homework.deadline)} 截止</strong>
          <span>{homework.title}</span>
        </div>
      )}
      <p>{item.content}</p>
      {material && (
        <button
          className="btn"
          type="button"
          disabled={disabled}
          onClick={() => {
            mark(true);
            onMaterial(material.title);
          }}
        >
          查看教材「{material.title}」
        </button>
      )}
      {homework && (
        <button
          className="btn primary"
          type="button"
          disabled={disabled}
          onClick={() => {
            mark(true);
            onHomework(homework);
          }}
        >
          前往{homework.title}
        </button>
      )}
      <SourceLink href={item.href}>查看原始公告</SourceLink>
    </article>
  );
}
