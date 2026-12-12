'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { RequireAdmin } from '@/components/RequireAdmin';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { useAuth } from '@/components/AuthGuard';
import { isLmsV2Enabled } from '@/lib/lmsV2FeatureFlag';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { isUuid, tables, readAdminRows, tableCsv, type AdminList, type AdminRow } from './adminRows';
import styles from './workbench.module.css';

export function AdminTable({ kind, children }: { kind: AdminList; children?: ReactNode }) {
  return <RequireAdmin><BoundTable kind={kind}>{children}</BoundTable></RequireAdmin>;
}

function BoundTable({ kind, children }: { kind: AdminList; children?: ReactNode }) {
  const { user, loading } = useAuth();
  const params = useSearchParams();
  const campus = useCampusNavigationSearch(params);
  const courseId = kind === 'members' ? params.get('courseId') ?? '' : '';
  if (!isLmsV2Enabled() || !user || loading) return null;
  if (courseId && !isUuid(courseId)) return <p role="alert">課程連結不完整，請重新選擇課程。</p>;
  return <div key={JSON.stringify([user.uid, campus, courseId, kind])}>
    <Records kind={kind} campus={campus} courseId={courseId} />
    {children}
  </div>;
}

function Records({ kind, courseId, campus }: { kind: AdminList; courseId: string; campus: string }) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('');
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [state, setState] = useState<Awaited<ReturnType<typeof readAdminRows>> | null>(null);
  const [downloadError, setDownloadError] = useState(false);
  const spec = tables[kind];
  const courses = kind === 'term' || kind === 'courses';
  const notification = kind === 'notifications';

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    async function load() {
      try {
        const result = await readAdminRows(kind, courseId, filter);
        if (active) {
          setState(result);
          setError('');
        }
      } catch {
        if (active) {
          setState(null);
          setError('目前無法讀取資料，請確認連線和權限後再試。');
        }
      } finally {
        if (active && kind === 'exports') timer = window.setTimeout(load, 8000);
      }
    }
    void load();
    return () => { active = false; window.clearTimeout(timer); };
  }, [kind, courseId, filter, revision]);

  function refresh(id = filter) {
    setState(null);
    setError('');
    setDownloadError(false);
    setFilter(id);
    setRevision(value => value + 1);
  }
  const text = search.trim().toLocaleLowerCase();
  const rows = (state?.rows ?? []).filter(row => notification || !text ||
    [row.id, ...row.cells].some(cell => cell.toLocaleLowerCase().includes(text)));
  const busy = !error && !state;
  function download() {
    if (!rows.length) return;
    try {
      const blob = new Blob([tableCsv(kind, rows)], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      try {
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'nuni-' + kind + '.csv';
        anchor.click();
        setDownloadError(false);
      } finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
    } catch { setDownloadError(true); }
  }

  function management(row: AdminRow) {
    return isUuid(row.id) ? <Link aria-label={row.cells[0] + '：管理成員'}
      href={campusServiceHref('/lms-admin/members?courseId=' + encodeURIComponent(row.id), campus)}>管理成員</Link> : '—';
  }

  return <section className={styles.panel} aria-labelledby="admin-list-title">
    <div className={styles.heading}>
      <h2 id="admin-list-title">{spec.title}</h2>
      {kind === 'term' && <Link href={campusServiceHref('/lms-admin/courses', campus)}>全部課程</Link>}
      {kind === 'members' && courseId && <Link href={campusServiceHref('/lms-admin/members', campus)}>全部成員</Link>}
      {kind === 'exports' && <Link href={campusServiceHref('/lms-admin/reports', campus)}>建立匯出工作</Link>}
    </div>
    <form className={styles.controls} onSubmit={event => {
      event.preventDefault();
      if (notification) refresh(search.trim());
    }}>
      <Input aria-label={notification ? '通知編號' : '搜尋目前清單'} type="search"
        placeholder={notification ? '通知編號 UUID' : '搜尋目前清單'}
        value={search} onChange={event => {
          setSearch(event.target.value);
          if (notification && !event.target.value && filter) refresh('');
        }} />
      {notification && <Button type="submit" disabled={!!text && !isUuid(text)}>查詢</Button>}
      <Button type="button" disabled={busy} onClick={() => refresh()}>重新讀取</Button>
      <Button type="button" variant="primary" onClick={download} disabled={!rows.length || (notification && search.trim() !== filter)}>
        下載目前清單 CSV
      </Button>
    </form>
    {notification && text && !isUuid(text) && <p role="alert">請輸入完整的通知編號。</p>}
    {downloadError && <p role="alert">無法下載目前清單，請重試。</p>}
    {busy && <p role="status">正在讀取{spec.title}…</p>}
    {error && <p role="alert">{error}</p>}
    {state && <>
      {state.partial && <p role="status">僅顯示最近的部分資料。</p>}
      {notification && filter && <p>已篩選通知編號 {filter}</p>}
      {!rows.length ? <p>{state.rows.length || filter ? '找不到符合條件的紀錄。' : '目前沒有紀錄。'}</p> :
        <div className={styles.scroll} role="region" tabIndex={0} aria-label={spec.title + '表格'}>
          <table className={styles.table}>
            <thead><tr>{spec.columns.map(label => <th scope="col" key={label}>{label}</th>)}
              {courses && <th scope="col">管理</th>}
            </tr></thead>
            <tbody>{rows.map(row => <tr key={row.id}>
              {row.cells.map((cell, index) => <td key={spec.columns[index]}>{cell}</td>)}
              {courses && <td>{management(row)}</td>}
            </tr>)}</tbody>
          </table>
        </div>}
    </>}
  </section>;
}
