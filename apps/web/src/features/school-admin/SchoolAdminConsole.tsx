'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { NuniError } from '@campus/shared/src/nuni';
import { SiteShell } from '@/components/SiteShell';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Input';
import { AdminHeader } from '@/features/admin/AdminHeader';
import {
  SchoolPeopleEditor,
  SCHOOL_ADMIN_PATH,
  type SchoolPeopleTransport,
} from '@/features/admin/AdminSchoolPeople';
import { useSchoolInvites, type SchoolInvitesDoor } from '@/features/admin/AdminSchoolInvites';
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
import { SchoolAdminSettings, useSchoolSettings } from './SchoolAdminSettings';
import { SchoolAdminStores, useSchoolStores } from './SchoolAdminStores';
import { SchoolAdminOverview } from './SchoolAdminOverview';
import desk from '@/features/admin/ManagementDesk.module.css';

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
        if (!live) return;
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
          if (live) setTenantId(null);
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
        const workspace = parseSchoolAdminWorkspace(result.body);
        if (tenantId && workspace.school.tenantId !== tenantId)
          throw new NuniError(502, 'INVALID_RESPONSE');
        settle({ status: 'ready', workspace });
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
    shown.status === 'ready' &&
    school?.role === 'school_admin' &&
    school.tenantId !== 'campus-demo' &&
    shown.workspace.capabilities.includes('school-invites');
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
      <section className={`${common.stateCard} ${styles.gateCard}`}>
        <p className={styles.eyebrow}>學校管理員</p>
        <h2>這個帳號還沒有加入任何學校</h2>
        <p>
          學校管理員的身分要由平台營運人員，或你們學校現有的管理員，用你的 Google
          信箱把你加入。加入後回到這一頁重新整理就能開始管理。
        </p>
        <div className={common.actions}>
          <Button onClick={reload}>重新確認</Button>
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
      <header className={desk.stack}>
        <div className={desk.header}>
          <div className={styles.sectionIntro}>
            <span className={styles.eyebrow}>校方工作台</span>
            <h1 className={styles.workspaceTitle}>{workspace.school.schoolName}</h1>
          </div>
          {isAdmin && (
            <Button
              variant="primary"
              aria-controls="school-work"
              onClick={() => document.getElementById('school-work')?.focus()}
            >
              查看待辦
            </Button>
          )}
        </div>
        <p className={styles.sectionDescription}>
          你的身分：{isAdmin ? '學校管理員' : '學校職員'}
          {workspace.people
            ? `。這所學校目前${workspace.people.tenantState === 'open' ? '已開通，學生可以使用' : workspace.people.tenantState === 'suspended' ? '已關閉' : '尚未開通，學生還看不到'}。`
            : '。'}
        </p>
        {workspace.schools.length > 1 && (
          <div className={styles.filterRow}>
            <Select
              label="切換學校"
              value={workspace.school.tenantId}
              onChange={(event) => {
                if (unsaved && !window.confirm('目前有尚未送出的內容。確定要切換學校並捨棄嗎？'))
                  return;
                setTenantId(event.target.value);
              }}
              options={workspace.schools.map((item) => ({
                value: item.tenantId,
                label: `${item.schoolName}（${item.role === 'school_admin' ? '管理員' : '職員'}）`,
              }))}
            />
          </div>
        )}
      </header>

      {isAdmin && workspace.people && transport ? (
        <SchoolDesk
          key={workspace.school.tenantId}
          context={context}
          workspace={workspace}
          people={workspace.people}
          transport={transport}
          invitesDoor={invitesDoor}
          loading={current.status === 'loading'}
          reload={reload}
          canEditSchool={canEditSchool}
          canManageStores={canManageStores}
          settingsDirty={settingsDirty}
          peopleDirty={peopleDirty}
          setSettingsDirty={setSettingsDirty}
          setPeopleDirty={setPeopleDirty}
        />
      ) : (
        <section className={styles.panel}>
          <div className={styles.stack}>
            <h2>你是這所學校的職員</h2>
            <p className={styles.muted}>
              校方人員名單只有學校管理員可以調整。需要管理權限時，請聯絡你們學校的管理員。
            </p>
          </div>
        </section>
      )}

      <section className={styles.panel} aria-labelledby="school-admin-scope-heading">
        <div className={styles.stack}>
          <h2 id="school-admin-scope-heading">這一頁可以做什麼</h2>
          <p className={styles.muted}>
            {!isAdmin
              ? '你目前是學校職員，沒有管理權限。'
              : [
                  '你可以在這裡新增、停用或移除校方人員，並指定誰是學校管理員',
                  canEditSchool ? '修改學校名稱、說明與開放的服務' : '',
                  canManageStores ? '調整校內店家的服務方式與是否公開' : '',
                ]
                  .filter(Boolean)
                  .join('；') + '。'}
            {canEditSchool
              ? '開通或關閉學校由平台營運人員處理；需要時請聯絡平台營運人員。'
              : '學校名稱、說明、開放的服務，以及開通或關閉學校，目前由平台營運人員處理；需要調整時請聯絡平台營運人員。'}
          </p>
        </div>
      </section>

      {workspace.people?.tenantState === 'provisioned' && (
        <p className={styles.notice}>
          學校還沒開通。開通由平台營運人員處理；確認校方人員都加好之後，請通知平台營運人員。
        </p>
      )}
    </div>
  );
}

function SchoolDesk({
  context,
  workspace,
  people,
  transport,
  invitesDoor,
  loading,
  reload,
  canEditSchool,
  canManageStores,
  settingsDirty,
  peopleDirty,
  setSettingsDirty,
  setPeopleDirty,
}: {
  context: string;
  workspace: SchoolAdminWorkspace;
  people: NonNullable<SchoolAdminWorkspace['people']>;
  transport: SchoolPeopleTransport;
  invitesDoor?: SchoolInvitesDoor;
  loading: boolean;
  reload: () => void;
  canEditSchool: boolean;
  canManageStores: boolean;
  settingsDirty: boolean;
  peopleDirty: boolean;
  setSettingsDirty: (value: boolean) => void;
  setPeopleDirty: (value: boolean) => void;
}) {
  // Mounted only for school administrators, and remounted for each school/session.
  const { tenantId } = workspace.school;
  const invites = useSchoolInvites(invitesDoor, tenantId, context, !!invitesDoor);
  const settings = useSchoolSettings(tenantId, context, canEditSchool);
  const stores = useSchoolStores(tenantId, context, canManageStores);
  return (
    <>
      <SchoolAdminOverview
        people={people}
        invites={invitesDoor ? invites : undefined}
        settings={canEditSchool ? settings : undefined}
        stores={canManageStores ? stores : undefined}
        peopleDirty={peopleDirty}
        settingsDirty={settingsDirty}
      />
      <section id="school-people" tabIndex={-1} className={styles.panel} aria-label="校方人員管理">
        <SchoolPeopleEditor
          transport={transport}
          invites={invites}
          tenantId={tenantId}
          schoolName={workspace.school.schoolName}
          people={{
            value: people,
            loading,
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

      {canEditSchool && (
        <SchoolAdminSettings
          tenantId={tenantId}
          context={context}
          resource={settings}
          onSaved={reload}
          onDraftChange={setSettingsDirty}
        />
      )}
      {canManageStores && <SchoolAdminStores stores={stores} />}
    </>
  );
}
