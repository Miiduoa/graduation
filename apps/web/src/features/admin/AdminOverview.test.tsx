import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AdminOverview } from './AdminOverview';
import { AdminSchoolReviewResult } from './AdminSchoolReviewResult';
import { OpsCapabilitiesContext } from './capabilities';

const createdAt = '2026-11-06T08:00:00.000Z';
const school = {
  kind: 'tenant',
  applicationId: null,
  tenantId: 'school-one',
  displayName: '青禾大學',
  emailDomain: 'school.example.test',
  lifecycle: 'provisioned',
  description: '',
  modules: { leave: false, identity: false, food: false },
  peopleCount: 0,
  merchantCount: 0,
};
const application = {
  id: 'school-application',
  state: 'pending',
  displayName: '山川大學',
  proposedTenantId: 'school-two',
  proposedEmailDomain: 'new-school.example.test',
  contactName: '校方窗口',
  contactEmail: 'contact@example.test',
  justification: '申請使用校園平台服務',
  tenantId: null,
  tenantState: null,
  createdAt,
  decidedAt: null,
};
const affiliation = {
  id: 'affiliation-one',
  workspaceId: 'workspace-one',
  workspaceTitle: '資訊管理專題',
  tenantId: 'school-one',
  sectionId: null,
  justification: '請確認課班歸屬',
  state: 'pending',
  createdAt,
  decidedAt: null,
  decisionReason: null,
};
const interest = {
  id: 'interest-one',
  brandName: '北門咖啡',
  schoolName: '青禾大學',
  contactName: '店主',
  contactEmail: 'owner@example.test',
  note: null,
  state: 'submitted',
  createdAt,
  decidedAt: null,
};
const merchantApplication = {
  tenantId: 'school-one',
  tenantName: '青禾大學',
  applicationId: 'application-one',
  brandName: '南風食堂',
  locationName: '生活館',
  contactName: '店主',
  contactEmail: 'food@example.test',
  state: 'submitted',
  version: 2,
  submittedAt: createdAt,
};
const report = {
  id: 'report-one',
  tenantId: 'school-one',
  postId: 'post-one',
  state: 'open',
  version: 1,
  reason: 'spam',
  createdAt,
  detail: '同內容重複刊登',
  decisionReason: null,
  canDecide: true,
  snapshot: {
    id: 'post-one',
    tenantId: 'school-one',
    tenantName: '青禾大學',
    communityId: 'board-one',
    communityName: '校園交流',
    text: '合成測試貼文',
    author: { displayName: '投稿者', isSelf: false },
    publishedAt: createdAt,
    version: 1,
  },
};

function payload(path: string) {
  if (path === 'schools') return { schools: [school] };
  if (path === 'school-applications?scope=pending') return { applications: [application] };
  if (path === 'class-workspace-affiliation-applications') return { applications: [affiliation] };
  if (path === 'merchants')
    return {
      interest: [interest],
      applications: [merchantApplication],
      catalog: [],
      honesty: '本次載入',
    };
  if (path === 'reports?state=open') return { items: [report] };
  throw new Error('Unexpected request: ' + path);
}

function ok(value: unknown) {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

const fetcher = vi.fn();
const onNavigate = vi.fn();
const context = 'a'.repeat(43);
beforeEach(() => {
  vi.clearAllMocks();
  fetcher
    .mockReset()
    .mockImplementation(async (url: string) =>
      ok(payload(url.replace('/api/platform-admin/', ''))),
    );
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => vi.unstubAllGlobals());

it('opens the selected school, merchant, affiliation or report directly from real queues', async () => {
  render(<AdminOverview context={context} suspended={false} onNavigate={onNavigate} />);
  fireEvent.click(await screen.findByRole('button', { name: '查看學校申請：山川大學' }));
  expect(onNavigate).toHaveBeenLastCalledWith('school-review', { reviewId: 'school-application' });
  fireEvent.click(await screen.findByRole('button', { name: '查看店家申請：北門咖啡' }));
  expect(onNavigate).toHaveBeenLastCalledWith('merchants', { reviewId: 'interest:interest-one' });
  fireEvent.click(screen.getByRole('button', { name: '查看店家申請：南風食堂／生活館' }));
  expect(onNavigate).toHaveBeenLastCalledWith('merchants', {
    reviewId: 'application:school-one:application-one',
  });
  fireEvent.click(await screen.findByRole('button', { name: '查看掛靠申請：資訊管理專題' }));
  expect(onNavigate).toHaveBeenLastCalledWith('affiliation', { reviewId: 'affiliation-one' });
  const expand = await screen.findByRole('button', { name: '查看全部案件' });
  expect(screen.queryByRole('button', { name: '處理社群檢舉：校園交流' })).toBeNull();
  fireEvent.click(expand);
  fireEvent.click(await screen.findByRole('button', { name: '處理社群檢舉：校園交流' }));
  expect(onNavigate).toHaveBeenLastCalledWith('reports', {
    reportState: 'open',
    reportId: 'report-one',
  });
  // One merged table; no per-queue count badges outside a search.
  const cases = within(screen.getByRole('table', { name: '需要處理' }));
  expect(cases.getAllByRole('row')).toHaveLength(6);
  expect(screen.queryByLabelText(/件待處理/)).toBeNull();
  expect(fetcher.mock.calls).toHaveLength(5);
  for (const [, options] of fetcher.mock.calls) {
    expect(options).toMatchObject({
      method: 'GET',
      cache: 'no-store',
      headers: { 'X-Campus-Session': context },
    });
  }
});

it('sends a school that is not open yet to its own page, where setup continues', async () => {
  render(<AdminOverview context={context} suspended={false} onNavigate={onNavigate} />);
  fireEvent.click(await screen.findByRole('button', { name: '繼續開通青禾大學' }));
  expect(onNavigate).toHaveBeenLastCalledWith('schools', {
    schoolId: 'school-one',
    schoolLifecycle: 'all',
    schoolQuery: '',
  });
  // A head count is not proof of an administrator, so the overview never claims one.
  expect(screen.queryByText(/已指派|已有管理員/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '所有學校' }));
  expect(onNavigate).toHaveBeenLastCalledWith('schools', {
    schoolId: null,
    schoolLifecycle: 'all',
    schoolQuery: '',
  });
});

it('offers to add a school straight from the overview', async () => {
  render(<AdminOverview context={context} suspended={false} onNavigate={onNavigate} />);
  fireEvent.click(await screen.findByRole('button', { name: '新增學校' }));
  expect(onNavigate).toHaveBeenLastCalledWith('schools', { schoolId: null, schoolsCreate: true });
});

it('has no management entry that only sends an operator back to sign in', async () => {
  render(<AdminOverview context={context} suspended={false} onNavigate={onNavigate} />);
  await screen.findByRole('button', { name: '新增學校' });
  expect(screen.queryByRole('link', { name: '管理者權限' })).toBeNull();
  expect(document.querySelector('a[href^="/admin/login"]')).toBeNull();
});

it('shows an empty school service list with no setup buttons', async () => {
  fetcher.mockImplementation(async (url: string) =>
    ok(url.endsWith('/schools') ? { schools: [] } : payload(url.replace('/api/platform-admin/', ''))),
  );
  render(<AdminOverview context={context} suspended={false} onNavigate={onNavigate} />);
  await screen.findByText('目前沒有已建檔的學校');
  expect(screen.queryByRole('button', { name: /繼續開通/ })).toBeNull();
});

it('lists open schools as open, with a view action instead of setup', async () => {
  fetcher.mockImplementation(async (url: string) =>
    ok(
      url.endsWith('/schools')
        ? { schools: [{ ...school, lifecycle: 'open' }] }
        : payload(url.replace('/api/platform-admin/', '')),
    ),
  );
  render(<AdminOverview context={context} suspended={false} onNavigate={onNavigate} />);
  fireEvent.click(await screen.findByRole('button', { name: '檢視青禾大學' }));
  expect(onNavigate).toHaveBeenLastCalledWith('schools', {
    schoolId: 'school-one',
    schoolLifecycle: 'all',
    schoolQuery: '',
  });
  expect(screen.queryByRole('button', { name: /繼續開通/ })).toBeNull();
});

it('says plainly when there is no work, but only after every queue was read', async () => {
  fetcher.mockImplementation(async (url: string) => {
    if (url.endsWith('/schools')) return ok({ schools: [school] });
    if (url.endsWith('/merchants'))
      return ok({ interest: [], applications: [], catalog: [], honesty: '本次載入' });
    if (url.includes('/reports')) return ok({ items: [] });
    return ok({ applications: [] });
  });
  render(<AdminOverview context={context} suspended={false} onNavigate={onNavigate} />);
  expect(await screen.findByText('目前沒有需要處理的案件')).toBeTruthy();
});

it.each(['under-review', 'needs-information'])(
  'keeps a %s merchant application actionable in the work queue',
  async (state) => {
    fetcher.mockImplementation(async (url: string) =>
      ok(
        url.endsWith('/merchants')
          ? {
              interest: [],
              applications: [{ ...merchantApplication, state }],
              catalog: [],
              honesty: '本次載入',
            }
          : payload(url.replace('/api/platform-admin/', '')),
      ),
    );
    render(<AdminOverview context={context} suspended={false} onNavigate={onNavigate} />);
    fireEvent.click(await screen.findByRole('button', { name: '查看店家申請：南風食堂／生活館' }));
    expect(onNavigate).toHaveBeenLastCalledWith('merchants', {
      reviewId: 'application:school-one:application-one',
    });
  },
);

it('keeps a malformed merchant response unknown and retries only the failed queue', async () => {
  fetcher.mockImplementation(async (url: string) =>
    url.endsWith('/merchants') ? ok({}) : ok(payload(url.replace('/api/platform-admin/', ''))),
  );
  render(<AdminOverview context={context} suspended={false} onNavigate={onNavigate} />);
  const queue = within(await screen.findByRole('region', { name: '店家申請' }));
  expect(await queue.findByRole('alert')).toHaveProperty(
    'textContent',
    '收到的資料不完整，請重新讀取。',
  );
  expect(screen.queryByText('目前沒有需要處理的案件')).toBeNull();
  expect(await screen.findByRole('button', { name: '查看學校申請：山川大學' })).toBeTruthy();
  fetcher.mockImplementation(async (url: string) =>
    ok(payload(url.replace('/api/platform-admin/', ''))),
  );
  const calls = fetcher.mock.calls.length;
  fireEvent.click(queue.getByRole('button', { name: '重試店家申請' }));
  await screen.findByRole('button', { name: '查看店家申請：北門咖啡' });
  expect(screen.queryByRole('region', { name: '店家申請' })).toBeNull();
  expect(fetcher.mock.calls.slice(calls).map(([url]) => url)).toEqual([
    '/api/platform-admin/merchants',
  ]);
});

it('does not restore a stale queue when an old session request finishes late', async () => {
  let finish!: (value: Response) => void;
  fetcher.mockImplementation((url: string, options: RequestInit) => {
    const headers = options.headers as Record<string, string>;
    if (headers['X-Campus-Session'] === context && url.endsWith('/merchants')) {
      return new Promise<Response>((resolve) => {
        finish = resolve;
      });
    }
    return Promise.resolve(
      ok(
        url.endsWith('/merchants')
          ? { interest: [], applications: [], catalog: [], honesty: '本次載入' }
          : payload(url.replace('/api/platform-admin/', '')),
      ),
    );
  });
  const view = render(
    <AdminOverview context={context} suspended={false} onNavigate={onNavigate} />,
  );
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  view.rerender(
    <AdminOverview context={'b'.repeat(43)} suspended={false} onNavigate={onNavigate} />,
  );
  await screen.findByRole('button', { name: '查看學校申請：山川大學' });
  // The new session's merchant queue was read (empty) before the old request finishes.
  await waitFor(() =>
    expect(
      fetcher.mock.calls.some(
        ([url, options]) =>
          String(url).endsWith('/merchants') &&
          (options.headers as Record<string, string>)['X-Campus-Session'] === 'b'.repeat(43),
      ),
    ).toBe(true),
  );
  expect(screen.queryByRole('region', { name: '店家申請' })).toBeNull();
  await act(async () => finish(ok(payload('merchants'))));
  expect(screen.queryByRole('button', { name: '查看店家申請：北門咖啡' })).toBeNull();
});

it('does not fetch management queues during session revalidation', () => {
  render(<AdminOverview context={context} suspended onNavigate={onNavigate} />);
  expect(fetcher).not.toHaveBeenCalled();
});

it('merges queues by Taipei submission time and distinguishes read-only reports', async () => {
  fetcher.mockImplementation(async (url: string) =>
    ok(
      url.endsWith('reports?state=open')
        ? { items: [{ ...report, createdAt: '2026-11-06T17:15:00.000Z', canDecide: false }] }
        : payload(url.replace('/api/platform-admin/', '')),
    ),
  );
  render(<AdminOverview context={context} suspended={false} onNavigate={onNavigate} />);
  await screen.findByRole('button', { name: '查看全部案件' });
  const table = within(screen.getByRole('table', { name: '需要處理' }));
  const newest = within(table.getAllByRole('row')[1]);
  expect(newest.getByText('11/07 01:15')).toBeTruthy();
  expect(newest.getByText('僅供查看')).toBeTruthy();
  fireEvent.click(newest.getByRole('button', { name: '處理社群檢舉：校園交流' }));
  expect(onNavigate).toHaveBeenCalledWith('reports', {
    reportId: 'report-one',
    reportState: 'open',
  });
});

it('shows verified school services, skips applications and opens scoped management', async () => {
  fetcher.mockImplementation(async (url: string) =>
    ok(
      url.endsWith('/schools')
        ? {
            schools: [
              {
                ...school,
                lifecycle: 'open',
                modules: { leave: true, identity: false, food: true },
              },
              {
                ...school,
                kind: 'application',
                tenantId: null,
                applicationId: 'new',
                displayName: '未審核學校',
                lifecycle: 'pending',
              },
            ],
          }
        : payload(url.replace('/api/platform-admin/', '')),
    ),
  );
  render(<AdminOverview context={context} suspended={false} onNavigate={onNavigate} />);
  const table = within(await screen.findByRole('table', { name: '學校服務' }));
  expect(table.queryByText('未審核學校')).toBeNull();
  expect(table.getByText('請假、校園點餐')).toBeTruthy();
  fireEvent.click(table.getByRole('button', { name: '檢視青禾大學' }));
  expect(onNavigate).toHaveBeenLastCalledWith('schools', {
    schoolId: 'school-one',
    schoolQuery: '',
    schoolLifecycle: 'all',
  });
  fireEvent.click(screen.getByRole('button', { name: '操作稽核' }));
  expect(onNavigate).toHaveBeenLastCalledWith('audit', {
    auditQuery: '',
    auditTenantId: '',
    auditSchoolName: '',
  });
});

it('does not expose a previous queue after a failed refresh or during a session check', async () => {
  const view = render(
    <AdminOverview context={context} suspended={false} onNavigate={onNavigate} />,
  );
  await screen.findByRole('button', { name: '查看學校申請：山川大學' });
  fetcher.mockImplementation(async (url: string) =>
    ok(url.includes('school-applications') ? {} : payload(url.replace('/api/platform-admin/', ''))),
  );
  fireEvent.click(await screen.findByRole('button', { name: '重新讀取需要處理' }));
  await screen.findByRole('button', { name: '重試學校申請' });
  expect(screen.queryByText('山川大學')).toBeNull();
  expect(screen.getByText('北門咖啡')).toBeTruthy();
  view.rerender(<AdminOverview context={context} suspended onNavigate={onNavigate} />);
  expect(screen.queryByText('北門咖啡')).toBeNull();
});

it('opens verified decisions with their source filters and keeps pending counts separate', async () => {
  fetcher.mockImplementation(async (url: string) => {
    if (url.endsWith('reports?state=hidden'))
      return ok({
        items: [{ ...report, state: 'hidden', canDecide: false, decisionReason: '重複刊登' }],
      });
    if (url.endsWith('reports?state=dismissed')) return ok({ items: [] });
    if (url.endsWith('merchants'))
      return ok({
        interest: [{ ...interest, state: 'approved', decidedAt: createdAt }],
        applications: [{ ...merchantApplication, state: 'unknown' }],
        catalog: [],
        honesty: '本次載入',
      });
    return ok(payload(url.replace('/api/platform-admin/', '')));
  });
  render(<AdminOverview context={context} suspended={false} onNavigate={onNavigate} />);
  await screen.findByText('山川大學');
  fireEvent.click(screen.getByRole('button', { name: '已完成' }));
  fireEvent.click(await screen.findByRole('button', { name: '查看檢舉結果：校園交流' }));
  expect(onNavigate).toHaveBeenLastCalledWith('reports', {
    reportState: 'hidden',
    reportId: report.id,
  });
  expect(screen.queryByText('南風食堂／生活館')).toBeNull();
  expect(screen.queryByText('山川大學')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看店家結果：北門咖啡' }));
  expect(onNavigate).toHaveBeenLastCalledWith('merchants', { reviewId: 'interest:interest-one' });
  fireEvent.click(screen.getByRole('button', { name: '待處理' }));
  expect(screen.getByText('山川大學')).toBeTruthy();
  expect(screen.queryByText('北門咖啡')).toBeNull();
});

it('does not count an unavailable history as empty', async () => {
  fetcher.mockImplementation(async (url: string) =>
    ok(url.includes('reports?state=') ? {} : payload(url.replace('/api/platform-admin/', ''))),
  );
  render(<AdminOverview context={context} suspended={false} onNavigate={onNavigate} />);
  fireEvent.click(screen.getByRole('button', { name: '已完成' }));
  await screen.findByText('部分審核結果讀取失敗，請重新讀取。');
  expect(screen.queryByText('目前沒有已完成的案件。')).toBeNull();
});

it('opens confirmed school decisions without treating opening a manually created school as an approval', async () => {
  const decidedAt = '2026-11-09T08:00:00Z';
  const approved = { ...school, applicationId: 'approved-a', createdAt, decidedAt };
  const denied = {
    ...approved,
    kind: 'application',
    lifecycle: 'rejected',
    applicationId: 'rejected-b',
    tenantId: null,
    displayName: '安和大學',
    justification: '申請接入教務服務',
  };
  fetcher.mockImplementation(async (url: string) => {
    if (url.endsWith('/schools'))
      return ok({
        schools: [approved, denied, { ...school, lifecycle: 'open', displayName: '手動建校' }],
      });
    if (url.endsWith('state=hidden') || url.endsWith('state=dismissed')) return ok({ items: [] });
    return ok(payload(url.replace('/api/platform-admin/', '')));
  });
  const queue = render(
    <AdminOverview context={context} suspended={false} onNavigate={onNavigate} />,
  );
  fireEvent.click(await screen.findByRole('button', { name: '已完成' }));
  const table = within(await screen.findByRole('table', { name: '已完成的審核' }));
  expect(table.getByRole('button', { name: '查看學校審核結果：青禾大學' })).toBeTruthy();
  expect(table.queryByText('手動建校')).toBeNull();
  expect(table.queryByText('山川大學')).toBeNull();
  fireEvent.click(table.getByRole('button', { name: '查看學校審核結果：安和大學' }));
  expect(onNavigate).toHaveBeenLastCalledWith('school-review', { reviewId: 'result:rejected-b' });
  queue.unmount();
  const result = (
    <AdminSchoolReviewResult
      applicationId="rejected-b"
      context={context}
      suspended={false}
      onBack={vi.fn()}
      onManageSchool={vi.fn()}
    />
  );
  const view = render(result);
  const receipt = within(await screen.findByRole('article', { name: '安和大學的審核結果' }));
  expect(receipt.getByText('未通過')).toBeTruthy();
  expect(receipt.getByText('申請接入教務服務')).toBeTruthy();
  expect(receipt.queryByRole('button')).toBeNull();
  fetcher.mockResolvedValue(new Response('{}', { status: 403 }));
  fireEvent.click(screen.getByRole('button', { name: '更新結果' }));
  await screen.findByRole('alert');
  expect(screen.queryByText('安和大學')).toBeNull();
  view.rerender(
    <AdminSchoolReviewResult
      applicationId="rejected-b"
      context={context}
      suspended
      onBack={vi.fn()}
      onManageSchool={vi.fn()}
    />,
  );
  expect(screen.queryByText('申請接入教務服務')).toBeNull();
  expect(fetcher.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
});

it('opens accounts and platform admins only where the API can do them', async () => {
  const { unmount } = render(
    <AdminOverview context={context} suspended={false} onNavigate={onNavigate} />,
  );
  await screen.findByRole('button', { name: '操作稽核' });
  expect(screen.queryByRole('button', { name: '帳號' })).toBeNull();
  expect(screen.queryByRole('button', { name: '平台管理員' })).toBeNull();
  unmount();

  render(
    <OpsCapabilitiesContext.Provider value={new Set(['account-lookup', 'platform-operators'])}>
      <AdminOverview context={context} suspended={false} onNavigate={onNavigate} />
    </OpsCapabilitiesContext.Provider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: '帳號' }));
  expect(onNavigate).toHaveBeenLastCalledWith('accounts');
  fireEvent.click(screen.getByRole('button', { name: '平台管理員' }));
  expect(onNavigate).toHaveBeenLastCalledWith('operators');
});
