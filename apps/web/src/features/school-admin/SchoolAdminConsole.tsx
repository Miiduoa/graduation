'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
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
  SchoolPeopleEditor,
  SCHOOL_ADMIN_PATH,
  type SchoolPeopleTransport,
} from '@/features/admin/AdminSchoolPeople';
import {
  inviteRoleLabels,
  useSchoolInvites,
  type SchoolInvitesDoor,
} from '@/features/admin/AdminSchoolInvites';
import { adminError, schoolModuleIds, schoolModuleLabels } from '@/features/admin/api';
import { DeskTime } from '@/features/admin/ManagementDesk';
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
import { SchoolAdminSettings, useSchoolSettings } from './SchoolAdminSettings';
import { SchoolAdminStores, useSchoolStores } from './SchoolAdminStores';
import desk from '@/features/admin/ManagementDesk.module.css';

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

function requestedSchool(search: { getAll(name: string): string[] } | null): string | null {
  const values = search?.getAll('tenantId') ?? [];
  return values.length === 1 && SCHOOL_TENANT.test(values[0]) ? values[0] : null;
}

function schoolSignInHref(page: SchoolAdminPage, tenantId: string | null): string {
  const search = tenantId && SCHOOL_TENANT.test(tenantId)
    ? `?tenantId=${encodeURIComponent(tenantId)}` : '';
  return loginHref(`${PAGE_PATH[page]}${search}`);
}

/**
 * Where a school's own administrator works. They sign in with the Google
 * account a platform operator (or another administrator) added to the school;
 * there is no separate password and nothing to register.
 */
export function SchoolAdminConsole({ page = 'home' }: { page?: SchoolAdminPage } = {}) {
  const auth = useNuniSession();
  const params = useSearchParams();
  const signInHref = schoolSignInHref(page, requestedSchool(params));
  return (
    <SiteShell title={auth.session ? undefined : '學校管理'}>
      {auth.session ? (
        <Console
          key={`${auth.session.platformAccountId}:${auth.session.context}`}
          page={page}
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
  context,
  suspended,
  operator,
}: {
  page: SchoolAdminPage;
  context: string;
  suspended: boolean;
  operator: boolean;
}) {
  // A link from the home page may name one school; the server still checks the role.
  const [tenantId, setTenantId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return requestedSchool(new URLSearchParams(window.location.search));
  });
  // A session can expire after switching schools; restore the page and school
  // being used now. The server still verifies access after sign-in.
  const signInHref = schoolSignInHref(page, tenantId);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{
    key: string;
    tenantId: string | null;
    value: Loaded;
  } | null>(null);
  // R323D: the link named a school this account cannot manage. Remembered per session context.
  const [lockedFrom, setLockedFrom] = useState<string | null>(null);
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
            setLockedFrom(context);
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

  return (
    <SchoolWorkbench
      key={shown.workspace.school.tenantId}
      page={page}
      context={context}
      workspace={shown.workspace}
      transport={transport}
      invitesDoor={invitesDoor}
      loading={current.status === 'loading'}
      reload={reload}
      unsaved={unsaved}
      lockedOut={lockedFrom === context}
      setTenantId={(next) => {
        setLockedFrom(null);
        setTenantId(next);
      }}
      setPeopleDirty={setPeopleDirty}
      setSettingsDirty={setSettingsDirty}
    />
  );
}

type SchoolWork = {
  title: string;
  detail: string;
  deadline?: string;
  state: string;
  href: string;
};

/**
 * One school's workbench. Mounted per school so every read, draft and saved
 * answer below belongs to the school on screen.
 */
function SchoolWorkbench({
  page,
  context,
  workspace,
  transport,
  invitesDoor,
  loading,
  reload,
  unsaved,
  lockedOut,
  setTenantId,
  setPeopleDirty,
  setSettingsDirty,
}: {
  page: SchoolAdminPage;
  context: string;
  workspace: SchoolAdminWorkspace;
  transport: SchoolPeopleTransport | null;
  invitesDoor?: SchoolInvitesDoor;
  loading: boolean;
  reload: () => void;
  unsaved: boolean;
  lockedOut: boolean;
  setTenantId: (tenantId: string) => void;
  setPeopleDirty: (dirty: boolean) => void;
  setSettingsDirty: (dirty: boolean) => void;
}) {
  const { tenantId } = workspace.school;
  const isAdmin = workspace.school.role === 'school_admin';
  const canEditSchool = isAdmin && workspace.capabilities.includes('school-detail');
  const canManageStores = isAdmin && workspace.capabilities.includes('school-merchants');
  const people = isAdmin ? workspace.people : null;
  // Only the pages that show a source read it.
  const showsPeople = page === 'home' || page === 'members';
  const showsSettings = page === 'home' || page === 'settings';
  const invites = useSchoolInvites(
    people && showsPeople ? invitesDoor : undefined,
    tenantId,
    context,
    !!people && showsPeople,
  );
  const settings = useSchoolSettings(tenantId, context, canEditSchool && showsSettings);
  const stores = useSchoolStores(tenantId, context, canManageStores && showsSettings);
  const [expanded, setExpanded] = useState(false);

  // Keep the chosen school when moving between pages of the workbench.
  const suffix =
    workspace.schools.length > 1 ? `?tenantId=${encodeURIComponent(tenantId)}` : '';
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
            value={tenantId}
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
  // Only what the server has confirmed: drafts and unreadable settings never show as on/off.
  const confirmedModules = canEditSchool && !settings.error ? settings.value?.modules : undefined;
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
    ...(confirmedModules
      ? schoolModuleIds.map((id) => ({
          label: schoolModuleLabels[id],
          value: confirmedModules[id] ? '已啟用' : '未啟用',
        }))
      : []),
  ];
  const servicesCard = (withLink: boolean) =>
    serviceRows.length > 0 || (canEditSchool && settings.loading) ? (
      <WorkbenchCard labelledBy="school-admin-services">
        <SectionHeading id="school-admin-services" title="服務狀態" />
        <SummaryList items={serviceRows} />
        {canEditSchool && settings.loading && <p role="status">正在讀取服務設定…</p>}
        {withLink && isAdmin && (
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
    ) : null;

  // Work waiting on this school's administrator, nearest deadline first.
  const work: SchoolWork[] = [];
  if (people) {
    if (!people.hasRoleAdmin)
      work.push({
        title: '指定管理員',
        detail: people.displayName,
        state: '待指派',
        href: `${href('members')}#school-people`,
      });
    if (invites.readError)
      work.push({
        title: '保留身分',
        detail: '名單讀取失敗',
        state: '待重試',
        href: `${href('members')}#school-people`,
      });
    if (canEditSchool && settings.error)
      work.push({
        title: '學校設定',
        detail: '資料讀取失敗',
        state: '待重試',
        href: `${href('settings')}#school-settings`,
      });
    if (canManageStores && stores.resource.error)
      work.push({
        title: '店家管理',
        detail: '清單讀取失敗',
        state: '待重試',
        href: `${href('settings')}#school-stores`,
      });
    if (!invites.loading && !invites.readError)
      for (const invite of [...invites.invites].sort(
        (a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt),
      ))
        work.push({
          title: inviteRoleLabels[invite.role],
          detail: invite.email,
          deadline: invite.expiresAt,
          state: '待登入',
          href: `${href('members')}#school-invite-${invite.inviteId}`,
        });
  }
  const workLoading =
    !!people &&
    (invites.loading ||
      (canEditSchool && settings.loading) ||
      (canManageStores && stores.resource.loading));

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
            <section
              id="school-work"
              tabIndex={-1}
              className={workbenchStyles.card}
              aria-labelledby="school-admin-queue"
            >
              <SectionHeading id="school-admin-queue" title="待處理工作" />
              {workLoading ? (
                <StatusView kind="loading" size="compact" title="正在讀取待辦…" />
              ) : work.length === 0 ? (
                <StatusView
                  kind="unavailable"
                  size="compact"
                  headingLevel={3}
                  title="校方審核工作尚未開通"
                />
              ) : (
                <>
                  <table
                    id="school-work-list"
                    className={desk.table}
                    aria-labelledby="school-admin-queue"
                  >
                    <thead>
                      <tr>
                        <th scope="col">工作</th>
                        <th scope="col">對象</th>
                        <th scope="col">期限</th>
                        <th scope="col">狀態</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(expanded ? work : work.slice(0, 4)).map((item) => (
                        <tr key={item.href + item.state}>
                          <th scope="row">
                            <Link href={item.href} aria-label={`${item.title}：${item.detail}`}>
                              {item.title}
                            </Link>
                          </th>
                          <td>{item.detail}</td>
                          <td>{item.deadline ? <DeskTime value={item.deadline} /> : '—'}</td>
                          <td>
                            <span className={desk.warning}>{item.state}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {work.length > 4 && (
                    <Button
                      variant="ghost"
                      aria-controls="school-work-list"
                      aria-expanded={expanded}
                      onClick={() => setExpanded(!expanded)}
                    >
                      {expanded ? '收合工作' : `查看全部工作（${work.length}）`}
                    </Button>
                  )}
                </>
              )}
            </section>
          }
          side={
            <>
              {servicesCard(true)}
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
        {people && transport ? (
          <WorkbenchColumns
            main={
              <section
                id="school-people"
                tabIndex={-1}
                className={styles.panel}
                aria-label="校方人員管理"
              >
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
        ) : !canEditSchool && !canManageStores ? (
          notEnabled('學校設定尚未開通')
        ) : (
          <WorkbenchColumns
            main={
              <>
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
            }
            side={servicesCard(false)}
          />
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
      {lockedOut && (
        <WorkbenchCard labelledBy="school-admin-locked">
          <SectionHeading id="school-admin-locked" title="無法管理其他學校" />
          <SummaryList
            items={[
              {
                label: '存取狀態',
                value: `此帳號僅獲授權管理${workspace.schools.map((item) => item.schoolName).join('、')}`,
                tone: 'danger',
              },
            ]}
          />
        </WorkbenchCard>
      )}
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
