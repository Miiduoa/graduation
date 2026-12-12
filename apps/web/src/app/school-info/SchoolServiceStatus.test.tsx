import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import SchoolInfoPage from './page';

const state = vi.hoisted(() => ({
  uid: 'first', loading: false, schoolId: 'pu', selectedId: 'pu', name: '靜宜大學', status: 'open' as string | undefined,
  catalog: 'ready', retry: vi.fn(), watch: vi.fn(),
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: state.uid ? { uid: state.uid } : null, loading: state.loading }),
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => ({
    selectedSchool: { id: state.selectedId, name: state.name, status: state.status },
    selectedSchoolId: state.selectedId, catalogStatus: state.catalog, onRetryCatalog: state.retry,
  }),
}));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({ schoolId: state.schoolId, schoolName: state.name, status: state.catalog }),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ title, children }: { title: string; children: React.ReactNode }) => <main><h1>{title}</h1>{children}</main>,
}));
vi.mock('@/lib/firebase', () => ({
  getAuth: () => ({ currentUser: { uid: state.uid } }), getDb: () => ({}), isFirebaseConfigured: () => true,
}));
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...parts: string[]) => parts.join('/'),
  onSnapshot: state.watch,
}));

const active = { status: 'active', schoolId: 'pu', role: 'member', profileBoundSchoolId: 'pu', profileBoundGeneration: 'a' };
const profile = {
  schoolId: 'pu', primarySchoolId: 'pu', bindingGeneration: 'a', role: 'student', department: '資訊管理學系',
  studentId: 'PRIVATE-ID', email: 'PRIVATE-EMAIL', updatedAt: { toDate: () => new Date('2026-12-11T01:30:00Z') },
};
type Subscription = { path: string; emit: (value: unknown) => void; fail: () => void; stop: ReturnType<typeof vi.fn> };
const watchers: Subscription[] = [];
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(state, { uid: 'first', loading: false, schoolId: 'pu', selectedId: 'pu', name: '靜宜大學', status: 'open', catalog: 'ready' });
  watchers.length = 0;
  state.watch.mockImplementation((path: string, _options: unknown, emit, fail) => {
    const stop = vi.fn();
    watchers.push({ path, emit, fail, stop });
    return stop;
  });
});
function emit(index: number, data: object | null, stale: 'fromCache' | 'hasPendingWrites' | null = null) {
  act(() => watchers[index].emit({
    metadata: { fromCache: stale === 'fromCache', hasPendingWrites: stale === 'hasPendingWrites' },
    exists: () => data !== null, data: () => data,
  }));
}

it('keeps the official school name and public contacts separate from current, server-confirmed school facts', () => {
  render(<SchoolInfoPage />);
  expect(screen.getByText('Providence University')).toBeTruthy();
  expect(watchers.map(item => item.path)).toEqual(['schools/pu/members/first']);
  emit(0, active, 'fromCache');
  expect(watchers).toHaveLength(1);
  emit(0, active);
  expect(watchers[1].path).toBe('users/first');
  emit(1, profile, 'hasPendingWrites');
  expect(screen.queryByText('資訊管理學系')).toBeNull();
  emit(1, profile);
  expect(screen.getByText('學生')).toBeTruthy();
  expect(screen.getByText('資訊管理學系')).toBeTruthy();
  expect(screen.getByText('已登入')).toBeTruthy();
  expect(screen.getByText(/09:30/).getAttribute('datetime')).toBe('2026-12-11T01:30:00.000Z');
  expect(screen.queryByText(/PRIVATE/)).toBeNull();
  emit(0, { ...active, status: 'suspended' });
  expect(watchers[1].stop).toHaveBeenCalledOnce();
  emit(1, profile);
  expect(screen.queryByText('資訊管理學系')).toBeNull();
  expect(screen.getByRole('link', { name: '撥打學校總機' })).toBeTruthy();
});

it.each([{ primarySchoolId: 'ntu' }, { schoolId: 'nthu' }, { bindingGeneration: 'expired' },
  { status: 'suspended' }, { accountDeletionInProgress: true }])(
  'hides private fields for a conflicting or stale account %o', change => {
    render(<SchoolInfoPage />);
    emit(0, active);
    emit(1, { ...profile, ...change });
    expect(screen.queryByText('學生')).toBeNull();
    expect(screen.queryByText('資訊管理學系')).toBeNull();
    expect(screen.queryByText('已登入')).toBeNull();
  },
);

it.each(['school', 'account', 'loading', 'logout'])('drops old profile listeners during a %s transition', change => {
  const view = render(<SchoolInfoPage />);
  emit(0, active);
  emit(1, profile);
  expect(screen.getByText('資訊管理學系')).toBeTruthy();
  if (change === 'school') Object.assign(state, { selectedId: 'nthu', schoolId: 'nthu', name: '國立清華大學' });
  if (change === 'account') state.uid = 'second';
  if (change === 'loading') state.loading = true;
  if (change === 'logout') state.uid = '';
  view.rerender(<SchoolInfoPage />);
  expect(watchers[0].stop).toHaveBeenCalledOnce();
  expect(watchers[1].stop).toHaveBeenCalledOnce();
  emit(1, profile);
  expect(screen.queryByText('資訊管理學系')).toBeNull();
});

it('keeps service availability independent from verified membership and routes back to the same school', async () => {
  state.status = 'not-open';
  const view = render(<SchoolInfoPage />);
  expect(screen.getByRole('link', { name: /服務狀態/ }).getAttribute('href')).toBe('/school-info?campus=pu&section=services');
  await act(async () => { view.rerender(<SchoolInfoPage searchParams={Promise.resolve({ section: 'services', campus: 'pu' })} />); });
  expect(screen.getByRole('heading', { name: '尚未開通' })).toBeTruthy();
  expect(screen.queryByText('已確認')).toBeNull();
  emit(1, active);
  emit(2, profile);
  expect(screen.getByText('已確認')).toBeTruthy();
  expect(screen.queryByText('資訊管理學系')).toBeNull();
  expect(screen.getByRole('link', { name: '開啟校方網站（另開分頁）' }).getAttribute('href')).toBe('http://www.pu.edu.tw');
  expect(screen.getByRole('link', { name: '返回學校資訊' }).getAttribute('href')).toBe('/school-info?campus=pu');
});

it('does not equate a missing status, unknown account or conflicting selection with service activation', async () => {
  state.status = undefined;
  state.selectedId = 'nthu';
  await act(async () => { render(<SchoolInfoPage searchParams={Promise.resolve({ section: 'services' })} />); });
  expect(state.watch).not.toHaveBeenCalled();
  expect(screen.queryByText('已確認')).toBeNull();
  expect(screen.queryByText('已開通')).toBeNull();
  expect(screen.queryByText('尚未開通')).toBeNull();
});

it('retries failed reads without exposing details from the prior subscription', () => {
  render(<SchoolInfoPage />);
  emit(0, active);
  emit(1, profile);
  act(() => watchers[0].fail());
  expect(screen.getByRole('alert')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }));
  emit(1, profile);
  expect(screen.queryByText('資訊管理學系')).toBeNull();
  emit(2, active);
  emit(3, profile);
  expect(screen.getByText('資訊管理學系')).toBeTruthy();
});
it('lets visitors retry the directory without reading a profile', () => {
  state.catalog = 'error';
  render(<SchoolInfoPage />);
  fireEvent.click(screen.getByRole('button', { name: '重新讀取校園' }));
  expect(state.retry).toHaveBeenCalledOnce();
  expect(state.watch).not.toHaveBeenCalled();
});
