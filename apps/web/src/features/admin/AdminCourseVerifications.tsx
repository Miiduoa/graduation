'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { ReviewConfirm, WriteResult } from '@/components/ui/ConfirmedWrite';
import { StatusView } from '@/components/ui/StatusView';
import { Select, Textarea } from '@/components/ui/Input';
import { nuniRecord } from '@campus/shared/src/nuni';
import type { CourseVerificationItem } from '@campus/shared/src/courseVerification';
import { parseSchools } from './api';
import { useAdminMutation, useAdminResource } from './hooks';
import { parseCourseVerifications } from './contentModeration';
import styles from './Admin.module.css';

const statusLabels = {
  unverified: '待審核',
  verified_teacher: '老師認證',
  verified_org: '官方認證',
  rejected: '已拒絕',
} as const;

export function AdminCourseVerifications({
  context,
  suspended,
  selectedId,
  onSelect,
  onDraftChange,
}: {
  context: string;
  suspended: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onDraftChange: (dirty: boolean) => void;
}) {
  const schools = useAdminResource('schools', context, parseSchools, !suspended);
  const openSchools = (schools.value ?? []).filter(
    (school) => school.kind === 'tenant' && school.tenantId,
  );
  const tenantId = selectedId ?? openSchools[0]?.tenantId ?? null;
  const list = useAdminResource(
    tenantId ? `oversight/course-verifications?tenantId=${encodeURIComponent(tenantId)}` : null,
    context,
    parseCourseVerifications,
    !suspended && !!tenantId,
  );
  const [focus, setFocus] = useState<CourseVerificationItem | null>(null);
  const [decision, setDecision] = useState<'approve' | 'reject' | null>(null);
  const [note, setNote] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const mutation = useAdminMutation(context, !suspended && !!tenantId);
  const options = useMemo(
    () =>
      openSchools.flatMap((school) =>
        school.tenantId ? [{ value: school.tenantId, label: school.displayName }] : [],
      ),
    [openSchools],
  );
  const editorHref = tenantId
    ? `/admin/course-verifications?schoolId=${encodeURIComponent(tenantId)}&campus=${encodeURIComponent(tenantId)}`
    : '/admin/course-verifications';
  const pending = (list.value ?? []).filter((course) => course.verification.status === 'unverified');

  async function submit() {
    if (!tenantId || !focus || !decision) return;
    onDraftChange(true);
    const result = await mutation.run(
      `oversight/course-verifications/${encodeURIComponent(tenantId)}/${encodeURIComponent(focus.id)}/decision`,
      {
        decision,
        expectedStatus: focus.verification.status,
        ...(decision === 'approve' ? { note: note.trim() || null } : { reason: note.trim() || null }),
      },
    );
    onDraftChange(false);
    if (result === undefined) {
      setReviewing(false);
      return;
    }
    nuniRecord(result);
    setDone(focus.name);
    setFocus(null);
    setDecision(null);
    setNote('');
    setReviewing(false);
    list.reload();
  }

  if (done) {
    return (
      <section className={styles.panel}>
        <WriteResult
          kind="done"
          title="課程認證已處理"
          items={[{ label: '課程', value: done }]}
          primary={{ label: '返回清單', onClick: () => setDone(null) }}
        />
      </section>
    );
  }

  return (
    <section className={styles.panel} aria-labelledby="course-verifications-heading">
      <div className={styles.stack}>
        <div className={styles.toolbar}>
          <h2 id="course-verifications-heading">課程認證</h2>
          <Link className={styles.link} href={editorHref}>
            開啟完整編輯
          </Link>
        </div>
        {options.length > 0 && (
          <Select
            label="學校"
            value={tenantId ?? ''}
            onChange={(event) => onSelect(event.target.value || null)}
            options={options}
          />
        )}
        {list.loading && <StatusView kind="loading" size="inline" title="正在讀取…" />}
        {(schools.error || list.error || mutation.error) && (
          <p role="alert" className={styles.error}>
            {schools.error || list.error || mutation.error}
          </p>
        )}
        {focus && decision && reviewing ? (
          <ReviewConfirm
            title={decision === 'approve' ? '確認認證課程' : '確認拒絕課程認證'}
            items={[
              { label: '課程', value: focus.name },
              { label: '結果', value: decision === 'approve' ? '老師認證' : '已拒絕' },
            ]}
            confirmLabel={decision === 'approve' ? '確認認證' : '確認拒絕'}
            confirmVariant={decision === 'approve' ? 'primary' : 'danger'}
            busy={mutation.busy}
            onConfirm={() => void submit()}
            onBack={() => setReviewing(false)}
          />
        ) : focus && decision ? (
          <form
            className={styles.form}
            onSubmit={(event) => {
              event.preventDefault();
              setReviewing(true);
            }}
          >
            <Textarea
              label={decision === 'reject' ? '拒絕原因' : '備註'}
              maxLength={500}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <div className={styles.actions}>
              <Button type="submit" variant={decision === 'approve' ? 'primary' : 'danger'}>
                核對內容
              </Button>
              <Button
                onClick={() => {
                  setDecision(null);
                  setNote('');
                }}
              >
                取消
              </Button>
            </div>
          </form>
        ) : focus ? (
          <div className={styles.stack}>
            <h3>{focus.name}</h3>
            <p>{statusLabels[focus.verification.status]}</p>
            {focus.verification.status === 'unverified' && (
              <div className={styles.actions}>
                <Button onClick={() => setDecision('approve')}>認證為老師課程</Button>
                <Button variant="danger" onClick={() => setDecision('reject')}>
                  拒絕認證
                </Button>
              </div>
            )}
            <Button variant="ghost" onClick={() => setFocus(null)}>
              返回清單
            </Button>
          </div>
        ) : pending.length === 0 && !list.loading ? (
          <StatusView kind="empty" size="compact" headingLevel={3} title="目前沒有待審核課程。" />
        ) : (
          <ul className={styles.resultList}>
            {pending.map((course) => (
              <li key={course.id}>
                <button
                  type="button"
                  className={styles.queueItem}
                  onClick={() => setFocus(course)}
                >
                  <strong>{course.name}</strong>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
