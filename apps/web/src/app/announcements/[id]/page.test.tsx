import { Suspense } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { getDocFromServer } from 'firebase/firestore';
import AnnouncementDetailPage from './page';

const account = vi.hoisted(() => ({
  user: { uid: 'alice' } as { uid: string } | null,
  loading: false,
}));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => account }));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children, schoolName }: { children: React.ReactNode; schoolName: string }) => (
    <main>
      <p>{schoolName}</p>
      {children}
    </main>
  ),
}));
vi.mock('@/lib/firebase', () => ({ getDb: () => ({}), isFirebaseConfigured: () => true }));
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...path: string[]) => ({ path: path.join('/') }),
  getDocFromServer: vi.fn(),
  collection: vi.fn(),
  getDocsFromServer: vi.fn(),
  limit: vi.fn(),
  orderBy: vi.fn(),
  query: vi.fn(),
  where: vi.fn(),
}));
function snapshot(values: Record<string, unknown> | null = {}) {
  return {
    id: 'notice-1',
    exists: () => values !== null,
    data: () =>
      values === null
        ? undefined
        : {
            title: '實際公告詳情',
            body: '這是發布單位提供的全文。',
            schoolId: 'pu',
            publishedAt: { toDate: () => new Date('2026-10-08T02:00:00Z') },
            ...values,
          },
  } as unknown as Awaited<ReturnType<typeof getDocFromServer>>;
}
function deferred() {
  let resolve!: (value: ReturnType<typeof snapshot>) => void;
  const promise = new Promise<ReturnType<typeof snapshot>>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}
function props(id = 'notice-1', schoolId = 'pu') {
  return { params: Promise.resolve({ id }), searchParams: Promise.resolve({ schoolId }) };
}
function subject(input: ReturnType<typeof props>) {
  return (
    <Suspense fallback={<p>載入網址</p>}>
      <AnnouncementDetailPage {...input} />
    </Suspense>
  );
}
async function mount(input = props()) {
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(subject(input));
  });
  return { view, input };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.mocked(getDocFromServer).mockReset().mockResolvedValue(snapshot());
  account.user = { uid: 'alice' };
  account.loading = false;
});

it('opens the real public document and does not read a course collection or demo association', async () => {
  account.user = null;
  vi.mocked(getDocFromServer).mockResolvedValue(snapshot({ relatedCourseId: 'private-course' }));
  await mount();
  await screen.findByText('實際公告詳情');
  expect(screen.getByText('這是發布單位提供的全文。')).toBeTruthy();
  expect(getDocFromServer).toHaveBeenCalledExactlyOnceWith({
    path: 'schools/pu/announcements/notice-1',
  });
  expect(screen.queryByRole('link', { name: /前往.*課程/ })).toBeNull();
  expect(screen.getByRole('link', { name: '← 返回公告列表' }).getAttribute('href')).toBe(
    '/announcements?schoolId=pu',
  );
});

it('ignores stored demo administrator rights, edits and takedowns', async () => {
  localStorage.setItem('demoRole', 'admin');
  localStorage.setItem(
    'demoStore',
    JSON.stringify({
      announcementEdits: { 'notice-1': { title: '假編輯' } },
      takenDownAnnouncementIds: ['notice-1'],
    }),
  );
  await mount();
  await screen.findByText('實際公告詳情');
  expect(screen.queryByText('假編輯')).toBeNull();
  expect(screen.queryByRole('button', { name: /編輯|下架|發布|核准/ })).toBeNull();
  expect(screen.queryByText(/王大明|黃主任/)).toBeNull();
});

it('uses the existing legacy document only after confirmed canonical absence and matching school', async () => {
  vi.mocked(getDocFromServer)
    .mockResolvedValueOnce(snapshot(null))
    .mockResolvedValueOnce(snapshot({ title: '舊集合真實公告' }));
  await mount();
  await screen.findByText('舊集合真實公告');
  expect(getDocFromServer).toHaveBeenNthCalledWith(2, { path: 'announcements/notice-1' });
});

it.each(['nthu', undefined])(
  'does not reveal a legacy document belonging to another or unspecified school (%s)',
  async (schoolId) => {
    vi.mocked(getDocFromServer)
      .mockResolvedValueOnce(snapshot(null))
      .mockResolvedValueOnce(snapshot({ title: '不屬於此學校', schoolId }));
    await mount();
    await screen.findByText('找不到這則公告');
    expect(screen.queryByText('不屬於此學校')).toBeNull();
  },
);

it('renders not-found only after both public documents are confirmed absent', async () => {
  vi.mocked(getDocFromServer).mockResolvedValue(snapshot(null));
  await mount();
  await screen.findByText('找不到這則公告');
  expect(getDocFromServer).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert')).toBeNull();
});

function expectAnnouncementDetailFailure() {
  expect(screen.getByRole('heading', { name: '暫時讀不到資料，請稍後再試' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '再試一次' })).toBeTruthy();
  expect(screen.queryByText('這間學校的公告還沒上架。')).toBeNull();
  expect(screen.queryByText('找不到這則公告')).toBeNull();
  expect(screen.queryByRole('link', { name: '教務處' })).toBeNull();
}

it.each([
  [
    'permission-denied',
    Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }),
  ],
  ['unavailable', Object.assign(new Error('offline'), { code: 'unavailable' })],
])(
  'shows a retryable unread message when Firestore detail read fails with %s',
  async (_code, error) => {
    vi.mocked(getDocFromServer).mockRejectedValueOnce(error);
    await mount();
    expect(await screen.findByRole('heading', { name: '暫時讀不到資料，請稍後再試' })).toBeTruthy();
    expectAnnouncementDetailFailure();
    expect(screen.queryByText('請確認網路')).toBeNull();
    expect(screen.queryByText('暫時無法讀取這則公告')).toBeNull();
    expect(getDocFromServer).toHaveBeenCalledTimes(1);
    const pending = deferred();
    vi.mocked(getDocFromServer).mockReturnValueOnce(pending.promise);
    fireEvent.click(screen.getByRole('button', { name: '再試一次' }));
    expect(screen.getByText('正在讀取公告…')).toBeTruthy();
    expect(screen.queryByText('暫時讀不到資料，請稍後再試')).toBeNull();
    await act(async () => pending.resolve(snapshot()));
    await screen.findByText('實際公告詳情');
    expect(screen.queryByText('暫時讀不到資料，請稍後再試')).toBeNull();
  },
);

it('reports a legacy source failure separately from a missing document', async () => {
  vi.mocked(getDocFromServer)
    .mockResolvedValueOnce(snapshot(null))
    .mockRejectedValueOnce(new Error('unavailable'));
  await mount();
  expect(await screen.findByRole('heading', { name: '暫時讀不到資料，請稍後再試' })).toBeTruthy();
  expectAnnouncementDetailFailure();
  expect(screen.queryByText('請確認網路')).toBeNull();
});

it('rejects inconsistent canonical school metadata', async () => {
  vi.mocked(getDocFromServer).mockResolvedValue(snapshot({ schoolId: 'nthu', title: '錯校公告' }));
  await mount();
  expect(await screen.findByRole('heading', { name: '暫時讀不到資料，請稍後再試' })).toBeTruthy();
  expectAnnouncementDetailFailure();
  expect(screen.queryByText('錯校公告')).toBeNull();
  expect(screen.queryByText('請確認網路')).toBeNull();
});

it('never uses a crafted announcement ID as a Firestore subcollection path', async () => {
  await mount(props('notice-1/private/secret'));
  await screen.findByText('找不到這則公告');
  expect(getDocFromServer).not.toHaveBeenCalled();
});

it('does not show unpublished copy before the first detail document returns', async () => {
  const pending = deferred();
  vi.mocked(getDocFromServer).mockReturnValueOnce(pending.promise);
  await mount();
  expect(screen.getByText('正在讀取公告…')).toBeTruthy();
  expect(screen.queryByText('這間學校的公告還沒上架。')).toBeNull();
  expect(screen.queryByText('暫時讀不到資料，請稍後再試')).toBeNull();
  expect(screen.queryByText('找不到這則公告')).toBeNull();
  await act(async () => pending.resolve(snapshot()));
  await screen.findByText('實際公告詳情');
});

it('hides the previous detail immediately when changing to another account', async () => {
  const { view, input } = await mount();
  await screen.findByText('實際公告詳情');
  const next = deferred();
  vi.mocked(getDocFromServer).mockReturnValueOnce(next.promise);
  account.user = { uid: 'bob' };
  view.rerender(subject(input));
  expect(screen.queryByText('實際公告詳情')).toBeNull();
  expect(screen.getByText('正在讀取公告…')).toBeTruthy();
  await act(async () => next.resolve(snapshot({ title: '重新讀取的公告' })));
  await screen.findByText('重新讀取的公告');
});

it('discards the late school response after navigating to another school', async () => {
  const old = deferred();
  vi.mocked(getDocFromServer).mockReturnValueOnce(old.promise);
  const { view } = await mount();
  vi.mocked(getDocFromServer).mockResolvedValueOnce(
    snapshot({ schoolId: 'nthu', title: '清華公告詳情' }),
  );
  await act(async () => {
    view.rerender(subject(props('notice-1', 'nthu')));
  });
  await screen.findByText('清華公告詳情');
  await act(async () => old.resolve(snapshot({ title: '舊學校晚回應' })));
  expect(screen.queryByText('舊學校晚回應')).toBeNull();
  expect(getDocFromServer).toHaveBeenLastCalledWith({
    path: 'schools/nthu/announcements/notice-1',
  });
});

it('discards responses from before logout even when the same UID signs back in', async () => {
  const old = deferred();
  vi.mocked(getDocFromServer).mockReturnValueOnce(old.promise);
  const { view, input } = await mount();
  account.user = null;
  view.rerender(subject(input));
  await screen.findByText('實際公告詳情');
  account.user = { uid: 'alice' };
  view.rerender(subject(input));
  await screen.findByText('實際公告詳情');
  await act(async () => old.resolve(snapshot({ title: '登出前晚回應' })));
  expect(screen.queryByText('登出前晚回應')).toBeNull();
});

it('keeps the cached announcement when a later Firestore read fails', async () => {
  await mount();
  await screen.findByText('實際公告詳情');
  vi.mocked(getDocFromServer).mockRejectedValueOnce(new Error('permission-denied'));
  fireEvent.click(screen.getByRole('button', { name: '更新公告' }));
  await screen.findByText('實際公告詳情');
  expect(screen.getByText(/最後更新 \d+\/\d+ \d{2}:\d{2}，暫時讀不到新公告/)).toBeTruthy();
  expect(screen.queryByText('學校網站暫時連不上')).toBeNull();
  expect(screen.queryByText('請確認網路')).toBeNull();
  expect(screen.queryByText('這間學校的公告還沒上架。')).toBeNull();
});

it.each(['', 'staging', 'production'])(
  'hides cms-none demo school details when NEXT_PUBLIC_APP_ENV is %s',
  async (env) => {
    vi.stubEnv('NEXT_PUBLIC_APP_ENV', env);
    await mount(props('notice-1', 'tw-demo-uni'));
    expect(screen.queryByText('示範大學')).toBeNull();
    expect(screen.getByRole('heading', { name: '目前沒有公開公告' })).toBeTruthy();
    expect(getDocFromServer).not.toHaveBeenCalled();
  },
);

it('hides cms-none demo school details when NEXT_PUBLIC_APP_ENV is unset', async () => {
  await mount(props('notice-1', 'tw-demo-uni'));
  expect(screen.queryByText('示範大學')).toBeNull();
  expect(screen.getByRole('heading', { name: '目前沒有公開公告' })).toBeTruthy();
  expect(getDocFromServer).not.toHaveBeenCalled();
  expect(screen.getByRole('link', { name: '← 返回公告列表' }).getAttribute('href')).toBe(
    '/announcements',
  );
});

it('shows cms-none demo school details in an explicit test environment', async () => {
  vi.stubEnv('NEXT_PUBLIC_APP_ENV', 'test');
  await mount(props('notice-1', 'tw-demo-uni'));
  expect(getDocFromServer).toHaveBeenCalled();
});

it('reads announcement details from the selected campus, not a stale schoolId', async () => {
  vi.mocked(getDocFromServer).mockResolvedValue(
    snapshot({ schoolId: 'nthu', title: '清華公告詳情' }),
  );
  await mount({
    params: Promise.resolve({ id: 'notice-1' }),
    searchParams: Promise.resolve({ campus: 'nthu', schoolId: 'pu' }),
  });
  await screen.findByText('清華公告詳情');
  expect(getDocFromServer).toHaveBeenCalledExactlyOnceWith({
    path: 'schools/nthu/announcements/notice-1',
  });
  expect(screen.getByRole('link', { name: '← 返回公告列表' }).getAttribute('href')).toBe(
    '/announcements?schoolId=nthu&campus=nthu',
  );
});

it('does not query any announcement when the campus is unselected or invalid', async () => {
  const { view } = await mount({
    params: Promise.resolve({ id: 'notice-1' }),
    searchParams: Promise.resolve({ campus: 'all', schoolId: 'pu' }),
  });
  expect(screen.getByText('先選擇一所學校')).toBeTruthy();
  expect(getDocFromServer).not.toHaveBeenCalled();
  await act(async () => {
    view.rerender(
      subject({
        params: Promise.resolve({ id: 'notice-1' }),
        searchParams: Promise.resolve({ campus: 'INVALID', schoolId: 'pu' }),
      }),
    );
  });
  expect(screen.getByText('先選擇一所學校')).toBeTruthy();
  expect(getDocFromServer).not.toHaveBeenCalled();
});

it('reads the complete announcement body when a separate summary is available', async () => {
  vi.mocked(getDocFromServer).mockResolvedValue(
    snapshot({
      summary: '簡短的活動摘要。',
      body: '完整公告第一段。\n\n報名時間、地點與需攜帶的文件都在第二段。',
    }),
  );
  await mount();
  const body = await screen.findByText(/完整公告第一段/);
  expect(body.textContent).toContain('報名時間、地點與需攜帶的文件都在第二段。');
  expect(body.textContent).toContain('\n\n');
});

it('returns to the same campus and list filters without accepting arbitrary return URLs', async () => {
  await act(async () => {
    render(
      <Suspense fallback={null}>
        <AnnouncementDetailPage
          params={Promise.resolve({ id: 'notice-1' })}
          searchParams={Promise.resolve({
            schoolId: 'pu',
            campus: 'pu',
            school: 'PU',
            q: '選課',
            category: 'academic',
            view: 'all',
            pinned: '1',
            page: '2',
            returnUrl: '//unrelated.example/private',
            token: 'private',
          })}
        />
      </Suspense>,
    );
  });
  await screen.findByText('實際公告詳情');
  const target = new URL(
    screen.getByRole('link', { name: '← 返回公告列表' }).getAttribute('href')!,
    window.location.origin,
  );
  expect(target.pathname).toBe('/announcements');
  expect(Object.fromEntries(target.searchParams)).toEqual({
    schoolId: 'pu',
    campus: 'pu',
    school: 'PU',
    q: '選課',
    category: 'academic',
    view: 'all',
    pinned: '1',
    page: '2',
  });
});

it.each(['canonical', 'legacy'])(
  'does not display an explicitly hidden %s announcement through its direct URL',
  async (source) => {
    const hidden = snapshot({ title: '已撤下的公告內容', visible: false });
    vi.mocked(getDocFromServer).mockReset();
    if (source === 'legacy') vi.mocked(getDocFromServer).mockResolvedValueOnce(snapshot(null));
    vi.mocked(getDocFromServer).mockResolvedValueOnce(hidden);
    await mount();
    expect(await screen.findByRole('heading', { name: '找不到這則公告' })).toBeTruthy();
    expect(screen.queryByText('已撤下的公告內容')).toBeNull();
    expect(getDocFromServer).toHaveBeenCalledTimes(source === 'legacy' ? 2 : 1);
  },
);

it('a school notification link shows missing content instead of a legacy announcement with the same ID', async () => {
  vi.mocked(getDocFromServer).mockImplementation(async (ref) =>
    (ref as unknown as { path: string }).path.startsWith('schools/')
      ? snapshot(null)
      : snapshot({ title: '另一則同編號公告' }),
  );
  await mount({
    params: Promise.resolve({ id: 'notice-1' }),
    searchParams: Promise.resolve({ schoolId: 'pu', source: 'school-announcement' }),
  });
  await screen.findByText('找不到這則公告');
  expect(screen.queryByText('另一則同編號公告')).toBeNull();
  expect(getDocFromServer).toHaveBeenCalledExactlyOnceWith({ path: 'schools/pu/announcements/notice-1' });
});

it('opens a school notification at its original document', async () => {
  await mount({
    params: Promise.resolve({ id: 'notice-1' }),
    searchParams: Promise.resolve({ schoolId: 'pu', source: 'school-announcement' }),
  });
  await screen.findByText('這是發布單位提供的全文。');
  expect(getDocFromServer).toHaveBeenCalledExactlyOnceWith({ path: 'schools/pu/announcements/notice-1' });
});

it('keeps the exact school source when copying a notification destination', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  await mount({
    params: Promise.resolve({ id: 'notice-1' }),
    searchParams: Promise.resolve({ schoolId: 'pu', source: 'school-announcement' }),
  });
  fireEvent.click(await screen.findByRole('button', { name: '複製連結' }));
  await screen.findByRole('heading', { name: '公告連結已複製' });
  const copied = new URL(writeText.mock.calls[0][0]);
  expect(copied.pathname).toBe('/announcements/notice-1');
  expect(copied.searchParams.get('schoolId')).toBe('pu');
  expect(copied.searchParams.get('source')).toBe('school-announcement');
});

it('shows actual scheduled lecture time separately from the publication date', async () => {
  vi.mocked(getDocFromServer).mockResolvedValue(snapshot({ title: 'AI 學術講座',
    startsAt: '2026-12-09T06:00:00Z', endsAt: '2026-12-09T07:30:00Z' }));
  await mount();
  const time = await screen.findByText(/講座時間（台灣時間）/);
  expect(time.textContent).toContain('14:00');
  expect(time.textContent).toContain('15:30');
});

it('names a failed copy and offers to copy again (LA1357)', async () => {
  const writeText = vi.fn().mockRejectedValueOnce(new Error('denied')).mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  await mount({
    params: Promise.resolve({ id: 'notice-1' }),
    searchParams: Promise.resolve({ schoolId: 'pu', source: 'school-announcement' }),
  });
  fireEvent.click(await screen.findByRole('button', { name: '複製連結' }));
  expect(await screen.findByRole('heading', { name: '無法複製公告連結' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '公告連結已複製' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '再次複製' }));
  expect(await screen.findByRole('heading', { name: '公告連結已複製' })).toBeTruthy();
});
