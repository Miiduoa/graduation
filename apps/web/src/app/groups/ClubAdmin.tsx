'use client';
import { clubRoleLabel } from './clubService';
import { use, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { SiteShell } from '@/components/SiteShell';
import { useAuth } from '@/components/AuthGuard';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import { callClub, loadClubView, clubEnabled, type ClubView } from './clubService';
import { CampusIcon } from '@/components/CampusIcon';
import { buttonClassName } from '@/components/ui/Button';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { PageTitle, SectionHeading } from '@/components/ui/Headings';
import { TaskCard } from '@/components/ui/Rows';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { WorkbenchCard, WorkbenchColumns } from '@/features/workbench/Workbench';
import styles from './groups.module.css';
import { StateCard } from '@/components/ui/StateCard';
import { Button } from '@/components/ui/Button';
import { SummaryCard } from '@/components/ui/Summary';

type RoleChange = {
  targetUid: string;
  name: string;
  role: 'admin' | 'member';
  checked: boolean;
  status: 'confirm' | 'saving' | 'done' | 'failed';
};

export function ClubBoard({
  uid,
  schoolId,
  groupId,
}: {
  uid: string;
  schoolId: string;
  groupId: string;
}) {
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);
  const [view, setView] = useState<ClubView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const current = useRef(false);
  const requestId = useRef(0);
  const lock = useRef(false);
  const creationId = useRef<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const [roleChange, setRoleChange] = useState<RoleChange | null>(null);
  const [ownerOnly, setOwnerOnly] = useState(false);
  /** 角色：role 呼叫完成且重讀後角色一致才顯示已更新。 */
  async function saveRole(change: RoleChange) {
    if (lock.current) return;
    const id = ++requestId.current;
    const isLatest = () => current.current && id === requestId.current;
    lock.current = true;
    setBusy(true);
    setRoleChange({ ...change, status: 'saving' });
    try {
      await callClub(uid, schoolId, groupId, { action: 'role', targetUid: change.targetUid, role: change.role });
      const data = await callClub<ClubView>(uid, schoolId, groupId);
      if (!isLatest()) return;
      setView(data);
      const row = data.members.find((m) => m.id === change.targetUid);
      const expected = change.role === 'admin' ? '幹部' : '社員';
      setRoleChange({
        ...change,
        status: row && clubRoleLabel(row.role) === expected ? 'done' : 'failed',
      });
    } catch {
      if (isLatest()) setRoleChange({ ...change, status: 'failed' });
    } finally {
      if (isLatest()) {
        lock.current = false;
        setBusy(false);
      }
    }
  }
  useEffect(() => {
    current.current = true;
    const id = ++requestId.current;
    loadClubView(uid, schoolId, groupId).then(
      (data) => {
        if (current.current && id === requestId.current) setView(data);
      },
      (reason: Error) => {
        if (current.current && id === requestId.current) setError(reason.message);
      },
    );
    return () => {
      current.current = false;
    };
  }, [uid, schoolId, groupId]);
  async function perform(input: Record<string, unknown>, exported = false) {
    if (lock.current) return;
    const id = ++requestId.current;
    const isLatest = () => current.current && id === requestId.current;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result =
        input.action === 'read'
          ? ((await loadClubView(uid, schoolId, groupId)) as ClubView & { csv?: string })
          : await callClub<ClubView & { csv?: string }>(uid, schoolId, groupId, input);
      if (!isLatest()) return;
      if (exported && result.csv) {
        const url = URL.createObjectURL(new Blob([result.csv], { type: 'text/csv;charset=utf-8' }));
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = '社團名單與活動.csv';
        anchor.click();
        URL.revokeObjectURL(url);
      }
      const data =
        input.action === 'read' || exported
          ? result
          : await callClub<ClubView>(uid, schoolId, groupId);
      if (isLatest()) {
        setView(data);
        setNotice(data.rosterOnly ? '已重新讀取社員名單' : '已由伺服器確認');
      }
    } catch (reason) {
      if (isLatest()) {
        setView(null);
        setError(reason instanceof Error ? reason.message : '尚未確認，請重新整理');
      }
    } finally {
      if (isLatest()) {
        lock.current = false;
        setBusy(false);
      }
    }
  }
  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    creationId.current ??= crypto.randomUUID();
    void perform({
      action: 'create',
      eventId: creationId.current,
      title: data.get('title'),
      location: data.get('location'),
      startsAt: new Date(String(data.get('startsAt'))).getTime(),
      endsAt: new Date(String(data.get('endsAt'))).getTime(),
    });
  }
  const officer = view?.role === 'owner' || view?.role === 'admin';
  // Next event still to come (or under way), from real club events only.
  const nextEvent = view?.events
    .filter((e) => e.endsAt > clock)
    .sort((a, b) => a.startsAt - b.startsAt)[0];
  // 待辦工作 come only from data: registrations still waiting for check-in while an event runs.
  const tasks = (view?.events ?? []).filter(
    (e) =>
      clock >= e.startsAt &&
      clock <= e.endsAt &&
      (e.registrations ?? []).some((r) => !r.checkedIn),
  );
  const eventTime = (e: ClubView['events'][number]) =>
    `${formatClubTime(e.startsAt)}–${formatClubTime(e.endsAt)}・${e.location || '未指定地點'}`;
  return (
    <div className={styles.page}>
      {officer && (
        <PageTitle
          title="社團工作台"
          action={
            !view?.rosterOnly ? (
              <a className={buttonClassName({ variant: 'primary', size: 'action' })} href="#club-create">
                建立活動
              </a>
            ) : undefined
          }
        />
      )}
      <button className="btn" disabled={busy} onClick={() => void perform({ action: 'read' })}>
        重新整理
      </button>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!view && !error && <p role="status">正在讀取社團資料…</p>}
      {view && (
        <>
          {officer && !view.rosterOnly && (
            <WorkbenchColumns
              main={
                <WorkbenchCard labelledBy="club-next-event">
                  <SectionHeading id="club-next-event" title="下一場活動" />
                  {nextEvent ? (
                    <>
                      <p className={styles.clubHeroTitle}>{nextEvent.title}</p>
                      <p>{eventTime(nextEvent)}</p>
                      <a
                        className={buttonClassName({ variant: 'primary', size: 'action' })}
                        href={`#club-event-${nextEvent.id}`}
                      >
                        查看報名名單
                      </a>
                    </>
                  ) : (
                    <StatusView kind="empty" size="compact" headingLevel={3} title="目前沒有即將舉行的活動" />
                  )}
                </WorkbenchCard>
              }
              side={
                <>
                  <WorkbenchCard labelledBy="club-tasks">
                    <SectionHeading id="club-tasks" title="待辦工作" />
                    {tasks.length === 0 ? (
                      <StatusView kind="empty" size="compact" headingLevel={3} title="目前沒有待辦工作" />
                    ) : (
                      tasks.map((e) => (
                        <TaskCard
                          key={e.id}
                          title={`${e.title}・簽到`}
                          status={<StatusPill status="pending" />}
                          meta={`${formatClubTime(e.endsAt)} 前`}
                          href={`#club-event-${e.id}`}
                        />
                      ))
                    )}
                  </WorkbenchCard>
                  <WorkbenchCard labelledBy="club-manage">
                    <SectionHeading id="club-manage" title="社團管理" />
                    <EntryGroup label="社團管理">
                      <EntryRow name="社員與幹部" icon={<CampusIcon name="people" />} href="#club-roster" />
                      <EntryRow
                        name="社團公開頁"
                        icon={<CampusIcon name="community" />}
                        href={`/clubs/${encodeURIComponent(groupId)}`}
                      />
                    </EntryGroup>
                  </WorkbenchCard>
                </>
              }
            />
          )}
          {officer && (
            <button
              className="btn"
              disabled={busy}
              onClick={() => void perform({ action: 'export' }, true)}
            >
              匯出社員與活動 CSV
            </button>
          )}
          {officer && clubRoleLabel(view.role) !== '社長' && !ownerOnly ? (
            <button className="btn" type="button" onClick={() => setOwnerOnly(true)}>
              調整社團幹部
            </button>
          ) : null}
          {ownerOnly ? (
            <section data-testid="club-role-owner-only">
              <SummaryCard
                title="只有社長能調整幹部"
                headingLevel={2}
                titleAccessory={<StatusPill label="無權限" tone="warning" />}
                items={[{ label: '存取狀態', value: '目前身分為幹部，無法調整其他社員的管理角色。' }]}
              />
              <div className={styles.actions}>
                <Button size="action" variant="secondary" onClick={() => setOwnerOnly(false)}>
                  返回工作台
                </Button>
                <Button
                  size="action"
                  variant="primary"
                  onClick={() => {
                    setOwnerOnly(false);
                    void perform({ action: 'read' });
                  }}
                >
                  重新確認權限
                </Button>
              </div>
            </section>
          ) : null}
          {roleChange ? (
            <section data-testid="club-role-change">
              <SummaryCard
                title={
                  roleChange.status === 'done'
                    ? '社團角色已更新'
                    : roleChange.status === 'failed'
                      ? '調整社團幹部未完成'
                      : '確認調整社團幹部'
                }
                headingLevel={2}
                titleAccessory={
                  roleChange.status === 'done' ? (
                    <StatusPill status="done" label="已更新" />
                  ) : roleChange.status === 'failed' ? (
                    <StatusPill status="error" />
                  ) : undefined
                }
                items={[
                  { label: '社員', value: roleChange.name },
                  { label: '角色', value: roleChange.role === 'admin' ? '幹部' : '社員' },
                  ...(roleChange.status === 'done' ? [{ label: '處理狀態', value: '社團角色已更新' }] : []),
                ]}
              >
                {roleChange.status === 'failed' ? (
                  <p role="alert">這次變更未完成，請核對內容與目前狀態。</p>
                ) : null}
                {roleChange.status === 'confirm' || roleChange.status === 'saving' ? (
                  <label>
                    <input
                      type="checkbox"
                      checked={roleChange.checked}
                      disabled={roleChange.status === 'saving'}
                      onChange={(event) => setRoleChange({ ...roleChange, checked: event.target.checked })}
                    />
                    我已核對內容
                  </label>
                ) : null}
              </SummaryCard>
              <div className={styles.actions}>
                {roleChange.status === 'done' ? (
                  <Button size="action" variant="secondary" onClick={() => setRoleChange(null)}>
                    返回社員名單
                  </Button>
                ) : roleChange.status === 'failed' ? (
                  <>
                    <Button
                      size="action"
                      variant="secondary"
                      onClick={() => {
                        setRoleChange(null);
                        void perform({ action: 'read' });
                      }}
                    >
                      查詢目前狀態
                    </Button>
                    <Button
                      size="action"
                      variant="primary"
                      onClick={() => setRoleChange({ ...roleChange, checked: false, status: 'confirm' })}
                    >
                      返回修改
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      size="action"
                      variant="secondary"
                      disabled={roleChange.status === 'saving'}
                      onClick={() => setRoleChange(null)}
                    >
                      返回修改
                    </Button>
                    <Button
                      size="action"
                      variant="primary"
                      loading={roleChange.status === 'saving'}
                      disabled={!roleChange.checked || roleChange.status === 'saving'}
                      onClick={() => void saveRole(roleChange)}
                    >
                      確認調整
                    </Button>
                  </>
                )}
              </div>
            </section>
          ) : null}
          <h2 id="club-roster">社員名單</h2>
          {view.members.length === 0 ? (
            <p>尚無社員</p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className={styles.roster}>
                <thead>
                  <tr>
                    <th>姓名</th>
                    <th>角色</th>
                    {officer && (
                      <>
                        <th>學號</th>
                        <th>電話</th>
                      </>
                    )}
                    {clubRoleLabel(view.role) === '社長' && <th>幹部設定</th>}
                  </tr>
                </thead>
                <tbody>
                  {view.members.map((m) => (
                    <tr key={m.id}>
                      <td>{m.name}</td>
                      <td>{clubRoleLabel(m.role)}</td>
                      {officer && (
                        <>
                          <td>{m.studentId || '未提供'}</td>
                          <td>{m.phone || '未提供'}</td>
                        </>
                      )}
                      {clubRoleLabel(view.role) === '社長' && (
                        <td>
                          {clubRoleLabel(m.role) !== '社長' && (
                            <button
                              className="btn"
                              disabled={busy}
                              onClick={() =>
                                setRoleChange({
                                  targetUid: m.id,
                                  name: m.name,
                                  role: clubRoleLabel(m.role) === '幹部' ? 'member' : 'admin',
                                  checked: false,
                                  status: 'confirm',
                                })
                              }
                            >
                              {clubRoleLabel(m.role) === '幹部' ? '改為社員' : '設為幹部'}
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {officer && (
            <form
              ref={form}
              id="club-create"
              className={styles.compose}
              onSubmit={create}
              aria-labelledby="club-create-heading"
            >
              <h2 id="club-create-heading">建立活動</h2>
              <label className={styles.field}>
                活動名稱
                <input name="title" required maxLength={120} />
              </label>
              <label className={styles.field}>
                地點
                <input name="location" maxLength={200} />
              </label>
              <label className={styles.field}>
                開始時間
                <input name="startsAt" type="datetime-local" required />
              </label>
              <label className={styles.field}>
                結束時間
                <input name="endsAt" type="datetime-local" required />
              </label>
              <button className="btn" disabled={busy} type="submit">
                建立活動
              </button>
              <button
                className="btn"
                disabled={busy}
                type="button"
                onClick={() => {
                  creationId.current = null;
                  form.current?.reset();
                  setNotice('可開始填寫另一場活動');
                }}
              >
                填寫另一場活動
              </button>
            </form>
          )}
          {view.rosterOnly ? (
            <StatusView
              kind="unavailable"
              size="compact"
              title="活動管理暫時無法使用"
              details={[{ label: '服務狀態', value: '僅能查閱社員名單' }]}
            />
          ) : (
            <>
              <h2>近期活動</h2>
              {view.events.length === 0 && <p>尚無活動</p>}
              {view.events.map((e) => (
                <article className={styles.group} key={e.id} id={`club-event-${e.id}`}>
                  <h3>{e.title}</h3>
                  <p>
                    {new Date(e.startsAt).toLocaleString('zh-TW')} —{' '}
                    {new Date(e.endsAt).toLocaleString('zh-TW')} · {e.location || '未指定地點'}
                  </p>
                  <p>
                    報名 {e.registered} 人 · 簽到 {e.checkedIn} 人 · 簽到率{' '}
                    {e.registered
                      ? `${Math.round((e.checkedIn / e.registered) * 100)}%`
                      : '尚無報名'}
                  </p>
                  <p>我的狀態：{e.myCheckIn ? '已簽到' : e.mine ? '已報名' : '未報名'}</p>
                  <button
                    className="btn"
                    disabled={busy || clock >= e.startsAt}
                    onClick={() =>
                      void perform({ action: e.mine ? 'cancel' : 'register', eventId: e.id })
                    }
                  >
                    {e.mine ? '取消報名' : '報名'}
                  </button>
                  {officer && (
                    <ul>
                      {e.registrations?.map((r) => (
                        <li key={r.uid}>
                          {view.members.find((m) => m.id === r.uid)?.name} ·{' '}
                          {r.checkedIn ? (
                            '已簽到'
                          ) : (
                            <button
                              className="btn"
                              disabled={busy || clock < e.startsAt || clock > e.endsAt}
                              onClick={() =>
                                void perform({ action: 'checkIn', eventId: e.id, targetUid: r.uid })
                              }
                            >
                              確認簽到
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </article>
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}
function formatClubTime(value: number): string {
  return new Date(value).toLocaleString('zh-TW', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
export function ClubAdmin({
  groupId,
  searchParams,
}: {
  groupId: string;
  searchParams?: Promise<{ school?: string; schoolId?: string; campus?: string }>;
}) {
  const params = searchParams ? use(searchParams) : undefined;
  const { school, ready } = useBrowsingSchoolPageContext(params);
  const { user, loading } = useAuth();
  return (
    <SiteShell title="社團後台" schoolName={ready ? school.name : undefined}>
      {!clubEnabled() ? (
        <StateCard
          kind="unavailable"
          title="本校尚未開放社團管理"
          rows={[{ label: '服務狀態', value: '校方尚未開啟社團管理服務' }]}
          secondaryAction={{ label: '返回工作台', href: '/clubs' }}
        />
      ) : !ready ? (
        <SchoolScopePlaceholder />
      ) : loading ? (
        <p>正在確認帳號…</p>
      ) : !user ? (
        <SignInPrompt>
          <Link href="/login">請先登入</Link>
        </SignInPrompt>
      ) : (
        <ClubBoard
          key={JSON.stringify([user.uid, school.id, groupId])}
          uid={user.uid}
          schoolId={school.id}
          groupId={groupId}
        />
      )}
    </SiteShell>
  );
}
