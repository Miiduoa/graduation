'use client';

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { APPEAL_STATUS_COPY, type AppealStatus } from '@campus/shared';
import { SiteShell } from '@/components/SiteShell';
import { SchoolAccountRequired } from '@/components/SchoolAccountRequired';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { useAuth } from '@/components/AuthGuard';
import { useSelectedSchool } from '@/components/SelectedSchoolProvider';
import { CampusIcon } from '@/components/CampusIcon';
import { Button, buttonClassName } from '@/components/ui/Button';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { SummaryCard, SummaryList } from '@/components/ui/Summary';
import { StatusPill } from '@/components/ui/StatusPill';
import { WriteResult } from '@/components/ui/ConfirmedWrite';
import { useDemoRole } from '@/lib/demoRole';
import {
  decideCourseAppeal,
  listTeacherAppeals,
  type TeacherAppealRow,
} from '@/lib/timetable/store';
import Link from 'next/link';
import local from '../teacherDesk.module.css';

/** 申請審核: course appeals decided inline, class leave reviewed on its own page. */
const PAGE_TITLE = '申請審核';
const UNCONFIRMED_DECISION = '尚未確認這次處理結果，請先重新讀取申訴。';
const TEACHER_ACCESS_CHANGED = '授課權限已變更';
const TEACHER_ACCESS_DETAIL = '此帳號目前無法管理這門課。';

/** 「測試學生甲（S0000001）· 資料庫 · 期中考成績」 */
function appealHeading(item: TeacherAppealRow) {
  const who = item.studentNumber
    ? `${item.studentName}（${item.studentNumber}）`
    : item.studentName;
  return `${who} · ${item.courseName} · ${item.title}`;
}

/** 「10 月 12 日 10:00 送出」，台北時間 */
function submittedAt(item: TeacherAppealRow) {
  if (!item.createdAt) return '';
  const when = new Date(item.createdAt);
  const parts = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(when);
  const get = (type: string) => parts.find((part) => part.type === type)?.value || '';
  return `${get('month')} 月 ${get('day')} 日 ${get('hour')}:${get('minute')} 送出`;
}

export default function TeacherRequestsPage() {
  const { user, loading: authLoading } = useAuth();
  const school = useSelectedSchool();
  const [demoRole] = useDemoRole();
  const schoolId = school.selectedSchoolId;

  if (authLoading) {
    return (
      <SiteShell title={PAGE_TITLE}>
        <p role="status">正在確認登入狀態…</p>
      </SiteShell>
    );
  }

  if (
    school.loading ||
    school.catalogStatus === 'loading' ||
    school.catalogStatus === 'error' ||
    !schoolId
  ) {
    return (
      <SiteShell title={PAGE_TITLE}>
        <SchoolScopePlaceholder />
      </SiteShell>
    );
  }

  if (!user) {
    return (
      <SiteShell title={PAGE_TITLE}>
        <SchoolAccountRequired
          returnUrl={`/teacher/requests?schoolId=${encodeURIComponent(schoolId)}&campus=${encodeURIComponent(schoolId)}`}
        />
      </SiteShell>
    );
  }

  return <TeacherRequestsContent key={`${user.uid}:${schoolId}:${demoRole}`} schoolId={schoolId} />;
}

function TeacherRequestsContent({ schoolId }: { schoolId: string }) {
  const [items, setItems] = useState<TeacherAppealRow[] | null>(null);
  const [courses, setCourses] = useState<string[] | null>(null);
  const [denied, setDenied] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState('');
  const [notice, setNotice] = useState('');
  const [outcome, setOutcome] = useState<{
    kind: 'done' | 'pending';
    item: TeacherAppealRow;
    status: 'approved' | 'rejected';
    note: string;
  } | null>(null);
  const [view, setView] = useState<'pending' | 'done'>('pending');
  const [refreshing, setRefreshing] = useState(false);
  const [mustRefresh, setMustRefresh] = useState(false);
  const mounted = useRef(false);
  const generation = useRef(0);
  const opLock = useRef(false);
  const freshRead = useRef(false);
  const queueHeading = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    if (!mounted.current) return;
    const run = ++generation.current;
    freshRead.current = false;
    setRefreshing(true);
    try {
      const result = await listTeacherAppeals(schoolId);
      if (!mounted.current || run !== generation.current) return;
      const rows = [...result.rows];
      rows.sort(
        (a, b) =>
          Date.parse(b.updatedAt || b.createdAt || '') -
          Date.parse(a.updatedAt || a.createdAt || ''),
      );
      setCourses(result.courses);
      setItems(rows);
      setDenied(false);
      setLoadError(false);
      setMustRefresh(false);
      setNotice((current) =>
        current === UNCONFIRMED_DECISION ? '已重新讀取申訴，請依最新處理狀態繼續。' : current,
      );
      setOutcome((current) => (current?.kind === 'pending' ? null : current));
      freshRead.current = true;
      return true;
    } catch (error) {
      if (!mounted.current || run !== generation.current) return;
      const code = (error as { code?: string })?.code || '';
      if (code.includes('permission-denied')) setDenied(true);
      else setLoadError(true);
    } finally {
      if (mounted.current && run === generation.current) setRefreshing(false);
    }
  }, [schoolId]);

  useLayoutEffect(() => {
    mounted.current = true;
    void Promise.resolve().then(load);
    return () => {
      mounted.current = false;
      generation.current += 1;
      opLock.current = false;
      freshRead.current = false;
    };
  }, [load]);

  const decide = async (id: string, status: 'approved' | 'rejected') => {
    if (opLock.current || !mounted.current || !freshRead.current) return;
    const item = (items || []).find((row) => row.id === id);
    if (!item) return;
    const note = notes[id] || '';
    opLock.current = true;
    freshRead.current = false;
    setBusyId(id);
    setNotice('');
    setOutcome(null);
    try {
      // Server rules authorize via resource.data.schoolId; only id/status/note are written.
      await decideCourseAppeal(id, status, note);
      if (!mounted.current) return;
      setOutcome({ kind: 'done', item, status, note });
      if (await load()) queueHeading.current?.focus();
    } catch {
      if (mounted.current) {
        setMustRefresh(true);
        setNotice(UNCONFIRMED_DECISION);
        setOutcome({ kind: 'pending', item, status, note });
      }
    } finally {
      if (mounted.current) {
        setBusyId('');
        opLock.current = false;
      }
    }
  };

  if (denied) {
    return (
      <SiteShell title={PAGE_TITLE}>
        <SummaryCard
          title={TEACHER_ACCESS_CHANGED}
          items={[{ label: '存取狀態', value: TEACHER_ACCESS_DETAIL, tone: 'danger' }]}
        >
          {loadError && (
            <p className={local.fieldError} role="alert">
              目前無法確認授課權限，請稍後重試。
            </p>
          )}
          <div className={local.decisions}>
            <Button
              variant="primary"
              size="action"
              disabled={refreshing}
              onClick={() => void load()}
            >
              {refreshing ? '正在確認權限…' : '重新確認權限'}
            </Button>
            <Link
              className={buttonClassName({ variant: 'secondary', size: 'action' })}
              href="/teacher"
            >
              返回工作台
            </Link>
          </div>
        </SummaryCard>
      </SiteShell>
    );
  }

  const open = (items || []).filter(
    (item) => item.status === 'pending' || item.status === 'reviewing',
  );
  const done = (items || []).filter(
    (item) => item.status === 'approved' || item.status === 'rejected',
  );

  return (
    <SiteShell title={PAGE_TITLE}>
      <div className={local.page}>
        {outcome?.kind === 'done' ? (
          <WriteResult
            kind="done"
            title="申訴審核已完成"
            items={[
              { label: '學生', value: outcome.item.studentName || '—' },
              { label: '課程與申訴', value: `${outcome.item.courseName} · ${outcome.item.title}` },
              { label: '審核決定', value: outcome.status === 'approved' ? '已核准' : '不核准' },
              { label: '給學生的回覆', value: outcome.note || '—' },
              { label: '處理狀態', value: '申訴審核已完成' },
            ]}
            secondary={{ label: '關閉', onClick: () => setOutcome(null) }}
          />
        ) : outcome?.kind === 'pending' && notice === UNCONFIRMED_DECISION ? (
          <WriteResult
            kind="pending"
            title="重新確認申訴審核結果"
            items={[
              { label: '申訴', value: appealHeading(outcome.item) },
              { label: '回覆草稿', value: outcome.note || '—' },
              { label: '處理狀態', value: '結果尚未確認', tone: 'warning' },
            ]}
            message={notice}
            primary={{
              label: refreshing ? '讀取中…' : '確認原操作結果',
              disabled: refreshing,
              onClick: () => void load(),
            }}
          />
        ) : notice ? (
          <p className={local.stateLine} role="status">
            {notice}
          </p>
        ) : null}
        <EntryGroup label="其他申請">
          <EntryRow name="課堂請假" icon={<CampusIcon name="calendar" />} href="/leave/review" />
        </EntryGroup>
        <div className={local.toolbar}>
          <div className={local.segment} role="group" aria-label="申訴狀態">
            <button
              type="button"
              aria-pressed={view === 'pending'}
              disabled={Boolean(busyId)}
              onClick={() => setView('pending')}
            >
              待處理
            </button>
            <button
              type="button"
              aria-pressed={view === 'done'}
              disabled={Boolean(busyId)}
              onClick={() => setView('done')}
            >
              已處理
            </button>
          </div>
          <Button
            variant="default"
            size="action"
            disabled={refreshing || Boolean(busyId)}
            onClick={() => void load()}
          >
            {refreshing ? '讀取中…' : loadError || mustRefresh ? '重新讀取申訴' : '更新申訴'}
          </Button>
        </div>
        <SummaryCard as="div">
          <section
            className={local.cardBody}
            aria-label={view === 'pending' ? '待處理申訴' : '處理過的申訴'}
            aria-busy={refreshing}
          >
            <h2 ref={queueHeading} tabIndex={-1} className={local.queueHeading}>
              {view === 'pending' ? '待處理申訴' : '處理過的申訴'}
            </h2>
            {loadError ? (
              <p className={local.fieldError} role="alert">
                現在讀不到申訴。請重新讀取，已填寫的回覆會保留。
              </p>
            ) : items === null ? (
              <p className={local.stateLine} role="status">
                正在讀取申訴…
              </p>
            ) : mustRefresh ? (
              <p className={local.stateLine}>重新讀取後，再確認這筆申訴是否需要處理。</p>
            ) : courses && courses.length === 0 ? (
              <div className={local.cardBody}>
                <h3 className={local.queueHeading}>尚未取得授課課程</h3>
                <SummaryList items={[{ label: '狀態', value: '學校尚未提供授課對應資料。' }]} />
              </div>
            ) : view === 'done' ? (
              done.length === 0 ? (
                <p className={local.stateLine}>目前沒有已處理的申訴。</p>
              ) : (
                <ul className={local.queue}>
                  {done.map((item) => (
                    <li key={item.id}>
                      <div className={local.queueBody}>
                        <h3>{appealHeading(item)}</h3>
                        <p className={local.queueMeta}>{submittedAt(item)}</p>
                        <p>{APPEAL_STATUS_COPY[item.status as AppealStatus]?.detail}</p>
                        {item.teacherNote && <p>給學生的回覆：{item.teacherNote}</p>}
                      </div>
                    </li>
                  ))}
                </ul>
              )
            ) : open.length === 0 ? (
              <h3 className={local.queueHeading}>沒有待處理申訴</h3>
            ) : (
              <ul className={local.queue}>
                {open.map((item) => (
                  <li key={item.id}>
                    <div className={local.queueBody}>
                      <h3>{appealHeading(item)}</h3>
                      <p className={local.queueMeta}>
                        <time dateTime={item.createdAt || undefined}>{submittedAt(item)}</time>
                      </p>
                      <StatusPill status="pending" label="待回覆" />
                      <p>{item.body}</p>
                      <label className={local.field}>
                        給學生的話（可不填）
                        <input
                          maxLength={500}
                          disabled={refreshing || Boolean(busyId)}
                          value={notes[item.id] || ''}
                          onChange={(event) =>
                            setNotes((current) => ({ ...current, [item.id]: event.target.value }))
                          }
                        />
                      </label>
                    </div>
                    <div className={local.decisions}>
                      <Button
                        variant="primary"
                        size="action"
                        disabled={Boolean(busyId) || refreshing}
                        onClick={() => void decide(item.id, 'approved')}
                      >
                        核准
                      </Button>
                      <Button
                        variant="default"
                        size="action"
                        disabled={Boolean(busyId) || refreshing}
                        onClick={() => void decide(item.id, 'rejected')}
                      >
                        不核准
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </SummaryCard>
      </div>
    </SiteShell>
  );
}
