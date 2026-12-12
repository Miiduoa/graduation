'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { NuniError } from '@campus/shared/src/nuni';
import { SiteShell } from '@/components/SiteShell';
import { Button } from '@/components/ui/Button';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { StatusPill } from '@/components/ui/StatusPill';
import { SummaryCard } from '@/components/ui/Summary';
import { AdminHeader } from '@/features/admin/AdminHeader';
import {
  AdminSchoolPeople,
  SCHOOL_ADMIN_PATH,
  type SchoolPeopleTransport,
} from '@/features/admin/AdminSchoolPeople';
import type { SchoolInvitesDoor } from '@/features/admin/AdminSchoolInvites';
import { adminError } from '@/features/admin/api';
import { useNuniSession } from '@/features/nuni/Session';
import { loginHref } from '@/lib/navigation';
import { SCHOOL_TENANT } from '@/lib/schoolRoles';
import common from '@/app/servicePages.module.css';
import styles from '@/features/admin/Admin.module.css';
import {
  parseSchoolAdminWorkspace,
  schoolAdminJson,
  schoolAdminRequest,
  type SchoolAdminWorkspace,
} from './api';
import { SchoolAdminSettings } from './SchoolAdminSettings';
import { SchoolAdminStores } from './SchoolAdminStores';

const SIGN_IN_HREF = loginHref(SCHOOL_ADMIN_PATH);

/**
 * Where a school's own administrator works. They sign in with the Google
 * account a platform operator (or another administrator) added to the school;
 * there is no separate password and nothing to register.
 */
export function SchoolAdminConsole() {
  const auth = useNuniSession();
  return (
    <SiteShell
      header={<AdminHeader label="學校管理" />}
      title={auth.session ? undefined : '學校管理'}
    >
      {auth.session ? (
        <Console
          key={`${auth.session.platformAccountId}:${auth.session.context}`}
          context={auth.session.context}
          suspended={auth.loading || auth.pendingLogout}
          operator={auth.session.isPlatformOperator}
        />
      ) : auth.loading ? (
        <p role="status" className={common.loading}>
          正在確認登入狀態…
        </p>
      ) : (
        <section className={`${common.stateCard} ${styles.gateCard}`}>
          <p className={styles.eyebrow}>學校管理員</p>
          <h2>請先登入</h2>
          <p>
            {auth.error ||
              '用平台營運人員替你加入學校時填的那個 Google 帳號登入。不需要另外註冊或設定密碼。'}
          </p>
          <div className={common.actions}>
            <Link className={styles.link} href={SIGN_IN_HREF}>
              用 Google 帳號登入
            </Link>
            {auth.error && <Button onClick={() => void auth.refresh()}>重新確認</Button>}
          </div>
        </section>
      )}
    </SiteShell>
  );
}

type Loaded =
  | { status: 'loading' }
  | { status: 'ready'; workspace: SchoolAdminWorkspace }
  | { status: 'no-role' }
  | { status: 'error'; message: string };

function Console({
  context,
  suspended,
  operator,
}: {
  context: string;
  suspended: boolean;
  operator: boolean;
}) {
  // A link from the home page may name one school; the server still checks the role.
  const [tenantId, setTenantId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const wanted = new URLSearchParams(window.location.search).get('tenantId');
    return wanted && SCHOOL_TENANT.test(wanted) ? wanted : null;
  });
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{
    key: string;
    tenantId: string | null;
    value: Loaded;
  } | null>(null);
  // Set when a link named a school this account cannot manage (Figma R323).
  const [lockedFrom, setLockedFrom] = useState(false);
  const [peopleDirty, setPeopleDirty] = useState(false);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const unsaved = peopleDirty || settingsDirty;
  const key = `${tenantId ?? ''}:${revision}`;
  useEffect(() => {
    if (suspended) return;
    const controller = new AbortController();
    let live = true;
    const settle = (value: Loaded) => {
      if (live) setState({ key, tenantId, value });
    };
    schoolAdminRequest(
      tenantId ? `workspace?tenantId=${encodeURIComponent(tenantId)}` : 'workspace',
      context,
      undefined,
      controller.signal,
    )
      .then((result) => {
        if (result.status === 401) {
          window.location.replace(SIGN_IN_HREF);
          return;
        }
        if (result.status === 403 && result.body.error === 'SCHOOL_ROLE_REQUIRED')
          return settle({ status: 'no-role' });
        // An old link to a school this account no longer works for: open their own school.
        if (
          tenantId &&
          result.status === 403 &&
          result.body.error === 'SCHOOL_ADMIN_TENANT_LOCKED'
        ) {
          if (live) {
            setLockedFrom(true);
            setTenantId(null);
          }
          return;
        }
        if (!result.ok)
          return settle({
            status: 'error',
            message: adminError(
              new NuniError(
                result.status,
                typeof result.body.error === 'string' ? result.body.error : 'REQUEST_FAILED',
              ),
            ),
          });
        settle({ status: 'ready', workspace: parseSchoolAdminWorkspace(result.body) });
      })
      .catch((failure) => settle({ status: 'error', message: adminError(failure) }));
    return () => {
      live = false;
      controller.abort();
    };
  }, [context, tenantId, revision, suspended, key]);
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  const reload = useCallback(() => setRevision((value) => value + 1), []);
  const current: Loaded = state?.key === key ? state.value : { status: 'loading' };
  // Keep the last good page on screen while it refreshes after a change, but never
  // show one school's page while another is being opened.
  const shown =
    current.status === 'loading' && state?.tenantId === tenantId && state.value.status === 'ready'
      ? state.value
      : current;
  const school = shown.status === 'ready' ? shown.workspace.school : null;
  const transport = useMemo<SchoolPeopleTransport | null>(
    () =>
      school
        ? {
            bind: (input) =>
              schoolAdminRequest('people/bind', context, { ...input, tenantId: school.tenantId }),
            act: (personId, action, input) =>
              schoolAdminRequest(`people/${encodeURIComponent(personId)}/${action}`, context, {
                ...input,
                tenantId: school.tenantId,
              }),
            signInHref: () => SIGN_IN_HREF,
          }
        : null,
    [school, context],
  );
  const canHoldRoles =
    shown.status === 'ready' && shown.workspace.capabilities.includes('school-invites');
  const invitesTenant = canHoldRoles && school ? school.tenantId : null;
  const invitesDoor = useMemo<SchoolInvitesDoor | undefined>(
    () =>
      invitesTenant
        ? {
            request: schoolAdminJson,
            listPath: `invites?tenantId=${encodeURIComponent(invitesTenant)}`,
            invitePath: 'invites',
            revokePath: (inviteId) => `invites/${encodeURIComponent(inviteId)}/revoke`,
            revokeInput: { tenantId: invitesTenant },
          }
        : undefined,
    [invitesTenant],
  );

  if (suspended || shown.status === 'loading')
    return (
      <p role="status" className={common.loading}>
        正在讀取你的學校…
      </p>
    );

  if (shown.status === 'no-role')
    return (
      <section className={`${common.stateCard} ${styles.gateCard}`} aria-labelledby="school-scope-none">
        <h2 id="school-scope-none">尚未加入學校管理範圍</h2>
        <SummaryCard
          as="div"
          items={[{ label: '存取狀態', value: '目前帳號沒有可管理的學校' }]}
        />
        <div className={common.actions}>
          <Button
            variant="primary"
            onClick={reload}
            aria-describedby="school-scope-none-hint"
          >
            重新確認權限
          </Button>
          <span id="school-scope-none-hint" hidden>
            學校管理員的身分要由平台營運人員或學校現有的管理員，用你的 Google 信箱加入
          </span>
          {operator && (
            <Link className={styles.link} href="/admin">
              前往平台管理
            </Link>
          )}
        </div>
      </section>
    );

  if (shown.status === 'error')
    return (
      <section className={`${common.stateCard} ${styles.gateCard}`}>
        <h2>目前讀不到學校資料</h2>
        <p role="alert">{shown.message}</p>
        <div className={common.actions}>
          <Button onClick={reload}>重新讀取</Button>
        </div>
      </section>
    );

  const { workspace } = shown;
  const isAdmin = workspace.school.role === 'school_admin';
  const canEditSchool = isAdmin && workspace.capabilities.includes('school-detail');
  const canManageStores = isAdmin && workspace.capabilities.includes('school-merchants');
  return (
    <div className={styles.stack}>
      <header className={styles.workspaceHeader}>
        <h1 className={styles.workspaceTitle}>{workspace.school.schoolName}</h1>
      </header>

      {lockedFrom && (
        <SummaryCard
          title="無法管理其他學校"
          titleAccessory={<StatusPill status="error" label="未授權" />}
          items={[
            {
              label: '存取狀態',
              value: `此帳號僅獲授權管理${workspace.schools.map((item) => item.schoolName).join('、')}`,
            },
          ]}
        />
      )}

      {workspace.schools.length > 1 && (
        <section className={styles.panel} aria-labelledby="school-scope-list">
          <h2 id="school-scope-list">我的學校管理範圍</h2>
          <EntryGroup label="我的學校管理範圍">
            {workspace.schools.map((item) => (
              <EntryRow
                key={item.tenantId}
                name={item.schoolName}
                selected={item.tenantId === workspace.school.tenantId}
                srHint={item.role === 'school_admin' ? '學校管理員' : '學校職員'}
                trailing={
                  item.role === 'school_admin' ? (
                    <StatusPill status="done" label="有效" />
                  ) : (
                    <StatusPill label="唯讀" tone="neutral" />
                  )
                }
                onClick={() => {
                  if (item.tenantId === workspace.school.tenantId) return;
                  if (unsaved && !window.confirm('目前有尚未送出的內容。確定要切換學校並捨棄嗎？'))
                    return;
                  setLockedFrom(false);
                  setTenantId(item.tenantId);
                }}
              />
            ))}
          </EntryGroup>
        </section>
      )}

      <SummaryCard
        title={isAdmin ? '我的身分' : '學校職員工作範圍'}
        items={[
          { label: '學校', value: workspace.school.schoolName },
          { label: '學校代號', value: workspace.school.tenantId },
          { label: '角色', value: isAdmin ? '學校管理員' : '學校職員' },
          ...(isAdmin
            ? workspace.people
              ? [
                  {
                    label: '開通狀態',
                    value:
                      workspace.people.tenantState === 'open' ? (
                        <StatusPill status="done" label="已開通" />
                      ) : workspace.people.tenantState === 'suspended' ? (
                        <StatusPill status="cancelled" label="已關閉" />
                      ) : (
                        <StatusPill status="pending" label="尚未開通" />
                      ),
                  },
                ]
              : []
            : [{ label: '人員管理', value: '未授權' }]),
        ]}
      />

      {isAdmin && workspace.people && transport ? (
        <section className={styles.panel} aria-label="校方人員管理">
          <AdminSchoolPeople
            key={workspace.school.tenantId}
            transport={transport}
            invitesDoor={invitesDoor}
            context={context}
            tenantId={workspace.school.tenantId}
            schoolName={workspace.school.schoolName}
            people={{
              value: workspace.people,
              loading: current.status === 'loading',
              reload,
            }}
            canEdit
            disabled={false}
            showSignInGuide={false}
            onChanged={reload}
            onDraftChange={setPeopleDirty}
          />
          <p className={styles.muted}>
            {invitesDoor
              ? '同事還沒登入過 nuni 也可以先保留身分，等他第一次用那個 Google 帳號登入後生效。'
              : '要新增的同事必須先用自己的 Google 帳號登入 nuni 一次。'}
            把他設為學校管理員後，他也可以到這一頁（
            <code>{SCHOOL_ADMIN_PATH}</code>）管理校方人員。
          </p>
        </section>
      ) : null}

      {canEditSchool && (
        <SchoolAdminSettings
          key={`settings:${workspace.school.tenantId}`}
          tenantId={workspace.school.tenantId}
          context={context}
          onSaved={reload}
          onDraftChange={setSettingsDirty}
        />
      )}
      {canManageStores && (
        <SchoolAdminStores
          key={`stores:${workspace.school.tenantId}`}
          tenantId={workspace.school.tenantId}
          context={context}
        />
      )}
    </div>
  );
}
