'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { NuniError } from '@campus/shared/src/nuni';
import { CampusIcon } from '@/components/CampusIcon';
import { SiteShell } from '@/components/SiteShell';
import { Button, buttonClassName } from '@/components/ui/Button';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { PageTitle, SectionHeading } from '@/components/ui/Headings';
import { Select } from '@/components/ui/Input';
import { SegmentedTabs, tabId, tabPanelId } from '@/components/ui/SegmentedTabs';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryList, type SummaryItem } from '@/components/ui/Summary';
import {
  AdminSchoolPeople,
  SCHOOL_ADMIN_PATH,
  type SchoolPeopleTransport,
} from '@/features/admin/AdminSchoolPeople';
import type { SchoolInvitesDoor } from '@/features/admin/AdminSchoolInvites';
import { adminError } from '@/features/admin/api';
import { useNuniSession } from '@/features/nuni/Session';
import {
  Workbench,
  WorkbenchCard,
  WorkbenchColumns,
  workbenchStyles,
  type WorkbenchNavItem,
} from '@/features/workbench/Workbench';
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

/** Pages of the school workbench (Figma D08 / D13 / D14 / D15 and 設定). */
export type SchoolAdminPage = 'home' | 'members' | 'review' | 'records' | 'settings';

const PAGE_PATH: Record<SchoolAdminPage, string> = {
  home: SCHOOL_ADMIN_PATH,
  members: `${SCHOOL_ADMIN_PATH}/members`,
  review: `${SCHOOL_ADMIN_PATH}/review`,
  records: `${SCHOOL_ADMIN_PATH}/records`,
  settings: `${SCHOOL_ADMIN_PATH}/settings`,
};

const PAGE_TITLE: Record<SchoolAdminPage, string> = {
  home: '校方工作台',
  members: '成員與權限',
  review: '審核工作台',
  records: '紀錄與匯出',
  settings: '設定',
};

/**
 * Where a school's own administrator works. They sign in with the Google
 * account a platform operator (or another administrator) added to the school;
 * there is no separate password and nothing to register.
 */
export function SchoolAdminConsole({ page = 'home' }: { page?: SchoolAdminPage } = {}) {
  const auth = useNuniSession();
  const signInHref = loginHref(PAGE_PATH[page]);
  return (
    <SiteShell title={auth.session ? undefined : '學校管理'}>
      {auth.session ? (
        <Console
          key={`${auth.session.platformAccountId}:${auth.session.context}`}
          page={page}
          signInHref={signInHref}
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
          <h2>請先登入</h2>
          {auth.error ? <p role="alert">{auth.error}</p> : null}
          <div className={common.actions}>
            <Link
              className={buttonClassName({ variant: 'primary', size: 'action' })}
              href={signInHref}
              aria-describedby="school-admin-sign-in-hint"
            >
              用 Google 帳號登入
            </Link>
            <span id="school-admin-sign-in-hint" hidden>
              使用平台營運人員替你加入學校時填的 Google 帳號
            </span>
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
  page,
  signInHref,
  context,
  suspended,
  operator,
}: {
  page: SchoolAdminPage;
  signInHref: string;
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
        if (result.status === 401) {
          window.location.replace(signInHref);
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
            setTenantId(null);
            const url = new URL(window.location.href);
            url.searchParams.delete('tenantId');
            window.history.replaceState(window.history.state, '', url);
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
  }, [context, tenantId, revision, suspended, key, signInHref]);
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
            signInHref: () => signInHref,
          }
        : null,
    [school, context, signInHref],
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

  // R827D: the account holds no school role.
  if (shown.status === 'no-role')
    return (
      <section className={`${common.stateCard} ${styles.gateCard}`}>
        <h2>目前無法使用校方管理</h2>
        <div className={common.actions}>
          <Button variant="primary" onClick={reload} aria-describedby="school-admin-no-role-hint">
            重新確認帳號
          </Button>
          <span id="school-admin-no-role-hint" hidden>
            請使用具有本校管理員或職員身分的帳號
          </span>
          {operator && (
            <Link className={buttonClassName({ variant: 'secondary' })} href="/admin">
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
          <Button variant="primary" onClick={reload}>
            重新讀取
          </Button>
        </div>
      </section>
    );

  const { workspace } = shown;
  const isAdmin = workspace.school.role === 'school_admin';
  const canEditSchool = isAdmin && workspace.capabilities.includes('school-detail');
  const canManageStores = isAdmin && workspace.capabilities.includes('school-merchants');
  // Keep the chosen school when moving between pages of the workbench.
  const suffix =
    workspace.schools.length > 1
      ? `?tenantId=${encodeURIComponent(workspace.school.tenantId)}`
      : '';
  const href = (target: SchoolAdminPage) => `${PAGE_PATH[target]}${suffix}`;
  const nav: WorkbenchNavItem[] = [
    { key: 'home', label: '校方工作台', icon: 'home', href: href('home') },
    { key: 'review', label: '服務審核', icon: 'services', href: href('review') },
    { key: 'members', label: '成員與權限', icon: 'people', href: href('members') },
    { key: 'dorm', label: '住宿服務', icon: 'repair', href: '/staff/dorm' },
    { key: 'teaching', label: '教學管理', icon: 'course', href: '/lms-admin' },
    { key: 'records', label: '紀錄與匯出', icon: 'import', href: href('records') },
  ];

  const toolbar = (
    <>
      <p className={workbenchStyles.toolbarName} data-testid="school-admin-school">
        {workspace.school.schoolName}
      </p>
      {workspace.schools.length > 1 && (
        <div className={styles.filterRow}>
          <Select
            label="切換學校"
            value={workspace.school.tenantId}
            onChange={(event) => {
              if (unsaved && !window.confirm('目前有尚未送出的內容。確定要切換學校並捨棄嗎？'))
                return;
              const next = event.target.value;
              setTenantId(next);
              // The site rail reads the school from the address, so keep it there.
              const url = new URL(window.location.href);
              url.searchParams.set('tenantId', next);
              window.history.replaceState(window.history.state, '', url);
            }}
            options={workspace.schools.map((item) => ({
              value: item.tenantId,
              label: `${item.schoolName}（${item.role === 'school_admin' ? '管理員' : '職員'}）`,
            }))}
          />
        </div>
      )}
    </>
  );

  const lifecycle = workspace.people?.tenantState;
  const serviceRows: SummaryItem[] = [
    ...(lifecycle
      ? [
          {
            label: '學校狀態',
            value:
              lifecycle === 'open' ? '已開通' : lifecycle === 'suspended' ? '已關閉' : '尚未開通',
            tone: lifecycle === 'open' ? undefined : ('warning' as const),
          },
        ]
      : []),
    ...(isAdmin
      ? [
          { label: '學校資料與服務', value: canEditSchool ? '已啟用' : '未開通' },
          { label: '校內店家', value: canManageStores ? '已啟用' : '未開通' },
          { label: '成員邀請', value: canHoldRoles ? '已啟用' : '未開通' },
        ]
      : []),
  ];

  const notEnabled = (title: string) => (
    <WorkbenchCard>
      <StatusView
        kind="unavailable"
        size="compact"
        title={title}
        details={[
          { label: '學校', value: workspace.school.schoolName },
          { label: '服務狀態', value: '尚未開通' },
        ]}
        action={{ label: '返回工作台', href: href('home') }}
      />
    </WorkbenchCard>
  );

  let content: ReactNode;
  if (page === 'home') {
    content = (
      <>
        <PageTitle
          title={PAGE_TITLE.home}
          action={
            <Link
              className={buttonClassName({ variant: 'primary', size: 'action' })}
              href={href('review')}
            >
              開啟審核
            </Link>
          }
        />
        <WorkbenchColumns
          main={
            <WorkbenchCard labelledBy="school-admin-queue">
              <SectionHeading id="school-admin-queue" title="待處理工作" />
              <StatusView
                kind="unavailable"
                size="compact"
                headingLevel={3}
                title="校方審核工作尚未開通"
              />
            </WorkbenchCard>
          }
          side={
            <>
              {serviceRows.length > 0 && (
                <WorkbenchCard labelledBy="school-admin-services">
                  <SectionHeading id="school-admin-services" title="服務狀態" />
                  <SummaryList items={serviceRows} />
                  {isAdmin && (
                    <Link
                      className={buttonClassName({
                        variant: 'secondary',
                        size: 'action',
                        fullWidth: true,
                      })}
                      href={href('settings')}
                    >
                      查看學校設定
                    </Link>
                  )}
                </WorkbenchCard>
              )}
              <WorkbenchCard labelledBy="school-admin-manage">
                <SectionHeading id="school-admin-manage" title="校務管理" />
                <EntryGroup label="校務管理">
                  {isAdmin && (
                    <EntryRow
                      name="學校成員"
                      icon={<CampusIcon name="people" />}
                      href={href('members')}
                    />
                  )}
                  <EntryRow
                    name="校園公告"
                    icon={<CampusIcon name="announcements" />}
                    href="/admin/announcements"
                    srHint="需要本校公告管理權限"
                  />
                  <EntryRow
                    name="教學資料"
                    icon={<CampusIcon name="course" />}
                    href="/lms-admin"
                    srHint="需要教學管理權限"
                  />
                  <EntryRow
                    name="紀錄與匯出"
                    icon={<CampusIcon name="import" />}
                    href={href('records')}
                  />
                </EntryGroup>
              </WorkbenchCard>
            </>
          }
        />
      </>
    );
  } else if (page === 'members') {
    content = (
      <>
        <PageTitle title={PAGE_TITLE.members} />
        {isAdmin && workspace.people && transport ? (
          <WorkbenchColumns
            main={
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
              </section>
            }
            side={
              <WorkbenchCard labelledBy="school-admin-scope">
                <SectionHeading id="school-admin-scope" title="操作範圍" />
                <EntryGroup label="操作範圍">
                  <EntryRow
                    name="課程角色權限"
                    icon={<CampusIcon name="course" />}
                    href="/lms-admin/role-matrix"
                    srHint="需要教學管理權限"
                  />
                  <EntryRow
                    name="課程成員"
                    icon={<CampusIcon name="people" />}
                    href="/lms-admin/members"
                    srHint="需要教學管理權限"
                  />
                </EntryGroup>
              </WorkbenchCard>
            }
          />
        ) : (
          <WorkbenchCard>
            <StatusView
              kind="unavailable"
              size="compact"
              title="目前帳號沒有成員管理權限"
              details={[
                { label: '學校', value: workspace.school.schoolName },
                { label: '目前身分', value: '學校職員' },
              ]}
              action={{ label: '返回工作台', href: href('home') }}
            />
          </WorkbenchCard>
        )}
      </>
    );
  } else if (page === 'settings') {
    content = (
      <>
        <PageTitle title={PAGE_TITLE.settings} />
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
        {!isAdmin ? (
          <WorkbenchCard>
            <StatusView
              kind="unavailable"
              size="compact"
              title="目前帳號沒有學校設定權限"
              details={[
                { label: '學校', value: workspace.school.schoolName },
                { label: '目前身分', value: '學校職員' },
              ]}
              action={{ label: '返回工作台', href: href('home') }}
            />
          </WorkbenchCard>
        ) : (
          !canEditSchool && !canManageStores && notEnabled('學校設定尚未開通')
        )}
      </>
    );
  } else if (page === 'review') {
    content = (
      <>
        <PageTitle
          title={PAGE_TITLE.review}
          action={
            <Link
              className={buttonClassName({ variant: 'secondary', size: 'action' })}
              href={href('home')}
            >
              返回工作台
            </Link>
          }
        />
        {notEnabled('校方審核工作尚未開通')}
      </>
    );
  } else {
    content = <SchoolRecords schoolName={workspace.school.schoolName} homeHref={href('home')} />;
  }

  return (
    <Workbench
      workspace="校方空間"
      navLabel="校方管理項目"
      items={nav}
      current={page === 'settings' ? 'settings' : page}
      toolbar={toolbar}
      settingsHref={isAdmin ? href('settings') : undefined}
    >
      {content}
    </Workbench>
  );
}

type RecordsTab = 'audit' | 'exports' | 'notifications';

/** D15: school records. Only the teaching tools' own records exist on the web today. */
function SchoolRecords({ schoolName, homeHref }: { schoolName: string; homeHref: string }) {
  const [tab, setTab] = useState<RecordsTab>('audit');
  const prefix = 'school-records';
  return (
    <>
      <PageTitle title={PAGE_TITLE.records} />
      <SegmentedTabs<RecordsTab>
        label="紀錄類型"
        idPrefix={prefix}
        tabs={[
          { id: 'audit', label: '操作紀錄' },
          { id: 'exports', label: '匯出工作' },
          { id: 'notifications', label: '通知紀錄' },
        ]}
        selected={tab}
        onSelect={setTab}
      />
      <div id={tabPanelId(prefix, tab)} role="tabpanel" aria-labelledby={tabId(prefix, tab)}>
        {tab === 'audit' ? (
          <WorkbenchCard>
            <StatusView
              kind="unavailable"
              size="compact"
              title="校方操作紀錄尚未開通"
              details={[
                { label: '學校', value: schoolName },
                { label: '服務狀態', value: '尚未開通' },
              ]}
              action={{ label: '返回工作台', href: homeHref }}
            />
          </WorkbenchCard>
        ) : tab === 'exports' ? (
          <WorkbenchCard labelledBy="school-records-exports">
            <SectionHeading id="school-records-exports" title="匯出工作" />
            <EntryGroup label="匯出工作">
              <EntryRow
                name="教學匯出工作"
                icon={<CampusIcon name="import" />}
                href="/lms-admin/export-jobs"
                srHint="需要教學管理權限"
              />
              <EntryRow
                name="匯入核對"
                icon={<CampusIcon name="import" />}
                href="/lms-admin/bulk-import"
                srHint="需要教學管理權限"
              />
            </EntryGroup>
          </WorkbenchCard>
        ) : (
          <WorkbenchCard labelledBy="school-records-push">
            <SectionHeading id="school-records-push" title="通知紀錄" />
            <EntryGroup label="通知紀錄">
              <EntryRow
                name="教學通知紀錄"
                icon={<CampusIcon name="bell" />}
                href="/lms-admin/push-logs"
                srHint="需要教學管理權限"
              />
            </EntryGroup>
          </WorkbenchCard>
        )}
      </div>
    </>
  );
}
