'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/components/AuthGuard';
import { SiteShell } from '@/components/SiteShell';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import { Button } from '@/components/ui/Button';
import { DataTable } from '@/components/ui/DataTable';
import { PageTitle } from '@/components/ui/Headings';
import { Input } from '@/components/ui/Input';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard } from '@/components/ui/Summary';
import { WriteFlowActions } from '@/components/ui/WriteFlow';
import {
  SCHOOL_MEMBER_ROLE_LABELS,
  filterLoadedMembers,
  listSchoolMembersPage,
  updateSchoolMemberRole,
  type SchoolMemberRole,
  type SchoolMemberRow,
} from '@/lib/schoolMembersAdmin';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { useSchoolRoleState } from '@/lib/useSchoolRole';
import styles from './membersAdmin.module.css';

const ROLES: SchoolMemberRole[] = ['admin', 'editor', 'member'];

export function SchoolMembersAdmin() {
  const { user, loading: authLoading } = useAuth();
  const campus = useCampusBrowseContext();
  const schoolId = campus.schoolId;
  const readySchool = campus.status === 'ready' && Boolean(schoolId);
  const membership = useSchoolRoleState(!authLoading && readySchool ? user?.uid : null, schoolId);
  const allowed = membership.status === 'ready' && membership.role === 'admin';

  return (
    <SiteShell title="本校會員權限" schoolName={readySchool ? campus.schoolName : undefined}>
      <div className={styles.page}>
        <PageTitle title="本校會員權限" />
        {authLoading || (readySchool && membership.status === 'loading') ? (
          <StatusView kind="loading" title="正在確認管理權限…" />
        ) : !user ? (
          <SignInPrompt>
            <StatusView
              kind="unavailable"
              title="請先登入"
              action={{
                label: '前往登入',
                href: `/login?returnUrl=${encodeURIComponent(`/admin/members${campus.schoolSearch}`)}`,
              }}
            />
          </SignInPrompt>
        ) : campus.status === 'loading' ? (
          <StatusView kind="loading" title="正在確認所選校園…" />
        ) : !readySchool ? (
          <StatusView kind="unavailable" title="先選擇一所學校" action={{ label: '返回今天', href: '/' }} />
        ) : membership.status === 'error' ? (
          <StatusView kind="error" title="暫時無法確認管理權限" onRetry={membership.retry} retryLabel="重新確認權限" />
        ) : !allowed ? (
          <StatusView kind="unavailable" title="目前帳號無法管理會員權限" />
        ) : (
          <MembersWorkspace
            key={JSON.stringify([user.uid, schoolId])}
            selfUid={user.uid}
            schoolId={schoolId!}
            schoolName={campus.schoolName}
          />
        )}
      </div>
    </SiteShell>
  );
}

type ListState =
  | { status: 'loading' }
  | { status: 'ready'; rows: SchoolMemberRow[]; cursor: string | null; loadingMore: boolean; moreError: boolean }
  | { status: 'failed' };

type Panel =
  | null
  | { step: 'self'; member: SchoolMemberRow }
  | { step: 'choose'; member: SchoolMemberRow; role: SchoolMemberRole }
  | { step: 'review'; member: SchoolMemberRow; role: SchoolMemberRole }
  | { step: 'updating'; member: SchoolMemberRow; role: SchoolMemberRole }
  | { step: 'done'; member: SchoolMemberRow; role: SchoolMemberRole }
  | { step: 'unconfirmed'; member: SchoolMemberRow; role: SchoolMemberRole; message: string }
  | { step: 'gone'; member: SchoolMemberRow }
  | { step: 'denied'; member: SchoolMemberRow; message: string };

function roleChange(member: SchoolMemberRow, role: SchoolMemberRole) {
  return `${SCHOOL_MEMBER_ROLE_LABELS[member.role]} → ${SCHOOL_MEMBER_ROLE_LABELS[role]}`;
}

export function MembersWorkspace({
  selfUid,
  schoolId,
  schoolName,
}: {
  selfUid: string;
  schoolId: string;
  schoolName: string;
}) {
  const [list, setList] = useState<ListState>({ status: 'loading' });
  const [keyword, setKeyword] = useState('');
  const [panel, setPanel] = useState<Panel>(null);
  const [revision, setRevision] = useState(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setList({ status: 'loading' });
    listSchoolMembersPage(schoolId).then(
      (page) => {
        if (!cancelled) setList({ status: 'ready', rows: page.rows, cursor: page.nextCursor, loadingMore: false, moreError: false });
      },
      () => {
        if (!cancelled) setList({ status: 'failed' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [schoolId, revision]);

  const reload = useCallback(() => {
    setPanel(null);
    setRevision((n) => n + 1);
  }, []);

  async function loadMore() {
    if (list.status !== 'ready' || !list.cursor || list.loadingMore) return;
    const cursor = list.cursor;
    setList({ ...list, loadingMore: true, moreError: false });
    try {
      const page = await listSchoolMembersPage(schoolId, cursor);
      if (!mounted.current) return;
      setList((current) =>
        current.status === 'ready'
          ? { status: 'ready', rows: [...current.rows, ...page.rows], cursor: page.nextCursor, loadingMore: false, moreError: false }
          : current,
      );
    } catch {
      if (!mounted.current) return;
      setList((current) => (current.status === 'ready' ? { ...current, loadingMore: false, moreError: true } : current));
    }
  }

  async function applyChange(member: SchoolMemberRow, role: SchoolMemberRole) {
    setPanel({ step: 'updating', member, role });
    try {
      const confirmed = await updateSchoolMemberRole({ schoolId, targetUid: member.uid, role });
      if (!mounted.current) return;
      if (confirmed) {
        setPanel({ step: 'done', member, role });
        setList((current) =>
          current.status === 'ready'
            ? { ...current, rows: current.rows.map((row) => (row.uid === member.uid ? { ...row, role } : row)) }
            : current,
        );
      } else {
        setPanel({ step: 'unconfirmed', member, role, message: '伺服器沒有回傳更新結果' });
      }
    } catch (failure) {
      if (!mounted.current) return;
      const code = (failure as { code?: string } | null)?.code;
      if (code === 'functions/not-found' || code === 'not-found') setPanel({ step: 'gone', member });
      else if (code === 'functions/permission-denied' || code === 'permission-denied')
        // The server refused the change: nothing was written, so this is not "unconfirmed".
        setPanel({
          step: 'denied',
          member,
          message: failure instanceof Error && failure.message.trim() ? failure.message : '伺服器拒絕這次變更',
        });
      else
        setPanel({
          step: 'unconfirmed',
          member,
          role,
          message: failure instanceof Error && failure.message.trim() ? failure.message : '更新失敗',
        });
    }
  }

  if (panel) {
    const member = panel.member;
    switch (panel.step) {
      case 'self':
        return (
          <section aria-label="目前帳號的管理權限" aria-describedby="member-self-note">
            <SummaryCard
              title="目前帳號的管理權限"
              as="div"
              items={[
                { label: '帳號', value: member.displayName },
                { label: '角色', value: SCHOOL_MEMBER_ROLE_LABELS[member.role] },
              ]}
            >
              <p id="member-self-note" hidden>
                此處不提供變更自己的角色，伺服器也會拒絕管理員自行降權。
              </p>
              <WriteFlowActions primary={{ label: '返回會員名單', onClick: () => setPanel(null) }} />
            </SummaryCard>
          </section>
        );
      case 'choose':
        return (
          <SummaryCard
            title="變更本校會員權限"
            items={[
              { label: '會員', value: member.displayName },
              { label: '目前角色', value: SCHOOL_MEMBER_ROLE_LABELS[member.role] },
            ]}
          >
            <fieldset className={styles.roles}>
              <legend>新角色</legend>
              {ROLES.map((role) => (
                <label key={role} className={styles.role} data-selected={panel.role === role || undefined}>
                  <input
                    type="radio"
                    name="member-role"
                    value={role}
                    checked={panel.role === role}
                    onChange={() => setPanel({ ...panel, role })}
                  />
                  <span>{SCHOOL_MEMBER_ROLE_LABELS[role]}</span>
                </label>
              ))}
            </fieldset>
            <WriteFlowActions
              secondary={{ label: '取消', onClick: () => setPanel(null) }}
              primary={{
                label: '檢查權限變更',
                disabled: panel.role === member.role,
                onClick: () => setPanel({ step: 'review', member, role: panel.role }),
              }}
            />
          </SummaryCard>
        );
      case 'review':
        return (
          <SummaryCard
            title="確認會員權限變更"
            items={[
              { label: '學校', value: schoolName || schoolId },
              { label: '會員', value: member.displayName },
              { label: '角色變更', value: roleChange(member, panel.role) },
            ]}
          >
            <WriteFlowActions
              secondary={{ label: '取消', onClick: () => setPanel(null) }}
              primary={{ label: '確認變更', onClick: () => void applyChange(member, panel.role) }}
            />
          </SummaryCard>
        );
      case 'updating':
        return (
          <section role="status" aria-label="會員權限更新中">
            <SummaryCard
              title="會員權限更新中"
              items={[
                { label: '會員', value: member.displayName },
                { label: '變更', value: roleChange(member, panel.role) },
                { label: '狀態', value: <StatusPill status="processing" label="更新中" /> },
              ]}
            />
          </section>
        );
      case 'done':
        return (
          <section role="status" aria-label="會員權限已更新">
            <SummaryCard
              title="會員權限已更新"
              items={[
                { label: '會員', value: member.displayName },
                { label: '角色', value: SCHOOL_MEMBER_ROLE_LABELS[panel.role] },
                { label: '處理狀態', value: <StatusPill status="done" label="已儲存" /> },
              ]}
            >
              <WriteFlowActions primary={{ label: '返回會員名單', onClick: () => setPanel(null) }} />
            </SummaryCard>
          </section>
        );
      case 'unconfirmed':
        return (
          <section role="alert" aria-label="會員權限尚未確認更新">
            <SummaryCard
              title="會員權限尚未確認更新"
              items={[
                { label: '會員', value: member.displayName },
                { label: '目前顯示', value: SCHOOL_MEMBER_ROLE_LABELS[member.role] },
                { label: '錯誤', value: panel.message, tone: 'danger' },
              ]}
            >
              <WriteFlowActions
                secondary={{ label: '清除錯誤提示', onClick: () => setPanel(null) }}
                primary={{ label: '重新讀取會員', onClick: reload }}
              />
            </SummaryCard>
          </section>
        );
      case 'denied':
        return (
          <section role="alert" aria-label="目前帳號無法變更會員權限">
            <SummaryCard
              title="目前帳號無法變更會員權限"
              items={[
                { label: '會員', value: member.displayName },
                { label: '目前顯示', value: SCHOOL_MEMBER_ROLE_LABELS[member.role] },
                { label: '錯誤', value: panel.message, tone: 'danger' },
              ]}
            >
              <WriteFlowActions primary={{ label: '重新讀取會員名單', onClick: reload }} />
            </SummaryCard>
          </section>
        );
      case 'gone':
        return (
          <section role="alert" aria-label="會員已不在本校名單">
            <SummaryCard title="會員已不在本校名單" items={[{ label: '會員', value: member.displayName }]}>
              {/* ui-gate: allow-helper-copy 寫入結果：角色未更新 */}
              <p className={styles.note}>沒有更新這個帳號的角色。</p>
              <WriteFlowActions primary={{ label: '重新讀取會員名單', onClick: reload }} />
            </SummaryCard>
          </section>
        );
    }
  }

  if (list.status === 'loading') return <StatusView kind="loading" title="正在讀取會員名單…" />;
  if (list.status === 'failed')
    return <StatusView kind="error" title="會員列表尚未更新" onRetry={reload} retryLabel="重新讀取會員" />;

  const filtered = filterLoadedMembers(list.rows, keyword);
  const searching = keyword.trim().length > 0;

  return (
    <div className={styles.workspace}>
      <Input
        label="搜尋已載入的姓名、系所、UID、角色"
        inputSize="xl"
        type="search"
        value={keyword}
        onChange={(event) => setKeyword(event.target.value)}
      />
      {searching && filtered.length === 0 ? (
        <StatusView
          kind="empty"
          title="已載入會員中找不到結果"
          action={{ label: '清除搜尋', onClick: () => setKeyword('') }}
          secondaryAction={list.cursor ? { label: '載入更多會員', onClick: () => void loadMore() } : undefined}
        />
      ) : (
        <DataTable
          caption="本校會員"
          rows={filtered}
          getRowKey={(row) => row.uid}
          state={list.rows.length === 0 ? { kind: 'empty', title: '本校尚無會員' } : { kind: 'ready' }}
          onRowClick={(row) =>
            setPanel(row.uid === selfUid ? { step: 'self', member: row } : { step: 'choose', member: row, role: row.role })
          }
          columns={[
            { key: 'name', header: '會員', rowHeader: true, render: (row) => row.displayName },
            { key: 'department', header: '系所', render: (row) => row.department || '—' },
            {
              key: 'role',
              header: '角色',
              width: '200px',
              render: (row) =>
                row.uid === selfUid ? (
                  <StatusPill tone="brand" label={`目前帳號 · ${SCHOOL_MEMBER_ROLE_LABELS[row.role]}`} icon={false} />
                ) : (
                  SCHOOL_MEMBER_ROLE_LABELS[row.role]
                ),
            },
          ]}
        />
      )}
      {/* ui-gate: allow-helper-copy 只在搜尋時顯示符合數量 */}
      {searching ? <p className={styles.note} role="status">{`符合 ${filtered.length} 位`}</p> : null}
      {list.moreError ? <p className={styles.error} role="alert">載入更多會員失敗</p> : null}
      {list.cursor ? (
        <div className={styles.more}>
          <Button type="button" size="action" loading={list.loadingMore} disabled={list.loadingMore} onClick={() => void loadMore()}>
            載入更多會員
          </Button>
        </div>
      ) : null}
    </div>
  );
}
