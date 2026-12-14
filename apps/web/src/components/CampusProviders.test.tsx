const profileRead = vi.hoisted(() => vi.fn());
vi.mock('@/lib/firebase', () => ({ getDb: () => ({}) }));
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, collection: string, uid: string) => `${collection}/${uid}`,
  getDoc: profileRead,
}));
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CampusProviders } from './CampusProviders';
import { SchoolSelector } from './SchoolSelector';
import { schoolPreferenceKey, useSelectedSchool } from './SelectedSchoolProvider';
import { useNuniSession } from '@/features/nuni/Session';
import { useClientHydrated } from '@/lib/useClientHydrated';
const navigation = vi.hoisted(() => ({ pathname: '/', search: '' }));
const user = vi.hoisted(() => ({ uid: 'alice' as string | null }));
vi.mock('./AuthGuard', () => ({
  useOptionalAuth: () => null,
  useAuth: () => ({ user: user.uid ? { uid: user.uid } : null, loading: false }),
}));
vi.mock('./TronClassConnectProvider', () => ({
  TronClassConnectProvider: ({ children }: { children: ReactNode }) => children,
  useTronClassConnectEnabled: () => false,
}));
vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(navigation.search),
  useRouter: () => ({ replace: vi.fn() }),
}));
const fetcher = vi.fn();
const response = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
beforeEach(() => {
  profileRead.mockReset().mockResolvedValue({ get: () => undefined });
  user.uid = 'alice';
  navigation.pathname = '/';
  navigation.search = '';
  localStorage.clear();
  vi.stubGlobal('fetch', fetcher.mockReset());
});
function View() {
  const school = useSelectedSchool();
  return (
    <>
      <label>
        未儲存筆記
        <input />
      </label>
      <SchoolSelector />
      <output>{school.selectedSchoolId || 'all'}</output>
    </>
  );
}

it('keeps a resolved session and campus when route content remounts inside the shared providers', async () => {
  navigation.search = '?campus=pu';
  fetcher.mockImplementation((url: string) => Promise.resolve(response(
    url === '/api/schools'
      ? { schools: [{ id: 'pu', name: '靜宜大學', status: 'open' }] }
      : { authenticated: false },
  )));
  const snapshots: Array<{ school: string | null; loading: boolean; hydrated: boolean }> = [];
  function RouteContent() {
    const school = useSelectedSchool();
    const session = useNuniSession();
    const hydrated = useClientHydrated();
    const loading = school.loading || school.catalogStatus !== 'ready' || session.loading;
    snapshots.push({ school: school.selectedSchoolId, loading, hydrated });
    return <output data-testid="navigation-context">{loading ? 'checking' : school.selectedSchoolId}</output>;
  }
  const { rerender } = render(<CampusProviders><RouteContent key="today" /></CampusProviders>);
  await waitFor(() => expect(screen.getByTestId('navigation-context').textContent).toBe('pu'));
  snapshots.length = 0;

  navigation.pathname = '/library';
  rerender(<CampusProviders><RouteContent key="library" /></CampusProviders>);
  expect(snapshots.length).toBeGreaterThan(0);
  expect(snapshots.every((snapshot) => snapshot.school === 'pu' && !snapshot.loading && snapshot.hydrated)).toBe(true);
  expect(fetcher.mock.calls.filter(([url]) => url === '/api/nuni/session')).toHaveLength(1);
  expect(fetcher.mock.calls.filter(([url]) => url === '/api/schools')).toHaveLength(1);
});
it('keeps existing page content and unsaved edits when the directory cannot load or is retried', async () => {
  fetcher.mockImplementation((url: string) =>
    url === '/api/nuni/session'
      ? Promise.resolve(response({ authenticated: false }))
      : Promise.resolve(response({}, 503)),
  );
  render(
    <CampusProviders>
      <View />
    </CampusProviders>,
  );
  fireEvent.change(screen.getByLabelText('未儲存筆記'), { target: { value: '既有課程草稿' } });
  expect(await screen.findByRole('alert')).toBeTruthy();
  fetcher.mockImplementation((url: string) =>
    Promise.resolve(
      response(
        url === '/api/nuni/session'
          ? { authenticated: false }
          : { schools: [{ id: 'pu', name: '靜宜大學', status: 'open' }] },
      ),
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: '重新讀取目錄' }));
  expect(await screen.findByRole('combobox', { name: '瀏覽校園' })).toBeTruthy();
  expect((screen.getByLabelText('未儲存筆記') as HTMLInputElement).value).toBe('既有課程草稿');
});
it('retries a 429 school catalog once and becomes ready', async () => {
  let directoryCalls = 0;
  fetcher.mockImplementation((url: string) => {
    if (url === '/api/nuni/session') return Promise.resolve(response({ authenticated: false }));
    if (url !== '/api/schools') return Promise.resolve(response({ authenticated: false }));
    directoryCalls += 1;
    if (directoryCalls === 1) {
      return Promise.resolve(
        new Response(JSON.stringify({}), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '0' },
        }),
      );
    }
    return Promise.resolve(
      response({ schools: [{ id: 'pu', name: '靜宜大學', status: 'open' }] }),
    );
  });
  function Status() {
    const school = useSelectedSchool();
    return <output data-testid="catalog-status">{school.catalogStatus}</output>;
  }
  render(
    <CampusProviders>
      <Status />
    </CampusProviders>,
  );
  await waitFor(() => expect(screen.getByTestId('catalog-status').textContent).toBe('ready'));
  expect(directoryCalls).toBe(2);
});

it('searches the live directory by bundled shorthand and preserves live names, status and hints', async () => {
  fetcher.mockImplementation((url: string) =>
    Promise.resolve(
      response(
        url === '/api/schools'
          ? {
              schools: [
                { id: 'nthu', name: '國立清華大學', status: 'not-open' },
                { id: 'nchu', name: '國立中興大學', status: 'open' },
                { id: 'nycu', name: '國立陽明交通大學', status: 'open' },
                {
                  id: 'ntu',
                  name: '校園目錄名稱',
                  status: 'not-open',
                  shortName: '目錄簡稱',
                  code: 'ACTUAL',
                  aliases: ['目錄別名'],
                  domains: ['catalog.example.edu'],
                },
              ],
            }
          : { authenticated: false },
      ),
    ),
  );
  render(
    <CampusProviders>
      <View />
    </CampusProviders>,
  );
  const field = await screen.findByRole('searchbox');
  for (const query of ['清大', 'nthu.edu.tw']) {
    fireEvent.change(field, { target: { value: query } });
    expect(screen.getByRole('button', { name: /國立清華大學.*NTHU.*校務尚未開通/ })).toBeTruthy();
  }
  fireEvent.change(field, { target: { value: '中興' } });
  expect(screen.getByRole('button', { name: /國立中興大學.*NCHU/ })).toBeTruthy();
  fireEvent.change(field, { target: { value: '交大' } });
  expect(screen.getByRole('button', { name: /國立陽明交通大學/ })).toBeTruthy();
  for (const query of ['目錄簡稱', 'ACTUAL', '目錄別名', 'catalog.example.edu']) {
    fireEvent.change(field, { target: { value: query } });
    expect(screen.getByRole('button', { name: /校園目錄名稱.*ACTUAL.*校務尚未開通/ })).toBeTruthy();
  }
  fireEvent.change(field, { target: { value: '靜宜' } });
  expect(screen.getByRole('status', { name: '校園搜尋結果' }).textContent).toContain('找不到符合');
  expect(screen.queryByRole('button', { name: /靜宜/ })).toBeNull();
});

it('uses bundled ambiguous codes only as search hints until a campus is chosen', async () => {
  navigation.search = '?school=TCU';
  fetcher.mockImplementation((url: string) =>
    Promise.resolve(
      response(
        url === '/api/schools'
          ? { schools: [{ id: 'tw-taichung-uni-a', name: '校園甲', status: 'not-open' }] }
          : { authenticated: false },
      ),
    ),
  );
  render(
    <CampusProviders>
      <View />
    </CampusProviders>,
  );
  const field = await screen.findByRole('searchbox');
  expect(screen.getByRole('combobox', { name: '瀏覽校園' })).toHaveProperty('value', '__unavailable');
  fireEvent.change(field, { target: { value: 'TCU' } });
  expect(screen.getByRole('button', { name: /校園甲.*TCU/ })).toBeTruthy();
  expect(screen.getByText('目前瀏覽：重新選擇校園')).toBeTruthy();
});

it('uses real directory state and does not transfer an account school choice to another account', async () => {
  fetcher.mockImplementation((url: string) =>
    Promise.resolve(
      response(
        url === '/api/nuni/session'
          ? { authenticated: false }
          : {
              schools: [
                { id: 'pu', name: '靜宜大學', status: 'not-open' },
                { id: 'nthu', name: '國立清華大學', status: 'open' },
              ],
            },
      ),
    ),
  );
  const view = render(
    <CampusProviders>
      <View />
    </CampusProviders>,
  );
  await screen.findByRole('combobox', { name: '瀏覽校園' });
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'nthu' } });
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('nthu'));
  expect(screen.getByRole('option', { name: /靜宜大學.*校務尚未開通/ })).toBeTruthy();
  user.uid = 'bob';
  view.rerender(
    <CampusProviders>
      <View />
    </CampusProviders>,
  );
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('all'));
  expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('');
  user.uid = 'alice';
  view.rerender(
    <CampusProviders>
      <View />
    </CampusProviders>,
  );
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('nthu'));
});

for (const field of ['schoolId', 'primarySchoolId']) {
  it(`以帳號既有 ${field} 作為瀏覽預設並正規化公開學校代碼`, async () => {
    profileRead.mockResolvedValue({ get: (key: string) => key === field ? 'tw-pu' : undefined });
    fetcher.mockImplementation((url: string) => Promise.resolve(response(
      url === '/api/nuni/session' ? { authenticated: false } : { schools: [{ id: 'pu', name: '靜宜大學' }] },
    )));
    render(<CampusProviders><View /></CampusProviders>);
    await waitFor(() => expect(screen.getByRole('combobox', { name: '瀏覽校園' }).getAttribute('disabled')).toBeNull());
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('pu');
    expect(profileRead).toHaveBeenCalledWith('users/alice');
    // 帳號預設學校不會被存成偏好；助理自己的裝置紀錄不算在內。
    expect(Object.keys(localStorage).filter((key) => !key.startsWith('campus.agent-mind.v1:'))).toEqual([]);
  });
}

it.each([['', 'pu'], ['campus=nthu', 'nthu'], ['campus=all', '']])(
  'uses the signed-in TronClass campus as the default while respecting %s', async (search, expected) => {
    navigation.pathname = '/timetable';
    navigation.search = search;
    user.uid = null;
    fetcher.mockImplementation((url: string) => Promise.resolve(response(url === '/api/nuni/session'
      ? { authenticated: true, platformAccountId: 'pa_11111111-1111-4111-8111-111111111111',
          isPlatformOperator: false, context: 'a'.repeat(43), courseworkRevision: 'c'.repeat(32) }
      : { schools: [{ id: 'pu', name: '靜宜大學' }, { id: 'nthu', name: '國立清華大學' }] })));
    render(<CampusProviders><View /></CampusProviders>);
    const selector = await screen.findByRole('combobox', { name: '瀏覽校園' }) as HTMLSelectElement;
    await waitFor(() => expect(selector.value).toBe(expected));
    expect(profileRead).not.toHaveBeenCalled();
  },
);

it('帳號學校讀取中維持載入，失敗後仍可選校', async () => {
  let rejectRead!: (reason: Error) => void;
  profileRead.mockImplementation(() => new Promise((_resolve, reject) => { rejectRead = reject; }));
  fetcher.mockImplementation((url: string) => Promise.resolve(response(
    url === '/api/nuni/session' ? { authenticated: false } : { schools: [{ id: 'pu', name: '靜宜大學' }] },
  )));
  render(<CampusProviders><View /></CampusProviders>);
  await waitFor(() => expect(fetcher).toHaveBeenCalledWith('/api/schools', expect.anything()));
  expect(screen.queryByRole('combobox', { name: '瀏覽校園' })).toBeNull();
  await act(async () => rejectRead(new Error('讀取失敗')));
  const selector = await screen.findByRole('combobox', { name: '瀏覽校園' });
  expect((selector as HTMLSelectElement).value).toBe('');
  fireEvent.change(selector, { target: { value: 'pu' } });
  expect((selector as HTMLSelectElement).value).toBe('pu');
});

it('切換帳號後忽略舊帳號延遲回傳的學校', async () => {
  let resolveAlice!: (value: unknown) => void;
  let resolveBob!: (value: unknown) => void;
  profileRead.mockImplementation((path: string) => new Promise((resolve) => {
    if (path === 'users/alice') resolveAlice = resolve;
    else resolveBob = resolve;
  }));
  fetcher.mockImplementation((url: string) => Promise.resolve(response(
    url === '/api/nuni/session' ? { authenticated: false } : { schools: [
      { id: 'pu', name: '靜宜大學' }, { id: 'nthu', name: '國立清華大學' },
    ] },
  )));
  const view = render(<CampusProviders><View /></CampusProviders>);
  await waitFor(() => expect(profileRead).toHaveBeenCalledWith('users/alice'));
  user.uid = 'bob';
  view.rerender(<CampusProviders><View /></CampusProviders>);
  await act(async () => resolveAlice({ get: () => 'pu' }));
  expect(screen.queryByRole('combobox', { name: '瀏覽校園' })).toBeNull();
  await act(async () => resolveBob({ get: () => 'nthu' }));
  expect((await screen.findByRole('combobox', { name: '瀏覽校園' }) as HTMLSelectElement).value).toBe('nthu');
});


afterEach(() => { vi.useRealTimers(); });

function pendingAccountSchool() {
  let resolveRead!: (value: unknown) => void;
  profileRead.mockImplementation(() => new Promise((resolve) => { resolveRead = resolve; }));
  fetcher.mockImplementation((url: string) => Promise.resolve(response(
    url === '/api/nuni/session' ? { authenticated: false } : { schools: [
      { id: 'pu', name: '靜宜大學' }, { id: 'nthu', name: '國立清華大學' },
    ] },
  )));
  return () => resolveRead({ get: () => 'pu' });
}

it.each([
  ['campus=all', undefined, ''],
  ['schoolId=all', undefined, ''],
  ['campus=nthu', undefined, 'nthu'],
  ['schoolId=nthu', undefined, 'nthu'],
  ['', 'nthu', 'nthu'],
  ['', null, ''],
] as const)('網址 %s、偏好 %s 不必等待帳號學校即可選校', async (query, saved, expected) => {
  navigation.search = query;
  if (saved !== undefined) {
    localStorage.setItem(schoolPreferenceKey('alice|'), JSON.stringify({ schoolId: saved }));
  }
  const resolveRead = pendingAccountSchool();
  render(<CampusProviders><View /></CampusProviders>);
  const selector = await screen.findByRole('combobox', { name: '瀏覽校園' });
  expect((selector as HTMLSelectElement).value).toBe(expected);
  expect((selector as HTMLSelectElement).disabled).toBe(false);
  await act(async () => resolveRead());
  expect((selector as HTMLSelectElement).value).toBe(expected);
  fireEvent.change(selector, { target: { value: expected === 'nthu' ? 'pu' : 'nthu' } });
  expect(JSON.parse(localStorage.getItem(schoolPreferenceKey('alice|'))!).schoolId)
    .toBe(expected === 'nthu' ? 'pu' : 'nthu');
});

it('無網址與偏好時等待帳號學校，逾時退回不限校園且仍可手動選校', async () => {
  const resolveRead = pendingAccountSchool();
  vi.useFakeTimers();
  await act(async () => { render(<CampusProviders><View /></CampusProviders>); });
  await act(async () => { await vi.advanceTimersByTimeAsync(5_999); });
  expect(screen.queryByRole('combobox', { name: '瀏覽校園' })).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  const selector = screen.getByRole('combobox', { name: '瀏覽校園' });
  expect((selector as HTMLSelectElement).value).toBe('');
  await act(async () => resolveRead());
  expect((selector as HTMLSelectElement).value).toBe('');
  fireEvent.change(selector, { target: { value: 'nthu' } });
  expect((selector as HTMLSelectElement).value).toBe('nthu');
});

it('沒有網址或偏好時，不先顯示不限校園再跳到帳號學校', async () => {
  const resolveRead = pendingAccountSchool();
  render(<CampusProviders><View /></CampusProviders>);
  await waitFor(() => expect(fetcher).toHaveBeenCalledWith('/api/schools', expect.anything()));
  expect(screen.queryByRole('combobox', { name: '瀏覽校園' })).toBeNull();
  await act(async () => resolveRead());
  expect((await screen.findByRole('combobox', { name: '瀏覽校園' }) as HTMLSelectElement).value).toBe('pu');
});
