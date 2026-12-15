'use client';

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/components/AuthGuard';
import { SiteShell } from '@/components/SiteShell';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import { Button } from '@/components/ui/Button';
import { useNuniSession } from '@/features/nuni/Session';
import { adminAnnouncementsSection, canSeeSchoolAnnouncementAdmin } from '@/lib/adminNav';
import {
  hideOperatorAnnouncement,
  listOperatorAnnouncements,
  upsertOperatorAnnouncement,
} from '@/lib/platformOversightClient';
import { campusServiceHref } from '@/lib/campusNavigationLinks';
import type { Announcement } from '@/lib/firebase';
import {
  ANNOUNCEMENT_BATCH_LIMIT,
  announcementPublicHref,
  announcementsCsv,
  bulkUpdateSchoolAnnouncements,
  deleteSchoolAnnouncement,
  isDefiniteAnnouncementRefusal,
  listSchoolAnnouncementsForAdmin,
  matchesAnnouncementSearch,
  type AnnouncementBatchAction,
} from '@/lib/schoolAnnouncementsAdmin';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { useSchoolRoleState } from '@/lib/useSchoolRole';
import { AnnouncementAdminForm } from './AnnouncementAdminForm';
import styles from './announcementsAdmin.module.css';

type ListState =
  | { status: 'loading'; schoolId: string }
  | { status: 'ready'; schoolId: string; items: Announcement[] }
  | { status: 'failed'; schoolId: string; message: string };

type PendingAction =
  | { kind: 'delete'; item: Announcement }
  | { kind: 'batch'; action: AnnouncementBatchAction; ids: string[] };

type ActionResult = {
  tone: 'done' | 'failed' | 'unknown' | 'blocked';
  title: string;
  message?: string;
  rows: Array<[string, string]>;
};

const batchLabels: Record<AnnouncementBatchAction, { confirm: string; button: string; op: string }> = {
  pin: { confirm: '確認批次置頂', button: '確認設為置頂', op: '設為置頂' },
  unpin: { confirm: '確認批次取消置頂', button: '確認取消置頂', op: '取消置頂' },
  delete: { confirm: '確認刪除篩選公告', button: '確認刪除', op: '刪除' },
};

function downloadCsv(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob(['\uFEFF' + text], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function formatPublishedAt(value: string): string {
  if (!value) return '尚未標示時間';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return date.toLocaleString('zh-TW', { dateStyle: 'medium', timeStyle: 'short' });
}

export function SchoolAnnouncementsAdmin() {
  const { user, loading: authLoading } = useAuth();
  const nuni = useNuniSession();
  const operator = !nuni.loading && nuni.session?.isPlatformOperator === true;
  const campus = useCampusBrowseContext();
  const schoolId = campus.schoolId;
  const readySchool = campus.status === 'ready' && Boolean(schoolId);
  const membership = useSchoolRoleState(
    !operator && !authLoading && readySchool ? user?.uid : null,
    schoolId,
  );
  const allowed =
    operator || (membership.status === 'ready' && canSeeSchoolAnnouncementAdmin(membership.role));
  const publicHref = `/announcements${campus.schoolSearch}`;
  const recovery = (
    <div className={styles.actions}>
      <Button type="button" variant="outline" onClick={membership.retry}>
        重新確認權限
      </Button>
      <Link href={publicHref}>查看公開公告</Link>
    </div>
  );

  return (
    <SiteShell
      title={adminAnnouncementsSection.heading}
      schoolName={readySchool ? campus.schoolName : undefined}
    >
      <div className={styles.page}>
        <header className={styles.intro}>
          <h1>{adminAnnouncementsSection.heading}</h1>
        </header>

        {nuni.loading || authLoading ? (
          <p className={styles.status} role="status">
            正在確認登入狀態…
          </p>
        ) : !user && !operator ? (
          <SignInPrompt>
            <section className={styles.gate}>
              <h2>請先登入</h2>
              <p>登入具校管或內容編輯身分的帳號後，即可在網頁發布與編輯校園公告。</p>
              <Link
                href={`/login?returnUrl=${encodeURIComponent(`/admin/announcements${campus.schoolSearch}`)}`}
              >
                前往登入
              </Link>
            </section>
          </SignInPrompt>
        ) : campus.status === 'loading' ? (
          <p className={styles.status} role="status">
            正在確認所選校園…
          </p>
        ) : campus.status === 'error' ? (
          <section className={styles.gate}>
            <h2>無法取得校園目錄</h2>
            <p>請稍後再試，或先到首頁重新選擇學校。</p>
            <Link href="/">返回今天</Link>
          </section>
        ) : !readySchool ? (
          <section className={styles.gate}>
            <h2>先選擇一所學校</h2>
            <p>校園公告會寫入目前所選學校。請先選擇學校後再回來發布。</p>
            <Link href="/">返回今天並選擇學校</Link>
          </section>
        ) : !operator && membership.status === 'loading' ? (
          <section className={styles.gate}>
            <p className={styles.status} role="status">
              正在確認校管權限…
            </p>
            <p>取得目前學校的確認前，暫停編輯。也可以先查看公開公告。</p>
            {recovery}
          </section>
        ) : !operator && membership.status === 'error' ? (
          <section className={styles.gate}>
            <h2>暫時無法確認校管權限</h2>
            <p role="alert">目前無法讀取你的校內資格，請重新確認。</p>
            {recovery}
          </section>
        ) : !allowed ? (
          <section className={styles.gate}>
            <h2>目前帳號無法管理公告</h2>
            <p>這個帳號需要取得目前學校的公告管理權限。若校方剛完成指派，可以重新確認。</p>
            {recovery}
          </section>
        ) : (
          <AuthorizedAnnouncementsWorkspace
            key={JSON.stringify([operator ? nuni.session?.platformAccountId : user?.uid, schoolId])}
            schoolId={schoolId!}
            schoolName={campus.schoolName}
            operatorContext={operator ? nuni.session?.context : null}
          />
        )}
      </div>
    </SiteShell>
  );
}

/** Editing and pending callbacks belong to this account and campus only. */
function AuthorizedAnnouncementsWorkspace({
  schoolId,
  schoolName,
  operatorContext,
}: {
  schoolId: string;
  schoolName: string;
  operatorContext: string | null | undefined;
}) {
  const [list, setList] = useState<ListState | null>(null);
  const [editing, setEditing] = useState<Announcement | null>(null);
  const [search, setSearch] = useState('');
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  // Writes are scoped to this school/mount only: a list reload must not drop their receipt.
  const writeScope = useRef(0);
  const mounted = useRef(false);
  const reload = useCallback(async () => {
    if (!mounted.current) return;
    const request = ++generation.current;
    setList({ status: 'loading', schoolId });
    try {
      const items = operatorContext
        ? await listOperatorAnnouncements(operatorContext, schoolId)
        : await listSchoolAnnouncementsForAdmin(schoolId);
      if (!mounted.current || request !== generation.current) return;
      setList({ status: 'ready', schoolId, items });
    } catch (failure) {
      if (!mounted.current || request !== generation.current) return;
      setList({
        status: 'failed',
        schoolId,
        message:
          failure instanceof Error && failure.message.trim() ? failure.message : '無法載入公告列表',
      });
    }
  }, [schoolId]);

  useLayoutEffect(() => {
    let active = true;
    mounted.current = true;
    void Promise.resolve().then(() => {
      if (active) void reload();
    });
    return () => {
      active = false;
      mounted.current = false;
      generation.current += 1;
      writeScope.current += 1;
    };
  }, [reload]);

  const searching = search.trim().length > 0;
  const filtered = useMemo(
    () =>
      list?.status === 'ready'
        ? list.items.filter((item) => matchesAnnouncementSearch(item, search))
        : [],
    [list, search],
  );

  const requestBatch = (action: AnnouncementBatchAction) => {
    const ids = filtered.map((item) => item.id);
    setResult(null);
    if (ids.length > ANNOUNCEMENT_BATCH_LIMIT) {
      setResult({
        tone: 'blocked',
        title: '單次公告操作超過上限',
        message: '請縮小篩選範圍後再執行。這批操作尚未送出。',
        rows: [
          ['符合篩選', `${ids.length} 則`],
          ['單次上限', `${ANNOUNCEMENT_BATCH_LIMIT} 則`],
        ],
      });
      return;
    }
    setPending({ kind: 'batch', action, ids });
  };

  const runPending = async () => {
    if (!pending || busy) return;
    const request = writeScope.current;
    const target = pending;
    setBusy(true);
    try {
      if (target.kind === 'delete') {
        if (operatorContext) {
          await hideOperatorAnnouncement(operatorContext, {
            schoolId,
            announcementId: target.item.id,
          });
        } else {
          await deleteSchoolAnnouncement({ schoolId, announcementId: target.item.id });
        }
      } else if (operatorContext) {
        throw new Error('平台管理員請逐則處理公告');
      } else {
        await bulkUpdateSchoolAnnouncements({
          schoolId,
          announcementIds: target.ids,
          action: target.action,
        });
      }
      if (!mounted.current || request !== writeScope.current) return;
      setPending(null);
      if (target.kind === 'delete' && editing?.id === target.item.id) setEditing(null);
      setResult(
        target.kind === 'delete'
          ? { tone: 'done', title: '公告已刪除', rows: [['公告', target.item.title]] }
          : {
              tone: 'done',
              title: '批次公告操作已完成',
              rows: [
                ['處理筆數', `${target.ids.length} 則`],
                ['範圍', searching ? '已載入公告中符合搜尋的項目' : '目前已載入的公告'],
              ],
            },
      );
      void reload();
    } catch (failure) {
      if (!mounted.current || request !== writeScope.current) return;
      setPending(null);
      setResult(
        isDefiniteAnnouncementRefusal(failure)
          ? {
              tone: 'failed',
              title: '公告更新未完成',
              message: '這次操作未被接受，請確認權限後再試。',
              rows: [],
            }
          : {
              tone: 'unknown',
              title: '公告更新結果待確認',
              message: '先核對公告清單，再決定是否重送。',
              rows: [],
            },
      );
    } finally {
      if (mounted.current && request === writeScope.current) setBusy(false);
    }
  };

  const refreshAfterResult = async () => {
    setResult(null);
    await reload();
  };

  const exportFiltered = () => {
    setResult(null);
    try {
      downloadCsv(announcementsCsv(filtered), `本校公告-${schoolId}.csv`);
      setResult({
        tone: 'done',
        title: '公告 CSV 已準備',
        rows: [
          ['內容', `${filtered.length} 則公告`],
          ['檔案範圍', searching ? '已載入公告中符合搜尋的項目' : '目前已載入的公告'],
        ],
      });
    } catch {
      setResult({ tone: 'failed', title: '無法準備公告 CSV', rows: [] });
    }
  };

  return (
    <div className={styles.layout}>
      <AnnouncementAdminForm
        schoolId={schoolId}
        schoolName={schoolName}
        editing={editing}
        save={
          operatorContext
            ? (input) => upsertOperatorAnnouncement(operatorContext, input)
            : undefined
        }
        onCancelEdit={() => setEditing(null)}
        onSaved={() => {
          // Keep the receipt on screen; the operator leaves it with 完成 / 發布另一則.
          if (!mounted.current) return;
          void reload();
        }}
        onReread={() => void reload()}
      />
      <section className={styles.panel} aria-labelledby="announcement-list-heading">
        <div className={styles.toolbar}>
          <h2 id="announcement-list-heading">本校公告</h2>
          <Link
            href={campusServiceHref(
              '/announcements',
              new URLSearchParams({ schoolId: schoolId, campus: schoolId }).toString(),
            )}
          >
            查看公開公告列表
          </Link>
          <Button
            type="button"
            variant="ghost"
            onClick={() => void reload()}
            disabled={list?.status === 'loading'}
          >
            {list?.status === 'loading' ? '載入中…' : '重新整理'}
          </Button>
        </div>
        {list?.status === 'ready' && list.items.length > 0 ? (
          <div className={styles.filters}>
            <label className={styles.searchField}>
              <span className={styles.srOnly}>搜尋已載入的標題、內容、來源</span>
              <input
                type="search"
                value={search}
                placeholder="搜尋已載入的標題、內容、來源"
                aria-describedby="announcement-search-scope"
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            <span id="announcement-search-scope" className={styles.srOnly}>
              搜尋與批次操作只涵蓋已載入的 {list.items.length} 則公告
            </span>
            {searching ? (
              <p className={styles.meta} role="status">
                符合 {filtered.length} 則
              </p>
            ) : null}
          </div>
        ) : null}
        {result ? (
          <div
            className={result.tone === 'done' ? styles.receipt : styles.error}
            role={result.tone === 'done' ? 'status' : 'alert'}
          >
            <strong>{result.title}</strong>
            {result.message ? <p>{result.message}</p> : null}
            <SummaryRows rows={result.rows} />
            <div className={styles.actions}>
              {result.tone === 'unknown' ? (
                <Button type="button" variant="outline" onClick={() => void refreshAfterResult()}>
                  重新讀取公告
                </Button>
              ) : null}
              <Button type="button" variant="ghost" onClick={() => setResult(null)}>
                {result.tone === 'blocked' ? '返回調整篩選' : '返回公告管理'}
              </Button>
            </div>
          </div>
        ) : null}
        {pending ? (
          <div className={styles.confirm} role="group" aria-labelledby="announcement-confirm-title">
            <strong id="announcement-confirm-title">
              {pending.kind === 'delete' ? '刪除這則公告' : batchLabels[pending.action].confirm}
            </strong>
            {pending.kind === 'delete' ? (
              <SummaryRows
                rows={[
                  ['標題', pending.item.title],
                  ['學校', schoolName],
                ]}
              />
            ) : (
              <SummaryRows
                rows={[
                  ['操作', batchLabels[pending.action].op],
                  ['筆數', `${pending.ids.length} 則`],
                  ['範圍', searching ? '已載入公告中符合搜尋的項目' : '目前已載入的公告'],
                ]}
              />
            )}
            <div className={styles.actions}>
              <Button
                type="button"
                variant={
                  pending.kind === 'delete' || pending.action === 'delete' ? 'danger' : 'primary'
                }
                disabled={busy}
                loading={busy}
                aria-describedby={
                  pending.kind === 'delete' || pending.action === 'delete'
                    ? 'announcement-delete-effect'
                    : undefined
                }
                onClick={() => void runPending()}
              >
                {pending.kind === 'delete' ? '確認刪除' : batchLabels[pending.action].button}
              </Button>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => setPending(null)}>
                取消
              </Button>
            </div>
            <span id="announcement-delete-effect" className={styles.srOnly}>
              公告會從本校公告移除。自動同步的公告會留下刪除標記，避免下一輪同步重新建立。
            </span>
          </div>
        ) : null}
        {list?.status === 'loading' ? (
          <p className={styles.status} role="status">
            正在載入公告…
          </p>
        ) : list?.status === 'failed' ? (
          <div className={styles.error} role="alert">
            <strong>無法讀取本校公告</strong>
            <p>{list.message}</p>
            <Button type="button" variant="outline" onClick={() => void reload()}>
              重新讀取
            </Button>
          </div>
        ) : list?.status === 'ready' && list.items.length === 0 ? (
          <p className={styles.status}>尚無本校公告</p>
        ) : list?.status === 'ready' && filtered.length === 0 ? (
          <div className={styles.status} role="status">
            <strong>已載入公告中找不到結果</strong>
            <div className={styles.actions}>
              <Button type="button" variant="outline" onClick={() => setSearch('')}>
                清除搜尋
              </Button>
            </div>
          </div>
        ) : list?.status === 'ready' ? (
          <>
            <ul className={styles.list}>
              {filtered.map((item) => (
                <li className={styles.listItem} key={item.id}>
                  <div className={styles.listItemHeader}>
                    <strong>
                      {item.pinned ? '置頂 · ' : ''}
                      {item.title}
                    </strong>
                    <p className={styles.meta}>{formatPublishedAt(item.publishedAt)}</p>
                  </div>
                  <p className={styles.meta}>{item.source ? `來源：${item.source}` : '未標示來源'}</p>
                  <div className={styles.actions}>
                    <Button type="button" variant="outline" onClick={() => setEditing(item)}>
                      編輯
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      aria-label={`刪除「${item.title}」`}
                      disabled={busy || !!pending}
                      onClick={() => {
                        setResult(null);
                        setPending({ kind: 'delete', item });
                      }}
                    >
                      刪除
                    </Button>
                    <Link className={styles.meta} href={announcementPublicHref(item.id, schoolId)}>
                      查看公開頁
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
            <div
              className={styles.batch}
              role="group"
              aria-labelledby="announcement-batch-heading"
              hidden={!!operatorContext}
            >
              <h3 id="announcement-batch-heading">處理目前篩選的公告</h3>
              <div className={styles.actions}>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || !!pending}
                  onClick={() => requestBatch('pin')}
                >
                  全部設為置頂
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || !!pending}
                  onClick={() => requestBatch('unpin')}
                >
                  全部取消置頂
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy || !!pending}
                  onClick={() => requestBatch('delete')}
                >
                  刪除這 {filtered.length} 則
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={exportFiltered}
                >
                  匯出目前篩選結果
                </Button>
              </div>
            </div>
          </>
        ) : null}
      </section>
    </div>
  );
}

function SummaryRows({ rows }: { rows: Array<[string, string]> }) {
  if (rows.length === 0) return null;
  return (
    <dl className={styles.summaryRows}>
      {rows.map(([term, value]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
