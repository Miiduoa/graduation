'use client';

import Link from 'next/link';
import { taipeiParts } from '@campus/shared/src/taipeiTime';
import { buttonClassName } from '@/components/ui/Button';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { StatusPill } from '@/components/ui/StatusPill';
import { SummaryCard } from '@/components/ui/Summary';
import {
  LMS_GRADES_HREF,
  gradeItemKey,
  type GradeItem,
} from '@/lib/lmsStudentGrades';
import styles from './GradeFeedbackDetail.module.css';

const PILL = {
  graded: { label: '已評分', tone: 'success' },
  waiting: { label: '等待公布', tone: 'neutral' },
  missing: { label: '缺交', tone: 'danger' },
} as const;

function pad(value: number) {
  return String(value).padStart(2, '0');
}

function shortTime(value: string | null): string | null {
  const parts = value ? taipeiParts(value) : null;
  return parts
    ? `${pad(parts.month)}/${pad(parts.day)} ${pad(parts.hour24)}:${pad(parts.minute)}`
    : null;
}

/** Address of the 評分與回饋 detail (Figma M59) for one grade row. */
export function gradeFeedbackHref(item: Pick<GradeItem, 'source' | 'courseId' | 'kind' | 'id'>): string {
  return `${LMS_GRADES_HREF}&item=${encodeURIComponent(gradeItemKey(item))}`;
}

/**
 * 評分與回饋 detail. A score shows only when one is published; feedback-only
 * work shows its state pill instead of a number, and pending work hides the
 * feedback card.
 */
export function GradeFeedbackDetail({ item }: { item: GradeItem }) {
  const pill = PILL[item.status];
  const updated = shortTime(item.publishedAt);
  const submitted = shortTime(item.submittedAt);
  const scored = item.status === 'graded' && item.hasNumericScore && item.score !== null;
  return (
    <div className={styles.detail} data-testid="grade-feedback-detail">
      <section className={styles.scoreCard} aria-labelledby={`grade-${item.id}`}>
        <h2 id={`grade-${item.id}`}>{item.title}</h2>
        {scored ? (
          <p className={styles.score}>
            {item.score}
            {item.points !== null ? <small>／{item.points}</small> : null}
          </p>
        ) : (
          <StatusPill className={styles.pill} label={pill.label} tone={pill.tone} icon={false} />
        )}
        {updated ? <p className={styles.updated}>{updated} 更新</p> : null}
      </section>
      {item.status === 'graded' ? (
        <SummaryCard title="老師回饋">
          <p className={styles.feedback}>{item.feedback?.trim() || '老師尚未留下回饋'}</p>
        </SummaryCard>
      ) : null}
      {item.staleFeedback ? (
        <SummaryCard
          title="回饋早於最新繳交"
          items={[
            ...(submitted ? [{ label: '最新繳交', value: submitted }] : []),
            ...(updated ? [{ label: '老師回饋', value: updated }] : []),
            { label: '狀態', value: '最新版本等待老師確認', tone: 'warning' as const },
          ]}
        >
          <Link href={item.href} className={buttonClassName({ variant: 'secondary', size: 'action' })}>
            查看最新繳交
          </Link>
        </SummaryCard>
      ) : null}
      <EntryGroup label="成績">
        <EntryRow name="學期成績" href="/grades?tab=semester" />
      </EntryGroup>
      <Link href={item.href} className={buttonClassName({ variant: 'primary', size: 'action', fullWidth: true })}>
        返回課程
      </Link>
      {item.source === 'school' ? (
        <EntryGroup label="申訴">
          <EntryRow
            name="對評分提出申訴"
            href={`/appeals?course=${encodeURIComponent(item.courseName)}`}
          />
        </EntryGroup>
      ) : null}
      <Link href={LMS_GRADES_HREF} className={buttonClassName({ variant: 'ghost', size: 'action' })}>
        返回評分列表
      </Link>
    </div>
  );
}
