'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { RequireAdmin } from '@/components/RequireAdmin';
import { CampusIcon } from '@/components/CampusIcon';
import { buttonClassName } from '@/components/ui/Button';
import { DataTable, type DataTableState } from '@/components/ui/DataTable';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { SectionHeading } from '@/components/ui/Headings';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard } from '@/components/ui/Summary';
import { getBrowserSupabase } from '@/lib/supabase-browser';
import { readLastImport, type LastImport } from '@/lib/lmsAdminDesk';
import { LmsAdminTabs } from './LmsAdminTabs';
import styles from './workbench.module.css';

type CourseRow = { id: string; title: string; teacher: string | null };
type NoticeRow = { id: string; title: string; status: '待發送' | '發送失敗' };
type Load<T> = { status: 'loading' } | { status: 'ready'; data: T } | { status: 'error' };

async function loadCourses(): Promise<CourseRow[]> {
  const supabase = getBrowserSupabase();
  const { data, error } = await supabase
    .from('courses')
    .select('id, title, owner_id, created_at')
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw error;
  const rows = (data ?? []) as { id: string; title: string; owner_id: string | null }[];
  const owners = [...new Set(rows.map((row) => row.owner_id).filter(Boolean))] as string[];
  const names = new Map<string, string>();
  if (owners.length) {
    const profiles = await supabase.from('profiles').select('id, display_name').in('id', owners);
    for (const profile of (profiles.data ?? []) as { id: string; display_name: string | null }[]) {
      if (profile.display_name) names.set(profile.id, profile.display_name);
    }
  }
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    teacher: row.owner_id ? (names.get(row.owner_id) ?? null) : null,
  }));
}

async function loadNotices(): Promise<NoticeRow[]> {
  const supabase = getBrowserSupabase();
  const { data, error } = await supabase
    .from('notifications')
    .select('id, title, push_dispatch_abandoned_at, created_at')
    .is('push_dispatched_at', null)
    .order('created_at', { ascending: false })
    .limit(4);
  if (error) throw error;
  return (
    (data ?? []) as { id: string; title: string; push_dispatch_abandoned_at: string | null }[]
  ).map((row) => ({
    id: row.id,
    title: row.title || '未命名通知',
    status: row.push_dispatch_abandoned_at ? '發送失敗' : '待發送',
  }));
}

function useRead<T>(read: () => Promise<T>): [Load<T>, () => void] {
  const [state, setState] = useState<Load<T>>({ status: 'loading' });
  const generation = useRef(0);
  const load = useCallback(async () => {
    const run = ++generation.current;
    setState({ status: 'loading' });
    try {
      const data = await read();
      if (run === generation.current) setState({ status: 'ready', data });
    } catch {
      if (run === generation.current) setState({ status: 'error' });
    }
  }, [read]);
  useEffect(() => {
    // Initial read of an external store.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    return () => {
      generation.current += 1;
    };
  }, [load]);
  return [state, () => void load()];
}

/** 教學管理 (Figma D12): this term's courses, the last member import and notification work. */
export default function AdminHomePage() {
  return (
    <RequireAdmin>
      <TeachingAdminDashboard />
    </RequireAdmin>
  );
}

function TeachingAdminDashboard() {
  const [courses, retryCourses] = useRead(loadCourses);
  const [notices, retryNotices] = useRead(loadNotices);
  const [lastImport, setLastImport] = useState<LastImport | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data } = await getBrowserSupabase().auth.getUser();
        if (!cancelled && data.user) setLastImport(readLastImport(data.user.id));
      } catch {
        // No session: the card shows no import record.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const courseState: DataTableState =
    courses.status === 'loading'
      ? { kind: 'loading', label: '正在讀取課程…' }
      : courses.status === 'error'
        ? { kind: 'error', title: '無法讀取課程', onRetry: retryCourses }
        : courses.data.length === 0
          ? { kind: 'empty', title: '本學期尚無課程' }
          : { kind: 'ready' };

  return (
    <div className={styles.dashboard}>
      <div className={styles.toolbar}>
        <LmsAdminTabs current="courses" />
        <Link
          className={buttonClassName({ variant: 'primary', size: 'action' })}
          href="/lms-admin/bulk-import"
        >
          匯入名單
        </Link>
      </div>

      <SummaryCard title="本學期課程">
        <DataTable
          caption="本學期課程"
          state={courseState}
          rows={courses.status === 'ready' ? courses.data : []}
          getRowKey={(row) => row.id}
          columns={[
            { key: 'title', header: '課程', rowHeader: true, render: (row) => row.title },
            { key: 'teacher', header: '授課教師', render: (row) => row.teacher ?? '—' },
            { key: 'term', header: '學期', render: () => '—' },
            { key: 'status', header: '狀態', render: () => '—' },
            {
              key: 'manage',
              header: '管理',
              width: '160px',
              render: (row) => (
                <Link
                  className={buttonClassName({ variant: 'secondary', size: 'action' })}
                  href={`/lms-admin/members?course=${encodeURIComponent(row.id)}`}
                  aria-label={`開啟：${row.title}`}
                >
                  開啟
                </Link>
              ),
            },
          ]}
        />
      </SummaryCard>

      <div className={styles.columns}>
        <SummaryCard title="最近匯入">
          {lastImport ? (
            <div className={styles.cardBody}>
              <p className={styles.fileName}>{lastImport.fileName}</p>
              <p className={styles.amount}>
                {lastImport.inserted ?? '—'} 筆已匯入・
                {lastImport.issues.length + (lastImport.skipped ?? 0)} 筆待修正
              </p>
              {lastImport.issues.length ? (
                <DataTable
                  caption="待修正的資料列"
                  rows={lastImport.issues.slice(0, 3)}
                  getRowKey={(row) => String(row.line)}
                  columns={[
                    {
                      key: 'line',
                      header: '資料列',
                      rowHeader: true,
                      render: (row) => `第 ${row.line} 列`,
                    },
                    { key: 'problem', header: '問題', render: (row) => row.problem },
                    { key: 'state', header: '處理', render: () => '待修正' },
                  ]}
                />
              ) : null}
              <Link
                className={buttonClassName({ variant: 'secondary', size: 'action' })}
                href="/lms-admin/bulk-import"
              >
                開啟核對
              </Link>
            </div>
          ) : (
            <StatusView
              kind="empty"
              size="compact"
              title="尚無匯入紀錄"
              action={{ label: '匯入名單', href: '/lms-admin/bulk-import' }}
            />
          )}
        </SummaryCard>

        <SummaryCard>
          <SectionHeading title="通知工作" />
          {notices.status === 'loading' ? (
            <p className={styles.stateLine} role="status">
              正在讀取通知…
            </p>
          ) : notices.status === 'error' ? (
            <StatusView
              kind="error"
              size="compact"
              title="無法讀取通知"
              onRetry={retryNotices}
              retryLabel="重新讀取"
            />
          ) : notices.data.length === 0 ? (
            <p className={styles.stateLine}>沒有待處理的通知</p>
          ) : (
            <ul className={styles.noticeRows}>
              {notices.data.map((row) => (
                <li key={row.id}>
                  <span>{row.title}</span>
                  <span data-tone={row.status === '發送失敗' ? 'danger' : undefined}>
                    {row.status}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <EntryGroup label="通知工作">
            <EntryRow
              name="檢視發送紀錄"
              icon={<CampusIcon name="bell" />}
              href="/lms-admin/push-logs"
            />
            <EntryRow
              name="角色與操作範圍"
              icon={<CampusIcon name="people" />}
              href="/lms-admin/role-matrix"
            />
          </EntryGroup>
        </SummaryCard>
      </div>

      <SummaryCard title="更多管理">
        <EntryGroup label="更多管理">
          <EntryRow
            name="匯出作業"
            icon={<CampusIcon name="import" />}
            href="/lms-admin/export-jobs"
          />
          <EntryRow
            name="資料處理與保留設定"
            icon={<CampusIcon name="settings" />}
            href="/lms-admin/ai-compliance"
          />
          <EntryRow name="異動紀錄" icon={<CampusIcon name="orders" />} href="/lms-admin/audit" />
          <EntryRow
            name="學習活動與預警"
            icon={<CampusIcon name="home" />}
            href="/lms-admin/dashboard"
          />
          <EntryRow
            name="行事曆、問卷與小組"
            icon={<CampusIcon name="calendar" />}
            href="/lms-admin/wave5"
          />
          <EntryRow
            name="教學工具與直播"
            icon={<CampusIcon name="course" />}
            href="/lms-admin/wave6"
          />
        </EntryGroup>
      </SummaryCard>
    </div>
  );
}
