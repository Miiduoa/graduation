import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { NuniMerchant } from '../screens/nuni/NuniMerchant';
import { NuniDraftProvider } from '../state/nuniDrafts';
import { NuniError } from '@campus/shared/src/nuni';

const mockRequest = jest.fn();
const mockRefresh = jest.fn();
const initialSession = () => ({ platformAccountId: 'pa-a', context: 'context-a' });
let mockAuth = {
  session: initialSession() as ReturnType<typeof initialSession> | null,
  loading: false,
  error: '',
  pendingLogout: false,
  request: mockRequest,
  refresh: mockRefresh,
};
jest.mock('../state/nuniSession', () => ({ useNuniSession: () => mockAuth }));
jest.mock('expo-crypto', () => ({ randomUUID: () => '11111111-1111-4111-8111-111111111111' }));
const programs = [
  {
    tenantId: 'school-one',
    name: '第一學校',
    note: '',
    campuses: [{ id: 'main', name: '主校區' }],
  },
  {
    tenantId: 'school-two',
    name: '第二學校',
    note: '',
    campuses: [{ id: 'town', name: '市區校區' }],
  },
];
const receipt = {
  tenantId: 'school-one',
  applicationId: 'fma-one',
  brandName: '餐坊',
  locationName: '第一門市',
  state: 'submitted',
  reviewerNote: '',
  submittedAt: '2026-10-09T00:00:00Z',
};
const values: Record<string, string> = {
  公司或商業名稱: '餐坊公司',
  品牌名稱: '餐坊',
  聯絡人姓名: '申請人',
  聯絡信箱: 'owner@example.test',
  聯絡電話: '0912345678',
  門市名稱: '第一門市',
  營業地址: '學校餐廳一樓',
};
function data(path: string) {
  return path === 'merchant-onboarding-programs'
    ? { programs }
    : path === 'merchant-applications'
      ? { applications: [] }
      : { workspaces: [] };
}
async function fill(view: ReturnType<typeof render>) {
  await view.findByText('這個帳號尚未送出進駐申請。');
  fireEvent.press(view.getByRole('button', { name: '第一學校' }));
  fireEvent.press(view.getByRole('button', { name: '主校區' }));
  for (const [label, value] of Object.entries(values))
    fireEvent.changeText(view.getByLabelText(label), value);
}
beforeEach(() => {
  mockAuth = {
    session: initialSession(),
    loading: false,
    error: '',
    pendingLogout: false,
    request: mockRequest,
    refresh: mockRefresh,
  };
  mockRequest.mockReset().mockImplementation(async (path: string) => data(path));
  mockRefresh.mockReset().mockResolvedValue(undefined);
});

test('sends the selected school and server campus under the captured account and waits for a matching receipt', async () => {
  let accept: (value: unknown) => void = () => undefined;
  mockRequest.mockImplementation((path: string, _context: string, input?: object) =>
    input
      ? new Promise((resolve) => {
          accept = resolve;
        })
      : Promise.resolve(data(path)),
  );
  const view = render(<NuniMerchant />);
  await fill(view);
  fireEvent.press(view.getByRole('button', { name: '送出進駐申請' }));
  fireEvent.press(view.getByRole('button', { name: '確認收件中…' }));
  expect(mockRequest.mock.calls.filter((call) => call[2])).toHaveLength(1);
  expect(mockRequest).toHaveBeenLastCalledWith(
    'merchant-applications',
    'context-a',
    expect.objectContaining({ tenantId: 'school-one', campusId: 'main', brandName: '餐坊' }),
  );
  expect(view.queryByText(/申請已收件/)).toBeNull();
  await act(async () => accept(receipt));
  expect(view.getByText(/申請已收件/)).toBeTruthy();
  expect(view.getByText('已送出')).toBeTruthy();
  expect(view.queryByLabelText('品牌名稱')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '申請另一間門市' }));
  expect(view.getByLabelText('品牌名稱').props.value).toBe('');
});

test('an uncertain response freezes input and retries the identical idempotency key', async () => {
  mockRequest.mockImplementation(async (path: string, _context: string, input?: object) => {
    if (input) throw new NuniError(502, 'UPSTREAM_ERROR');
    return data(path);
  });
  const view = render(<NuniMerchant />);
  await fill(view);
  fireEvent.press(view.getByRole('button', { name: '送出進駐申請' }));
  await view.findByText(/尚未確認是否收件/);
  expect(view.getByLabelText('品牌名稱').props.editable).toBe(false);
  fireEvent.press(view.getByRole('button', { name: '重試同一份申請' }));
  await waitFor(() => expect(mockRequest.mock.calls.filter((call) => call[2])).toHaveLength(2));
  const writes = mockRequest.mock.calls.filter((call) => call[2]);
  expect(writes[1][2]).toEqual(writes[0][2]);
});

test('rejects a receipt from a different school instead of announcing success', async () => {
  mockRequest.mockImplementation(async (path: string, _context: string, input?: object) =>
    input ? { ...receipt, tenantId: 'school-two' } : data(path),
  );
  const view = render(<NuniMerchant />);
  await fill(view);
  fireEvent.press(view.getByRole('button', { name: '送出進駐申請' }));
  await view.findByText(/尚未確認是否收件/);
  expect(view.queryByText(/申請已收件/)).toBeNull();
});

test('clears the campus choice when changing schools and prevents an invalid submission', async () => {
  const view = render(<NuniMerchant />);
  await fill(view);
  fireEvent.press(view.getByRole('button', { name: '第二學校' }));
  expect(view.queryByRole('button', { name: '主校區' })).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '送出進駐申請' }));
  expect(view.getByText(/請確認必填資料/)).toBeTruthy();
  expect(mockRequest.mock.calls.filter((call) => call[2])).toHaveLength(0);
});

test('failed lists are an error, never an empty application history', async () => {
  mockRequest.mockImplementation(async (path: string) => {
    if (path === 'merchant-workspaces') throw new Error('offline');
    return data(path);
  });
  const view = render(<NuniMerchant />);
  await view.findByText('目前無法確認店家資料，請重新載入。');
  expect(view.queryByText('下一步')).toBeNull();
  expect(view.queryByText('這個帳號尚未送出進駐申請。')).toBeNull();
  expect(view.queryByRole('button', { name: '送出進駐申請' })).toBeNull();
});

test('account switching drops old drafts and ignores a delayed write receipt', async () => {
  let accept: (value: unknown) => void = () => undefined;
  mockRequest.mockImplementation((path: string, _context: string, input?: object) =>
    input
      ? new Promise((resolve) => {
          accept = resolve;
        })
      : Promise.resolve(data(path)),
  );
  const view = render(<NuniMerchant />);
  await fill(view);
  fireEvent.press(view.getByRole('button', { name: '送出進駐申請' }));
  mockAuth = { ...mockAuth, session: { platformAccountId: 'pa-b', context: 'context-b' } };
  view.rerender(<NuniMerchant />);
  await view.findByText('這個帳號尚未送出進駐申請。');
  expect(view.getByLabelText('品牌名稱').props.value).toBe('');
  await act(async () => accept(receipt));
  expect(view.queryByText(/申請已收件/)).toBeNull();
  expect(view.queryByText('已送出')).toBeNull();
});

test.each([{ loading: true }, { pendingLogout: true }, { error: '無法確認帳號' }])(
  'hides merchant records when account access is uncertain: %j',
  async (change) => {
    const view = render(<NuniMerchant />);
    await fill(view);
    mockAuth = { ...mockAuth, ...change };
    view.rerender(<NuniMerchant />);
    expect(view.queryByText('我的申請')).toBeNull();
    expect(view.getByText('請先確認 Google 帳號狀態。')).toBeTruthy();
  },
);

test('a later 404 cannot prove that an earlier uncertain application was never received', async () => {
  let writes = 0;
  mockRequest.mockImplementation(async (path: string, _context: string, input?: object) => {
    if (input) throw new NuniError(++writes === 1 ? 502 : 404, 'UPSTREAM_ERROR');
    return data(path);
  });
  const view = render(<NuniMerchant />);
  await fill(view);
  fireEvent.press(view.getByRole('button', { name: '送出進駐申請' }));
  await view.findByText(/尚未確認是否收件/);
  fireEvent.press(view.getByRole('button', { name: '重試同一份申請' }));
  await waitFor(() => expect(writes).toBe(2));
  await view.findByText(/尚未確認是否收件/);
  expect(view.getByLabelText('品牌名稱').props.editable).toBe(false);
  expect(view.queryByText(/申請未被接受/)).toBeNull();
  expect(mockRequest.mock.calls.filter((call) => call[2])[1][2]).toEqual(
    mockRequest.mock.calls.filter((call) => call[2])[0][2],
  );
});

test('restores a same-account merchant draft and retries an interrupted request with the original key', async () => {
  const cache = new Map<string, unknown>();
  const ui = () => (
    <NuniDraftProvider cache={cache}>
      <NuniMerchant />
    </NuniDraftProvider>
  );
  let writes = 0;
  let accept!: (value: unknown) => void;
  mockRequest.mockImplementation((path, _context, input) => {
    if (input)
      return ++writes === 1
        ? new Promise((resolve) => {
            accept = resolve;
          })
        : Promise.resolve(receipt);
    return Promise.resolve(data(path));
  });
  const view = render(ui());
  await fill(view);
  fireEvent.press(view.getByRole('button', { name: '送出進駐申請' }));
  const original = mockRequest.mock.calls.find((call) => call[2])![2];
  mockAuth = { ...mockAuth, session: null, loading: true };
  view.rerender(ui());
  expect(view.queryByLabelText('品牌名稱')).toBeNull();
  mockAuth = {
    ...mockAuth,
    session: { ...initialSession(), context: 'revalidated' },
    loading: false,
  };
  view.rerender(ui());
  await view.findByRole('button', { name: '重試同一份申請' });
  expect(view.getByLabelText('品牌名稱').props.value).toBe('餐坊');
  expect(view.getByLabelText('品牌名稱').props.editable).toBe(false);
  fireEvent.press(view.getByRole('button', { name: '重試同一份申請' }));
  await view.findByText(/申請已收件/);
  const calls = mockRequest.mock.calls.filter((call) => call[2]);
  expect(calls).toHaveLength(2);
  expect(calls[1][1]).toBe('revalidated');
  expect(calls[1][2]).toEqual(original);
  await act(async () => accept(receipt));
});

test('a returning applicant sees the review status before opening a new application', async () => {
  mockRequest.mockImplementation(async (path) =>
    path === 'merchant-applications'
      ? { applications: [{ ...receipt, state: 'under-review' }] }
      : data(path),
  );
  const view = render(<NuniMerchant />);
  await view.findByText('審核中');
  expect(view.getByText('查看這次進駐申請')).toBeTruthy();
  expect(view.queryByLabelText('品牌名稱')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '申請另一間門市' }));
  expect(view.getByLabelText('品牌名稱')).toBeTruthy();
  expect(mockRequest.mock.calls.filter((call) => call[2])).toHaveLength(0);
});

test.each([
  ['needs-information', '1 筆申請需要補件'],
  ['approved', '申請已核准，等待門市權限'],
  ['rejected', '查看申請結果'],
  ['withdrawn', '查看申請結果'],
])(
  'guides a %s applicant from the actual receipt without creating a new application',
  async (state, title) => {
    mockRequest.mockImplementation(async (path) =>
      path === 'merchant-applications'
        ? { applications: [{ ...receipt, state, reviewerNote: '請向受理單位確認資料' }] }
        : data(path),
    );
    const view = render(<NuniMerchant />);
    await view.findByText(title);
    expect(view.getByText('審核說明：請向受理單位確認資料')).toBeTruthy();
    expect(view.queryByLabelText('品牌名稱')).toBeNull();
    expect(view.queryByRole('button', { name: /管理門市/ })).toBeNull();
    expect(mockRequest.mock.calls.filter((call) => call[2])).toHaveLength(0);
  },
);

const workspace = (locationId: string, locationName: string, extra: object = {}) => ({
  tenantId: 'school-one',
  tenantName: '第一學校',
  merchantName: '餐坊',
  locationId,
  locationName,
  campusName: '主校區',
  merchantStatus: 'active',
  locationStatus: 'open',
  publicAccess: true,
  activated: false,
  missingRequirements: [],
  ...extra,
});
function withRecords(applications: object[], workspaces: object[]) {
  mockRequest.mockImplementation(async (path: string) =>
    path === 'merchant-applications'
      ? { applications }
      : path === 'merchant-workspaces'
        ? { workspaces }
        : data(path),
  );
}

test('links an approved application only to the store at its own location', async () => {
  withRecords(
    [{ ...receipt, state: 'approved', locationId: 'loc-1' }],
    [workspace('loc-2', '第二門市'), workspace('loc-1', '第一門市')],
  );
  const view = render(<NuniMerchant />);
  await view.findByText(/選擇這筆申請的已授權門市/);
  expect(view.getByRole('button', { name: '前往管理門市：第一門市' })).toBeTruthy();
  expect(view.queryByRole('button', { name: '前往管理門市：第二門市' })).toBeNull();
});

test.each([
  {
    scenario: 'the store at its location is not listed yet',
    application: { ...receipt, state: 'approved', locationId: 'loc-1' },
    message: '這筆申請的門市尚未出現在清單，請重新載入；若仍未出現，請聯絡受理單位。',
  },
  {
    scenario: 'the application has no location yet',
    application: { ...receipt, state: 'approved' },
    message:
      '無法確認這筆申請對應哪一間門市。請在上方「我的門市」依門市名稱選擇；找不到時請聯絡受理單位。',
  },
])(
  'never sends an approved application to another store of the same school when $scenario',
  async ({ application, message }) => {
    withRecords([application], [workspace('loc-2', '第二門市')]);
    const view = render(<NuniMerchant />);
    await view.findByText(message);
    expect(view.queryByRole('button', { name: /前往管理門市/ })).toBeNull();
    expect(view.getByRole('button', { name: '管理門市：第二門市' })).toBeTruthy();
  },
);

test('a needs-information application explains how to reply instead of offering a second application', async () => {
  withRecords([{ ...receipt, state: 'needs-information', reviewerNote: '請補食品業者登錄字號' }], []);
  const view = render(<NuniMerchant />);
  await view.findByText('審核說明：請補食品業者登錄字號');
  expect(view.getByText('目前無法在 nuni 修改這筆申請或上傳補件資料。')).toBeTruthy();
  expect(
    view.getByText('不要為同一間門市再送一份申請：重新送出會變成另一筆申請，不會補進這一筆。'),
  ).toBeTruthy();
  expect(view.queryByRole('button', { name: '申請另一間門市' })).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '申請不同地點的門市' }));
  fireEvent.press(view.getByRole('button', { name: '第一學校' }));
  fireEvent.press(view.getByRole('button', { name: '主校區' }));
  for (const [label, value] of Object.entries(values))
    fireEvent.changeText(view.getByLabelText(label), label === '門市名稱' ? ' 第一門市 ' : value);
  fireEvent.press(view.getByRole('button', { name: '送出進駐申請' }));
  expect(
    view.getByText(
      '「第一門市」已有待補件的申請。請依審核說明向受理單位補件，不要重新申請同一間門市。',
    ),
  ).toBeTruthy();
  expect(mockRequest.mock.calls.filter((call) => call[2])).toHaveLength(0);
  fireEvent.changeText(view.getByLabelText('門市名稱'), '第二門市');
  fireEvent.press(view.getByRole('button', { name: '送出進駐申請' }));
  await waitFor(() => expect(mockRequest.mock.calls.filter((call) => call[2])).toHaveLength(1));
});

test('a needs-information application without a reviewer note says so and shows the venue note', async () => {
  mockRequest.mockImplementation(async (path: string) =>
    path === 'merchant-applications'
      ? { applications: [{ ...receipt, state: 'needs-information', reviewerNote: '' }] }
      : path === 'merchant-onboarding-programs'
        ? { programs: [{ ...programs[0], note: '補件請寄 merchants@school-one.example' }] }
        : data(path),
  );
  const view = render(<NuniMerchant />);
  await view.findByText(
    '這筆申請沒有附上審核說明。請重新載入；仍沒有說明時，請向受理單位確認需要補哪些資料。',
  );
  expect(view.getByText('受理場域說明：補件請寄 merchants@school-one.example')).toBeTruthy();
  expect(view.queryByText(/審核說明：/)).toBeNull();
});
