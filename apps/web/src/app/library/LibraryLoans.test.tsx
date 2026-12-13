import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import LibraryPage from './page';

const state = vi.hoisted(() => ({
  uid: 'alice',
  loading: false,
  enabled: true,
  configured: true,
  schoolId: 'pu',
  read: vi.fn(),
  renew: vi.fn(),
  catalog: vi.fn(),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({
    status: 'ready',
    schoolName: state.schoolId === 'pu' ? '靜宜大學' : '清華大學',
    schoolId: state.schoolId,
    schoolSearch: '?schoolId=' + state.schoolId,
  }),
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({
    user: state.uid ? { uid: state.uid, displayName: state.uid } : null,
    loading: state.loading,
  }),
}));
vi.mock('@/lib/firebase', () => ({
  getCurrentUser: () => (state.uid ? { uid: state.uid } : null),
  isFirebaseConfigured: () => state.configured,
  getDb: () => ({}),
  getFunctionsInstance: () => ({}),
  renewLibraryLoan: state.renew,
}));
vi.mock('@/lib/functionsUrl', () => ({ areFunctionsConfigured: () => state.enabled }));
vi.mock('firebase/functions', () => ({
  httpsCallable: (_: unknown, name: string) => {
    if (name !== 'proxyLibraryOpacSearch') throw new Error('Unexpected callable');
    return state.catalog;
  },
}));
vi.mock('firebase/firestore', () => ({
  collection: (_: unknown, ...parts: string[]) => parts.join('/'),
  query: (ref: string, filter: string[]) => [ref, filter],
  where: (...terms: string[]) => terms,
  getDocsFromServer: state.read,
}));

function loan(id: string, title: string, due = '2026-12-18T11:00:00.000Z') {
  return {
    id,
    data: () => ({
      bookTitle: title,
      schoolId: 'pu',
      userId: 'alice',
      status: 'borrowed',
      dueAt: { toDate: () => new Date(due) },
      renewCount: 0,
    }),
  };
}

const fresh = {
  metadata: { fromCache: false, hasPendingWrites: false },
  docs: [loan('A', '校史'), loan('B', '設計'), loan('C', '資料庫')],
};
const success = { success: true, newDueAt: '2026-12-25T11:00:00.000Z', renewCount: 1 };
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
function open() {
  const view = render(<LibraryPage />);
  click('借閱帳號');
  return view;
}
async function select() {
  const view = open();
  for (const checkbox of await screen.findAllByRole('checkbox')) fireEvent.click(checkbox);
  click('申請續借');
  return view;
}
beforeEach(() => {
  Object.assign(state, {
    uid: 'alice',
    loading: false,
    enabled: true,
    configured: true,
    schoolId: 'pu',
  });
  state.read.mockReset().mockResolvedValue(fresh);
  state.renew.mockReset();
  state.catalog.mockReset();
});
afterEach(cleanup);

it('never reads personal records from the catalog and retains the selected search field', async () => {
  const view = render(<LibraryPage />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '設計' } });
  fireEvent.change(screen.getByLabelText('搜尋範圍'), { target: { value: 'Title' } });
  expect(state.read).not.toHaveBeenCalled();
  click('借閱帳號');
  await screen.findByText('校史');
  expect(state.read).toHaveBeenCalledWith(['schools/pu/libraryLoans', ['userId', '==', 'alice']]);
  click('館藏');
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('設計');
  expect(screen.getByDisplayValue('書名')).toBeTruthy();
  state.schoolId = 'nthu';
  view.rerender(<LibraryPage />);
  expect(screen.queryByDisplayValue('設計')).toBeNull();
});

it('requires explicit review, prevents repeated submission and checks each result separately', async () => {
  let complete!: (value: typeof success) => void;
  state.renew
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    )
    .mockRejectedValueOnce({ code: 'functions/failed-precondition' })
    .mockRejectedValueOnce(new Error('network lost'));
  await select();
  expect(screen.getByText('alice')).toBeTruthy();
  expect(screen.getByText('靜宜大學')).toBeTruthy();
  click('返回我的借閱');
  expect(state.renew).not.toHaveBeenCalled();
  click('申請續借');
  const submit = screen.getByRole('button', { name: '送出續借申請' });
  fireEvent.click(submit);
  fireEvent.click(submit);
  expect(state.renew).toHaveBeenCalledTimes(1);
  expect((screen.getByRole('button', { name: '館藏' }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => complete(success));
  expect(await screen.findByText('部分續借完成')).toBeTruthy();
  expect(screen.getByText('新到期日 2026/12/25 下午7:00')).toBeTruthy();
  expect(screen.getByText('未能續借')).toBeTruthy();
  expect(screen.getByText('結果待核對')).toBeTruthy();
  expect(state.renew.mock.calls.map(([input]) => input.loanId)).toEqual(['A', 'B', 'C']);
  expect(state.renew).toHaveBeenCalledWith({
    schoolId: 'pu',
    loanId: 'A',
    expectedLoanVersion: expect.stringMatching(/^[0-9a-f]{64}$/),
  });
  state.read.mockResolvedValue({ ...fresh, docs: [loan('A', '校史', success.newDueAt)] });
  click('重新核對借閱');
  expect(await screen.findByText('到期日 2026/12/25 下午7:00')).toBeTruthy();
  expect(state.renew).toHaveBeenCalledTimes(3);
});

it.each(['user', 'school'])(
  'stops a partially sent batch on %s change and hides old results',
  async (change) => {
    let complete!: (value: typeof success) => void;
    state.renew.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const view = await select();
    click('送出續借申請');
    if (change === 'user') state.uid = 'bob';
    else state.schoolId = 'nthu';
    view.rerender(<LibraryPage />);
    await act(async () => complete(success));
    expect(state.renew).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('校史')).toBeNull();
    expect(screen.queryByText('已完成')).toBeNull();
  },
);

it('provides campus-specific sign-in or a closed state without reading as a guest', () => {
  state.uid = '';
  const view = open();
  const login = screen.getByRole('link', { name: '登入 TronClass 查看站內借閱' });
  expect(decodeURIComponent(login.getAttribute('href')!)).toContain(
    'returnUrl=/library?view=loans&schoolId=pu',
  );
  state.configured = false;
  view.rerender(<LibraryPage />);
  expect(screen.getByText('站內借閱尚未開通')).toBeTruthy();
  expect(screen.getByRole('link', { name: '前往我的借閱紀錄（另開分頁）' })).toBeTruthy();
  expect(state.read).not.toHaveBeenCalled();
});

it('rejects cached data, allows a fresh retry, and keeps renewals off without functions', async () => {
  state.enabled = false;
  state.read.mockResolvedValueOnce({ ...fresh, metadata: { fromCache: true } });
  open();
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByText('校史')).toBeNull();
  click('重新核對借閱');
  await screen.findByText('校史');
  expect(screen.getByText('站內續借尚未開通')).toBeTruthy();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(state.renew).not.toHaveBeenCalled();
});

function catalogResponse(rows: Record<string, string>[]) {
  const values = rows.map((row) => ({
    ref: Object.entries(row).map(([key, value]) => ({ key, value })),
  }));
  return { data: { ok: true, graphql: { data: { search: { list: { values } } } } } };
}

it('renders only real catalog results, narrows the detail link and keeps the official fallback', async () => {
  state.catalog.mockResolvedValue(
    catalogResponse([
      {
        sid: '14',
        title2pu: '資料庫概論',
        subject: '資訊',
        callNo: '312',
        publisher: '測試出版',
        marc: 'MARC 測試',
        url: 'https://unrelated.example',
      },
      { sid: '../private', title: '不可顯示' },
      {
        sid: '14',
        title2pu: '資料庫概論',
        subject: '資訊',
        callNo: '312',
        publisher: '測試出版',
        marc: 'MARC 測試',
      },
    ]),
  );
  render(<LibraryPage />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '  資料庫  ' } });
  fireEvent.change(screen.getByLabelText('搜尋範圍'), { target: { value: 'Title' } });
  click('搜尋館藏');
  expect(await screen.findByText('找到 1 筆館藏')).toBeTruthy();
  expect(state.catalog).toHaveBeenCalledWith({ field: 'Title', keyword: '資料庫' });
  expect(screen.queryByText('不可顯示')).toBeNull();
  fireEvent.click(screen.getByText('資料庫概論'));
  expect(screen.getByText('資訊 · 312')).toBeTruthy();
  expect(screen.getByText('MARC 編目資料')).toBeTruthy();
  expect(screen.getByRole('link', { name: '前往館方複本與預約（另開分頁）' }).getAttribute('href')).toBe(
    'https://webpacx.lib.pu.edu.tw/bookDetail?id=14',
  );
  expect(screen.getByRole('button', { name: '搜尋學校館藏（另開分頁）' })).toBeTruthy();
  expect(state.read).not.toHaveBeenCalled();
});

it('separates unavailable, pending and empty results and discards stale queries', async () => {
  let resolve!: (value: unknown) => void;
  state.catalog
    .mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    )
    .mockResolvedValueOnce({ data: { ok: false, bodyPreview: '<private>' } })
    .mockResolvedValueOnce(catalogResponse([]));
  const view = render(<LibraryPage />);
  const input = screen.getByRole('searchbox');
  fireEvent.change(input, { target: { value: '第一筆' } });
  click('搜尋館藏');
  expect(screen.getByText('正在查詢館藏…')).toBeTruthy();
  fireEvent.change(input, { target: { value: '第二筆' } });
  click('搜尋館藏');
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByText('<private>')).toBeNull();
  click('重新查詢館藏');
  expect(await screen.findByText('尚未查到可顯示的館藏')).toBeTruthy();
  await act(async () => resolve(catalogResponse([{ sid: '42', title: '第一筆回覆' }])));
  expect(screen.queryByText('第一筆回覆')).toBeNull();
  state.schoolId = 'nthu';
  view.rerender(<LibraryPage />);
  expect(screen.queryByRole('button', { name: '搜尋館藏' })).toBeNull();
  expect(screen.queryByText('尚未查到可顯示的館藏')).toBeNull();
});

it('never claims a clipboard success after an edit, and selects the keyword on failure', async () => {
  let resolve!: () => void;
  const writeText = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<void>((done) => {
          resolve = done;
        }),
    )
    .mockRejectedValueOnce(new Error('denied'))
    .mockResolvedValueOnce(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  try {
    render(<LibraryPage />);
    const input = screen.getByRole('searchbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '第一筆' } });
    click('複製查詢字詞');
    fireEvent.change(input, { target: { value: '第二筆' } });
    await act(async () => resolve());
    expect(screen.queryByText('查詢字詞已複製')).toBeNull();
    click('複製查詢字詞');
    expect(await screen.findByText('請手動複製查詢字詞')).toBeTruthy();
    expect(input.selectionEnd).toBe(input.value.length);
    click('複製查詢字詞');
    expect(await screen.findByText('查詢字詞已複製')).toBeTruthy();
    expect(writeText).toHaveBeenLastCalledWith('第二筆');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('isolates the search draft and results across sign-ins', async () => {
  state.catalog.mockResolvedValue(catalogResponse([{ sid: '10', title: '校史詳情' }]));
  const view = render(<LibraryPage />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '校史' } });
  click('搜尋館藏');
  await screen.findByText('校史詳情');
  state.uid = 'bob';
  view.rerender(<LibraryPage />);
  expect(screen.queryByText('校史詳情')).toBeNull();
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
});

it('offers a handoff if an official catalog form is blocked and clears it for the next query', () => {
  render(<LibraryPage />);
  const field = screen.getByRole('searchbox');
  fireEvent.change(field, { target: { value: '校史' } });
  const blocked = Object.assign(new Event('securitypolicyviolation'), {
    effectiveDirective: 'form-action',
    disposition: 'enforce',
    blockedURI: 'https://webpacx.lib.pu.edu.tw/search',
  });
  fireEvent(document, blocked);
  expect(screen.getByRole('alert').textContent).toContain('無法開啟館藏查詢');
  fireEvent.change(field, { target: { value: '校園' } });
  expect(screen.queryByRole('alert')).toBeNull();
});
