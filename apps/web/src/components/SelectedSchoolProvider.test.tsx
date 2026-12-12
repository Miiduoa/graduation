import { act, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { campusDraftIdentity, CampusDraftProvider, scopeStorageKey, useCampusDraft } from './CampusDraftProvider';
import { SchoolSelector } from './SchoolSelector';
import {
  SelectedSchoolProvider,
  schoolPreferenceKey,
  useSelectedSchool,
  type SelectedSchoolProviderProps,
} from './SelectedSchoolProvider';

const navigation = vi.hoisted(() => ({ pathname: '/community', search: '', replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(navigation.search),
  useRouter: () => ({ replace: navigation.replace }),
}));
const schools = [
  { id: 'school-a', name: '甲校', shortName: '甲', code: 'A' },
  { id: 'school-b', name: '乙校', shortName: '乙', code: 'B' },
];
const defaults = {
  ownerKey: 'platform:alice|firebase:one',
  loading: false,
  schools,
  catalogStatus: 'ready',
} as const;
let capturedSelection: ReturnType<typeof useSelectedSchool>;
function Probe() {
  const selection = useSelectedSchool();
  useEffect(() => {
    capturedSelection = selection;
  }, [selection]);
  return <span data-testid="selected-school">{selection.selectedSchool?.name ?? '不限校園'}</span>;
}
function View(props: Partial<Omit<SelectedSchoolProviderProps, 'children'>> = {}) {
  return (
    <SelectedSchoolProvider {...defaults} {...props}>
      <Probe />
      <SchoolSelector />
      <input aria-label="未儲存內容" defaultValue="" />
    </SelectedSchoolProvider>
  );
}
const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
const originalDialogClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');
beforeEach(() => {
  vi.clearAllMocks();
  navigation.pathname = '/community';
  navigation.search = '';
  navigation.replace.mockImplementation((href: string) => {
    navigation.search = new URL(href, 'https://campus.test').search;
  });
  window.history.replaceState({}, '', '/');
  sessionStorage.clear();
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.removeAttribute('open');
    },
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShowModal);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  if (originalDialogClose) Object.defineProperty(HTMLDialogElement.prototype, 'close', originalDialogClose);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
});

it('uses only the supplied directory, searches it, and treats selection as browsing preference', () => {
  render(<View />);
  expect(screen.getByLabelText('瀏覽校園')).toBeTruthy();
  const purpose = screen.getByText(/不會更換帳號或取得校務資料權限/);
  expect(purpose.className).toMatch(/srOnly/);
  expect(screen.getByLabelText('搜尋校園').getAttribute('aria-describedby')).toContain(purpose.id);
  fireEvent.change(screen.getByLabelText('搜尋校園'), { target: { value: 'B' } });
  expect(screen.queryByRole('button', { name: /甲校/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /乙校/ }));
  expect(screen.getByTestId('selected-school').textContent).toBe('乙校');
  expect(JSON.parse(localStorage.getItem(schoolPreferenceKey(defaults.ownerKey))!)).toEqual({
    schoolId: 'school-b',
  });
  const all = screen.getByRole('button', { name: '不限校園' });
  all.focus();
  fireEvent.click(all);
  expect(document.activeElement).toBe(screen.getByLabelText('搜尋校園'));
  expect(screen.getByTestId('selected-school').textContent).toBe('不限校園');
  expect(navigation.search).toBe('?campus=all');
});

it('updates schoolId when switching campus and keeps the current route, extra query and fragment', () => {
  navigation.pathname = '/announcements';
  navigation.search = 'school=PU&schoolId=pu&tab=list';
  window.history.replaceState({}, '', '/#assignment-a');
  render(<View />);
  fireEvent.change(screen.getByLabelText('瀏覽校園'), { target: { value: 'school-b' } });
  const [href, options] = navigation.replace.mock.calls[0];
  const target = new URL(href, 'https://campus.test');
  expect(target.pathname).toBe('/announcements');
  expect(target.searchParams.get('schoolId')).toBe('school-b');
  expect(target.searchParams.get('campus')).toBe('school-b');
  expect(target.searchParams.get('tab')).toBe('list');
  expect(target.hash).toBe('#assignment-a');
  expect(options).toEqual({ scroll: false });
});

it.each([
  ['/life/services', 'pickup', 'group', 'daily'],
  ['/map/accessibility', 'facility', 'type', 'elevator'],
])('leaves the scoped detail on %s before applying the new campus preference', (path, detail, filter, value) => {
  const key = schoolPreferenceKey(defaults.ownerKey);
  localStorage.setItem(key, JSON.stringify({ schoolId: 'school-a' }));
  navigation.pathname = path;
  navigation.search = `?${detail}=shared-id&${filter}=${value}`;
  navigation.replace.mockImplementation(() => {});
  window.history.replaceState({}, '', path + '#detail');
  const view = render(<View />);
  act(() => capturedSelection.selectSchool('school-a'));
  expect(navigation.replace).not.toHaveBeenCalled();
  act(() => capturedSelection.selectSchool('school-b'));
  const [href] = navigation.replace.mock.calls[0];
  const target = new URL(href, 'https://campus.test');
  expect(target.pathname).toBe(path);
  expect(target.hash).toBe('');
  expect(target.searchParams.get(detail)).toBeNull();
  expect(target.searchParams.get(filter)).toBe(value);
  expect(target.searchParams.get('campus')).toBe('school-b');
  expect(capturedSelection.selectedSchoolId).toBe('school-a');
  expect(localStorage.getItem(key)).toBe(JSON.stringify({ schoolId: 'school-a' }));
  navigation.search = target.search;
  view.rerender(<View />);
  expect(capturedSelection.selectedSchoolId).toBe('school-b');
  expect(localStorage.getItem(key)).toBe(JSON.stringify({ schoolId: 'school-b' }));
});

it('opens the new campus event list instead of reusing the old event identity', () => {
  navigation.pathname = '/events/shared-id';
  navigation.search = '?schoolId=school-a&campus=school-a&source=school-events&q=講座&view=upcoming&page=3';
  window.history.replaceState({}, '', '/events/shared-id#registration');
  render(<View />);
  fireEvent.change(screen.getByLabelText('瀏覽校園'), { target: { value: 'school-b' } });
  const [href, options] = navigation.replace.mock.calls[0];
  const target = new URL(href, 'https://campus.test');
  expect(target.pathname).toBe('/events');
  expect(Object.fromEntries(target.searchParams)).toEqual({ schoolId: 'school-b', campus: 'school-b', school: 'B' });
  expect(target.hash).toBe('');
  expect(options).toEqual({ scroll: false });
});

it('returns to the unfiltered event list when switching from a detail to all campuses', () => {
  navigation.pathname = '/events/shared-id';
  navigation.search = '?campus=school-a&source=school-events&page=2';
  render(<View />);
  fireEvent.change(screen.getByLabelText('瀏覽校園'), { target: { value: '' } });
  expect(navigation.replace).toHaveBeenCalledWith('/events?campus=all', { scroll: false });
});

it('leaves an event detail when recovering an unavailable campus to all campuses', () => {
  navigation.pathname = '/events/shared-id';
  navigation.search = '?campus=removed&source=school-events&q=講座&page=3';
  window.history.replaceState({}, '', '/events/shared-id#registration');
  const key = schoolPreferenceKey(defaults.ownerKey);
  localStorage.setItem(key, JSON.stringify({ schoolId: 'school-a' }));
  navigation.replace.mockImplementation(() => {});
  const view = render(<View />);
  expect(capturedSelection.requestedUnavailable).toBe(true);

  fireEvent.change(screen.getByLabelText('瀏覽校園'), { target: { value: '' } });
  expect(navigation.replace).toHaveBeenCalledWith('/events?campus=all', { scroll: false });
  // The preference must not change before navigation leaves the old event ID.
  expect(localStorage.getItem(key)).toBe(JSON.stringify({ schoolId: 'school-a' }));
  navigation.pathname = '/events';
  navigation.search = '?campus=all';
  view.rerender(<View />);
  expect(capturedSelection.requestedUnavailable).toBe(false);
  expect(capturedSelection.selectedSchoolId).toBeNull();
  expect(localStorage.getItem(key)).toBe(JSON.stringify({ schoolId: null }));
});

it('keeps event identity when the campus has not changed', () => {
  navigation.pathname = '/events/shared-id';
  navigation.search = '?campus=school-a&source=school-events&page=2';
  render(<View />);
  act(() => capturedSelection.selectSchool('school-a'));
  expect(navigation.replace).not.toHaveBeenCalled();
  expect(navigation.search).toBe('?campus=school-a&source=school-events&page=2');
});

it('keeps the old detail scoped to its campus until the event list navigation completes', () => {
  navigation.pathname = '/events/shared-id';
  navigation.search = '?source=school-events';
  localStorage.setItem(schoolPreferenceKey(defaults.ownerKey), JSON.stringify({ schoolId: 'school-a' }));
  navigation.replace.mockImplementation(() => {});
  const view = render(<View />);
  expect(screen.getByTestId('selected-school').textContent).toBe('甲校');
  fireEvent.change(screen.getByLabelText('瀏覽校園'), { target: { value: 'school-b' } });
  expect(navigation.replace).toHaveBeenCalledWith(
    '/events?schoolId=school-b&campus=school-b&school=B', { scroll: false },
  );
  expect(screen.getByTestId('selected-school').textContent).toBe('甲校');
  expect(JSON.parse(localStorage.getItem(schoolPreferenceKey(defaults.ownerKey))!)).toEqual({ schoolId: 'school-a' });
  navigation.pathname = '/events';
  navigation.search = '?schoolId=school-b&campus=school-b&school=B';
  view.rerender(<View />);
  expect(screen.getByTestId('selected-school').textContent).toBe('乙校');
  expect(JSON.parse(localStorage.getItem(schoolPreferenceKey(defaults.ownerKey))!)).toEqual({ schoolId: 'school-b' });
});

it('persists only the last requested campus after repeated choices', () => {
  navigation.pathname = '/events/shared-id';
  navigation.search = '?source=school-events';
  localStorage.setItem(schoolPreferenceKey(defaults.ownerKey), JSON.stringify({ schoolId: 'school-a' }));
  navigation.replace.mockImplementation(() => {});
  const view = render(<View />);
  fireEvent.change(screen.getByLabelText('瀏覽校園'), { target: { value: 'school-b' } });
  fireEvent.change(screen.getByLabelText('瀏覽校園'), { target: { value: '' } });
  expect(screen.getByTestId('selected-school').textContent).toBe('甲校');
  navigation.pathname = '/events';
  navigation.search = '?campus=all';
  view.rerender(<View />);
  expect(screen.getByTestId('selected-school').textContent).toBe('不限校園');
  expect(JSON.parse(localStorage.getItem(schoolPreferenceKey(defaults.ownerKey))!)).toEqual({ schoolId: null });
});

it('does not save a pending event campus choice into a different account', () => {
  navigation.pathname = '/events/shared-id';
  navigation.search = '?source=school-events';
  localStorage.setItem(schoolPreferenceKey(defaults.ownerKey), JSON.stringify({ schoolId: 'school-a' }));
  navigation.replace.mockImplementation(() => {});
  const view = render(<View />);
  fireEvent.change(screen.getByLabelText('瀏覽校園'), { target: { value: 'school-b' } });
  const other = 'platform:bob|firebase:two';
  view.rerender(<View ownerKey={other} />);
  navigation.pathname = '/events';
  navigation.search = '?schoolId=school-b&campus=school-b';
  view.rerender(<View ownerKey={other} />);
  expect(localStorage.getItem(schoolPreferenceKey(other))).toBeNull();
  expect(JSON.parse(localStorage.getItem(schoolPreferenceKey(defaults.ownerKey))!)).toEqual({ schoolId: 'school-a' });
});

it('keeps a pending campus choice through a same-account session refresh', () => {
  navigation.pathname = '/events/shared-id';
  navigation.search = '?source=school-events';
  localStorage.setItem(schoolPreferenceKey(defaults.ownerKey), JSON.stringify({ schoolId: 'school-a' }));
  navigation.replace.mockImplementation(() => {});
  const view = render(<View />);
  fireEvent.change(screen.getByLabelText('瀏覽校園'), { target: { value: 'school-b' } });
  view.rerender(<View loading />);
  navigation.pathname = '/events';
  navigation.search = '?schoolId=school-b&campus=school-b';
  view.rerender(<View loading />);
  view.rerender(<View />);
  expect(screen.getByTestId('selected-school').textContent).toBe('乙校');
  expect(JSON.parse(localStorage.getItem(schoolPreferenceKey(defaults.ownerKey))!)).toEqual({ schoolId: 'school-b' });
});

it('restores per-account preferences without copying an explicit URL choice into another account', () => {
  localStorage.setItem(
    schoolPreferenceKey(defaults.ownerKey),
    JSON.stringify({ schoolId: 'school-a' }),
  );
  const other = 'platform:bob|firebase:one';
  localStorage.setItem(schoolPreferenceKey(other), JSON.stringify({ schoolId: 'school-b' }));
  const view = render(<View />);
  expect(screen.getByTestId('selected-school').textContent).toBe('甲校');
  const staleSelect = capturedSelection.selectSchool;
  view.rerender(<View ownerKey={other} />);
  expect(screen.getByTestId('selected-school').textContent).toBe('乙校');
  act(() => staleSelect('school-a'));
  expect(navigation.replace).not.toHaveBeenCalled();
  navigation.search = '?campus=school-a';
  view.rerender(<View ownerKey={other} />);
  expect(screen.getByTestId('selected-school').textContent).toBe('甲校');
  expect(JSON.parse(localStorage.getItem(schoolPreferenceKey(other))!)).toEqual({
    schoolId: 'school-b',
  });
});

it('hides selection during identity loading and does not reuse account data for guests', () => {
  localStorage.setItem(
    schoolPreferenceKey(defaults.ownerKey),
    JSON.stringify({ schoolId: 'school-a' }),
  );
  const view = render(<View />);
  fireEvent.change(screen.getByLabelText('未儲存內容'), { target: { value: '我的筆記' } });
  expect(screen.getByTestId('selected-school').textContent).toBe('甲校');
  view.rerender(<View loading />);
  expect(screen.getByTestId('selected-school').textContent).toBe('不限校園');
  expect(screen.queryByLabelText('瀏覽校園')).toBeNull();
  view.rerender(<View />);
  expect(screen.getByTestId('selected-school').textContent).toBe('甲校');
  expect((screen.getByLabelText('未儲存內容') as HTMLInputElement).value).toBe('我的筆記');
  view.rerender(<View ownerKey={null} />);
  expect(screen.getByTestId('selected-school').textContent).toBe('不限校園');
  expect(localStorage.getItem(schoolPreferenceKey(null))).toBeNull();
  expect(schoolPreferenceKey(null)).not.toBe(schoolPreferenceKey('guest'));
  expect(schoolPreferenceKey('account/a')).not.toBe(schoolPreferenceKey('account-a'));
});

it('does not offer fabricated schools while the catalog is loading, empty or unavailable', () => {
  const retry = vi.fn();
  const view = render(<View schools={[]} catalogStatus="loading" />);
  expect(screen.getByRole('status').textContent).toContain('正在載入');
  expect(screen.queryByLabelText('瀏覽校園')).toBeNull();
  view.rerender(<View schools={[]} catalogStatus="ready" />);
  expect(screen.getByRole('status').textContent).toContain('目前沒有可選擇的校園');
  view.rerender(<View schools={[]} catalogStatus="error" onRetryCatalog={retry} />);
  expect(screen.getByRole('alert').textContent).toContain('無法讀取校園目錄');
  fireEvent.click(screen.getByRole('button', { name: '重新讀取目錄' }));
  expect(retry).toHaveBeenCalledOnce();
});

it('rejects unknown school selections and does not infer an authorized school from schoolId', () => {
  navigation.search = '?schoolId=school-b&campus=not-in-directory';
  render(<View />);
  expect(screen.getByTestId('selected-school').textContent).toBe('不限校園');
  expect(screen.getByRole('status').textContent).toContain('不在目前目錄');
  act(() => capturedSelection.selectSchool('unknown'));
  expect(navigation.replace).not.toHaveBeenCalled();
});

it.each([
  '?campus=removed&schoolId=removed&school=REMOVED&q=topic',
  '?school=NOT-A-REAL-CODE&q=topic',
])('allows an explicit all-campus choice to recover an unavailable campus at %s', (search) => {
  navigation.search = search;
  window.history.replaceState({}, '', '/community#thread');
  const otherOwnerKey = schoolPreferenceKey('platform:bob|firebase:two');
  localStorage.setItem(otherOwnerKey, JSON.stringify({ schoolId: 'school-b' }));
  const { rerender } = render(<View />);
  const field = screen.getByRole('combobox', { name: '瀏覽校園' });
  expect((field as HTMLSelectElement).value).toBe('__unavailable');
  expect(capturedSelection.requestedUnavailable).toBe(true);
  expect(navigation.replace).not.toHaveBeenCalled();

  fireEvent.change(field, { target: { value: '' } });
  expect(navigation.replace).toHaveBeenCalledOnce();
  const [href, options] = navigation.replace.mock.calls[0];
  const destination = new URL(href, 'https://campus.test');
  expect(destination.pathname).toBe('/community');
  expect(Object.fromEntries(destination.searchParams)).toEqual({ q: 'topic', campus: 'all' });
  expect(destination.hash).toBe('#thread');
  expect(options).toEqual({ scroll: false });
  rerender(<View />);
  expect(capturedSelection.requestedUnavailable).toBe(false);
  expect(capturedSelection.selectedSchoolId).toBeNull();
  expect((screen.getByRole('combobox', { name: '瀏覽校園' }) as HTMLSelectElement).value).toBe('');
  expect(JSON.parse(localStorage.getItem(schoolPreferenceKey(defaults.ownerKey))!)).toEqual({ schoolId: null });
  expect(JSON.parse(localStorage.getItem(otherOwnerKey)!)).toEqual({ schoolId: 'school-b' });
});

it('can clear an unavailable campus while searching without choosing a matching school', () => {
  navigation.search = '?campus=removed';
  render(<View />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '乙' } });
  expect(screen.getByText('目前瀏覽：重新選擇校園')).toBeTruthy();
  expect(capturedSelection.requestedUnavailable).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '不限校園' }));
  expect(navigation.replace).toHaveBeenCalledWith('/community?campus=all', { scroll: false });
  expect(capturedSelection.selectedSchoolId).toBeNull();
});

it('keeps URL selection usable when browser storage is blocked', () => {
  vi.stubGlobal('localStorage', {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
  });
  render(<View />);
  fireEvent.change(screen.getByLabelText('瀏覽校園'), { target: { value: 'school-b' } });
  expect(screen.getByTestId('selected-school').textContent).toBe('乙校');
  expect(screen.getByRole('status').textContent).toContain('無法儲存校園偏好');
});

it('ignores another account storage events and clears a removed own preference', () => {
  localStorage.setItem(
    schoolPreferenceKey(defaults.ownerKey),
    JSON.stringify({ schoolId: 'school-a' }),
  );
  render(<View />);
  act(() =>
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: schoolPreferenceKey('other'),
        newValue: JSON.stringify({ schoolId: 'school-b' }),
      }),
    ),
  );
  expect(screen.getByTestId('selected-school').textContent).toBe('甲校');
  act(() =>
    window.dispatchEvent(
      new StorageEvent('storage', { key: schoolPreferenceKey(defaults.ownerKey), newValue: null }),
    ),
  );
  expect(screen.getByTestId('selected-school').textContent).toBe('不限校園');
});

it('dismisses the compact chooser with Escape or a pointer outside it', () => {
  render(
    <SelectedSchoolProvider {...defaults}>
      <SchoolSelector compact />
      <button type="button">外部按鈕</button>
    </SelectedSchoolProvider>,
  );
  const summary = screen.getByText('瀏覽校園：不限校園');
  const details = summary.closest('details')!;
  details.open = true;
  fireEvent.keyDown(screen.getByLabelText('搜尋校園'), { key: 'Escape' });
  expect(details.open).toBe(false);
  expect(document.activeElement).toBe(summary);
  details.open = true;
  fireEvent.pointerDown(screen.getByRole('button', { name: '外部按鈕' }));
  expect(details.open).toBe(false);
});

it('distinguishes a listed campus from an opened school service', () => {
  render(<View schools={[{ ...schools[0], status: 'not-open' }]} />);
  expect(screen.getByRole('option', { name: '甲校（校務尚未開通）' })).toBeTruthy();
  fireEvent.change(screen.getByLabelText('瀏覽校園'), { target: { value: 'school-a' } });
  expect(screen.getByText(/此校目前可瀏覽公開交流，校務服務尚未開通/)).toBeTruthy();
  expect(navigation.search).toBe('?schoolId=school-a&campus=school-a&school=A');
});

it('leaves a first visit unselected even with Providence in the directory', () => {
  render(<View ownerKey={null} schools={[{ id: 'pu', name: '靜宜大學' }, ...schools]} />);
  expect(screen.getByTestId('selected-school').textContent).toBe('不限校園');
  expect(localStorage.getItem(schoolPreferenceKey(null))).toBeNull();
});

it('keeps an explicit all-campus choice instead of forcing Providence', () => {
  localStorage.setItem(schoolPreferenceKey(defaults.ownerKey), JSON.stringify({ schoolId: null }));
  render(<View schools={[{ id: 'pu', name: '靜宜大學' }, ...schools]} />);
  expect(screen.getByTestId('selected-school').textContent).toBe('不限校園');
});

it('uses an explicit schoolId deep link ahead of a saved browsing preference', () => {
  localStorage.setItem(schoolPreferenceKey(defaults.ownerKey), JSON.stringify({ schoolId: 'school-a' }));
  navigation.search = '?schoolId=school-b';
  render(<View />);
  expect(screen.getByTestId('selected-school').textContent).toBe('乙校');
  expect(JSON.parse(localStorage.getItem(schoolPreferenceKey(defaults.ownerKey))!)).toEqual({ schoolId: 'school-a' });
});

it('resolves a unique legacy school code against the live catalog ahead of preference', () => {
  localStorage.setItem(
    schoolPreferenceKey(defaults.ownerKey),
    JSON.stringify({ schoolId: 'school-a' }),
  );
  navigation.search = '?school=B';
  render(<View />);
  expect(screen.getByTestId('selected-school').textContent).toBe('乙校');
  expect(JSON.parse(localStorage.getItem(schoolPreferenceKey(defaults.ownerKey))!)).toEqual({
    schoolId: 'school-a',
  });
});

it('maps a unique bundled school code then requires live catalog membership', () => {
  localStorage.setItem(
    schoolPreferenceKey(defaults.ownerKey),
    JSON.stringify({ schoolId: 'school-a' }),
  );
  navigation.search = '?school=NTHU';
  render(
    <View
      schools={[
        ...schools,
        { id: 'nthu', name: '國立清華大學', code: 'NTHU' },
      ]}
    />,
  );
  expect(screen.getByTestId('selected-school').textContent).toBe('國立清華大學');
});

it('rejects a bundled-only school code that is missing from the live directory', () => {
  localStorage.setItem(
    schoolPreferenceKey(defaults.ownerKey),
    JSON.stringify({ schoolId: 'school-a' }),
  );
  navigation.search = '?school=NTHU';
  render(<View />);
  expect(screen.getByTestId('selected-school').textContent).toBe('不限校園');
  expect(screen.getByRole('status').textContent).toContain('不在目前目錄');
  expect(capturedSelection.requestedUnavailable).toBe(true);
});

it('does not silently choose Providence for an ambiguous or invalid school code', () => {
  navigation.search = '?school=SHARED';
  render(
    <View
      schools={[
        { id: 'alpha', name: '甲校', code: 'SHARED' },
        { id: 'beta', name: '乙校', code: 'SHARED' },
        { id: 'pu', name: '靜宜大學', code: 'PU' },
      ]}
    />,
  );
  expect(screen.getByTestId('selected-school').textContent).toBe('不限校園');
  expect(capturedSelection.requestedUnavailable).toBe(true);
  expect(capturedSelection.selectedSchoolId).toBeNull();

  navigation.search = '?school=NOT-A-REAL-CODE';
  render(
    <View schools={[{ id: 'pu', name: '靜宜大學', code: 'PU' }, ...schools]} />,
  );
  expect(screen.getAllByTestId('selected-school').at(-1)?.textContent).toBe('不限校園');
});

it('keeps campus=all ahead of schoolId, school code and preference', () => {
  localStorage.setItem(
    schoolPreferenceKey(defaults.ownerKey),
    JSON.stringify({ schoolId: 'school-a' }),
  );
  navigation.search = '?campus=all&schoolId=school-b&school=B';
  render(<View schools={[{ id: 'pu', name: '靜宜大學', code: 'PU' }, ...schools]} />);
  expect(screen.getByTestId('selected-school').textContent).toBe('不限校園');
  expect(capturedSelection.requestedUnavailable).toBe(false);
});

it('clears an old code when changing to a school listed only by the live directory', () => {
  navigation.search = '?school=PU&schoolId=pu&campus=pu';
  render(<View schools={[{ id: 'tw-new-university', name: '新大學' }]} />);
  fireEvent.change(screen.getByLabelText('瀏覽校園'), {
    target: { value: 'tw-new-university' },
  });
  const params = new URLSearchParams(navigation.search);
  expect(params.get('schoolId')).toBe('tw-new-university');
  expect(params.get('campus')).toBe('tw-new-university');
  expect(params.has('school')).toBe(false);
});

it('clears every map destination and classroom query when changing campuses', () => {
  navigation.pathname = '/map';
  navigation.search = '?schoolId=school-a&campus=school-a&route=library,gate&focus=library&q=自習&query=主顧303&room=PH303&view=list';
  render(<View />);
  expect(screen.getByTestId('selected-school').textContent).toBe('甲校');
  fireEvent.change(screen.getByLabelText('瀏覽校園'), { target: { value: 'school-b' } });
  const next = new URLSearchParams(navigation.search);
  expect(next.get('schoolId')).toBe('school-b');
  expect(next.get('campus')).toBe('school-b');
  expect(next.has('route')).toBe(false);
  expect(next.has('focus')).toBe(false);
  for (const key of ['q', 'query', 'room']) expect(next.has(key)).toBe(false);
  expect(next.get('view')).toBe('list');
});

it('keeps a current-school map link intact when choosing the same campus again', () => {
  navigation.pathname = '/map';
  navigation.search = '?schoolId=school-a&campus=school-a&route=library,gate&focus=library&query=主顧303';
  render(<View />);
  act(() => capturedSelection.selectSchool('school-a'));
  const next = new URLSearchParams(navigation.search);
  expect(next.get('route')).toBe('library,gate');
  expect(next.get('focus')).toBe('library');
  expect(next.get('query')).toBe('主顧303');
});

it('clears classroom requests when switching a map to all campuses', () => {
  navigation.pathname = '/map';
  navigation.search = '?campus=school-a&query=主顧303&q=主顧&room=303';
  render(<View />);
  fireEvent.change(screen.getByLabelText('瀏覽校園'), { target: { value: '' } });
  expect(navigation.replace).toHaveBeenCalledWith('/map?campus=all', { scroll: false });
});

function DraftField() {
  const draft = useCampusDraft('assistant');
  return (
    <label>
      助理草稿
      <input
        aria-label="助理草稿"
        value={draft.text}
        onChange={(event) => draft.setText(event.target.value)}
      />
    </label>
  );
}

function DraftView(props: Partial<Omit<SelectedSchoolProviderProps, 'children'>> = {}) {
  return (
    <SelectedSchoolProvider {...defaults} {...props}>
      <DraftHost>
        <Probe />
        <SchoolSelector />
        <DraftField />
      </DraftHost>
    </SelectedSchoolProvider>
  );
}

function DraftHost({ children, uid = "alice", identityReady = true }: { children: ReactNode; uid?: string | null; identityReady?: boolean }) {
  const school = useSelectedSchool();
  return (
    <CampusDraftProvider
      uid={uid}
      identityReady={identityReady}
      schoolId={school.selectedSchoolId}
      ready={!school.loading && school.catalogStatus === 'ready'}
    >
      {children}
    </CampusDraftProvider>
  );
}

it('preserves an all-campus draft during unavailable-campus recovery and still confirms a real scope change', () => {
  navigation.search = '?campus=all';
  const view = render(<DraftView />);
  fireEvent.change(screen.getByLabelText('助理草稿'), { target: { value: '跨校瀏覽未送文字' } });
  const draftKey = scopeStorageKey('alice', null);
  const storedDraft = sessionStorage.getItem(draftKey);
  expect(storedDraft).toContain('跨校瀏覽未送文字');

  navigation.search = '?campus=removed&q=topic';
  view.rerender(<DraftView />);
  expect(capturedSelection.requestedUnavailable).toBe(true);
  fireEvent.change(screen.getByLabelText('瀏覽校園'), { target: { value: '' } });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(navigation.replace).toHaveBeenCalledOnce();
  const destination = new URL(navigation.replace.mock.calls[0][0], 'https://campus.test');
  expect(Object.fromEntries(destination.searchParams)).toEqual({ campus: 'all', q: 'topic' });
  view.rerender(<DraftView />);
  expect(capturedSelection.requestedUnavailable).toBe(false);
  expect((screen.getByLabelText('助理草稿') as HTMLInputElement).value).toBe('跨校瀏覽未送文字');
  expect(sessionStorage.getItem(draftKey)).toBe(storedDraft);

  fireEvent.change(screen.getByLabelText('瀏覽校園'), { target: { value: 'school-b' } });
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(navigation.replace).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: '保留在原校' }));
  expect(sessionStorage.getItem(draftKey)).toBe(storedDraft);
  fireEvent.change(screen.getByLabelText('瀏覽校園'), { target: { value: 'school-b' } });
  fireEvent.click(screen.getByRole('button', { name: '捨棄草稿並切換' }));
  expect(navigation.replace).toHaveBeenCalledTimes(2);
  expect(capturedSelection.selectedSchoolId).toBe('school-b');
  expect((screen.getByLabelText('助理草稿') as HTMLInputElement).value).toBe('');
  expect(sessionStorage.getItem(draftKey)).toBeNull();
});

it('asks before switching schools when the current campus has an unsaved draft', () => {
  localStorage.setItem(
    schoolPreferenceKey(defaults.ownerKey),
    JSON.stringify({ schoolId: 'school-a' }),
  );
  render(<DraftView />);
  fireEvent.change(screen.getByLabelText('助理草稿'), { target: { value: '甲校未送文字' } });
  fireEvent.change(screen.getByLabelText('搜尋校園'), { target: { value: '乙' } });
  fireEvent.click(screen.getByRole('button', { name: /乙校/ }));
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(screen.getByTestId('selected-school').textContent).toBe('甲校');
  expect(navigation.replace).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '保留在原校' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect((screen.getByLabelText('助理草稿') as HTMLInputElement).value).toBe('甲校未送文字');
  expect(navigation.replace).not.toHaveBeenCalled();
  expect(localStorage.getItem(schoolPreferenceKey(defaults.ownerKey))).toBe(
    JSON.stringify({ schoolId: 'school-a' }),
  );
  fireEvent.click(screen.getByRole('button', { name: /乙校/ }));
  fireEvent.click(screen.getByRole('button', { name: '捨棄草稿並切換' }));
  expect(screen.getByTestId('selected-school').textContent).toBe('乙校');
  expect((screen.getByLabelText('助理草稿') as HTMLInputElement).value).toBe('');
  expect(navigation.replace).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem(schoolPreferenceKey(defaults.ownerKey))).toBe(
    JSON.stringify({ schoolId: 'school-b' }),
  );
});

it('switches immediately when there is no unsaved draft', () => {
  localStorage.setItem(
    schoolPreferenceKey(defaults.ownerKey),
    JSON.stringify({ schoolId: 'school-a' }),
  );
  render(<DraftView />);
  fireEvent.change(screen.getByLabelText('瀏覽校園'), { target: { value: 'school-b' } });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByTestId('selected-school').textContent).toBe('乙校');
  expect(navigation.replace).toHaveBeenCalledTimes(1);
});

it('keeps draft activity across catalog loading so a later switch still asks for confirmation', () => {
  localStorage.setItem(
    schoolPreferenceKey(defaults.ownerKey),
    JSON.stringify({ schoolId: 'school-a' }),
  );
  const view = render(<DraftView />);
  fireEvent.change(screen.getByLabelText('助理草稿'), { target: { value: '目錄 loading 保留' } });
  view.rerender(<DraftView catalogStatus="loading" />);
  expect((screen.getByLabelText('助理草稿') as HTMLInputElement).value).toBe('目錄 loading 保留');
  act(() => capturedSelection.selectSchool('school-b'));
  expect(navigation.replace).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
  view.rerender(<DraftView />);
  expect((screen.getByLabelText('助理草稿') as HTMLInputElement).value).toBe('目錄 loading 保留');
  fireEvent.change(screen.getByLabelText('瀏覽校園'), { target: { value: 'school-b' } });
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(screen.getByTestId('selected-school').textContent).toBe('甲校');
  expect(navigation.replace).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '保留在原校' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('cancels the pending dialog and keeps the draft when identity loading starts', async () => {
  localStorage.setItem(
    schoolPreferenceKey(defaults.ownerKey),
    JSON.stringify({ schoolId: 'school-a' }),
  );
  const view = render(<DraftView />);
  fireEvent.change(screen.getByLabelText('助理草稿'), { target: { value: '不可提早丟掉' } });
  fireEvent.change(screen.getByLabelText('瀏覽校園'), { target: { value: 'school-b' } });
  expect(screen.getByRole('dialog')).toBeTruthy();
  view.rerender(<DraftView loading />);
  await act(async () => {});
  expect(screen.queryByRole('dialog')).toBeNull();
  expect((screen.getByLabelText('助理草稿') as HTMLInputElement).value).toBe('不可提早丟掉');
  expect(navigation.replace).not.toHaveBeenCalled();
  expect(localStorage.getItem(schoolPreferenceKey(defaults.ownerKey))).toBe(
    JSON.stringify({ schoolId: 'school-a' }),
  );
});

it('combines draft cancellation and confirmation with delayed cross-campus event navigation', () => {
  navigation.pathname = '/events/shared-id';
  navigation.search = '?source=school-events&q=講座&page=3';
  window.history.replaceState({}, '', '/events/shared-id#registration');
  const key = schoolPreferenceKey(defaults.ownerKey);
  localStorage.setItem(key, JSON.stringify({ schoolId: 'school-a' }));
  navigation.replace.mockImplementation(() => {});
  const view = render(<DraftView />);
  fireEvent.change(screen.getByLabelText('助理草稿'), { target: { value: '活動草稿' } });
  act(() => capturedSelection.selectSchool('school-a'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(navigation.replace).not.toHaveBeenCalled();
  act(() => capturedSelection.selectSchool('school-b'));
  expect(navigation.replace).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '保留在原校' }));
  expect((screen.getByLabelText('助理草稿') as HTMLInputElement).value).toBe('活動草稿');
  expect(screen.getByTestId('selected-school').textContent).toBe('甲校');
  expect(localStorage.getItem(key)).toBe(JSON.stringify({ schoolId: 'school-a' }));
  act(() => capturedSelection.selectSchool('school-b'));
  fireEvent.click(screen.getByRole('button', { name: '捨棄草稿並切換' }));
  expect(navigation.replace).toHaveBeenLastCalledWith('/events?schoolId=school-b&campus=school-b&school=B', { scroll: false });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect((screen.getByLabelText('助理草稿') as HTMLInputElement).value).toBe('');
  expect(screen.getByTestId('selected-school').textContent).toBe('甲校');
  expect(localStorage.getItem(key)).toBe(JSON.stringify({ schoolId: 'school-a' }));
  // An incomplete navigation leaves the old campus usable; a later choice can be retried.
  view.rerender(<DraftView />);
  act(() => capturedSelection.selectSchool(null));
  act(() => capturedSelection.selectSchool('school-b'));
  expect(navigation.replace).toHaveBeenCalledTimes(3);
  navigation.pathname = '/events';
  navigation.search = '?campus=all';
  view.rerender(<DraftView />);
  expect(localStorage.getItem(key)).toBe(JSON.stringify({ schoolId: 'school-a' }));
  navigation.search = '?campus=school-b';
  view.rerender(<DraftView />);
  expect(screen.getByTestId('selected-school').textContent).toBe('乙校');
  expect(localStorage.getItem(key)).toBe(JSON.stringify({ schoolId: 'school-b' }));
});

it('cancels a pending draft confirmation on identity change and does not restore it on return', () => {
  localStorage.setItem(schoolPreferenceKey(defaults.ownerKey), JSON.stringify({ schoolId: 'school-a' }));
  const view = render(<DraftView />);
  fireEvent.change(screen.getByLabelText('助理草稿'), { target: { value: '保留草稿' } });
  act(() => capturedSelection.selectSchool('school-b'));
  expect(screen.getByRole('dialog')).toBeTruthy();
  view.rerender(<DraftView ownerKey="platform:bob" />);
  expect(screen.queryByRole('dialog')).toBeNull();
  view.rerender(<DraftView />);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(navigation.replace).not.toHaveBeenCalled();
  expect(localStorage.getItem(schoolPreferenceKey(defaults.ownerKey))).toBe(JSON.stringify({ schoolId: 'school-a' }));
});

it('abandons pending event preference after leaving for another route and permits a fresh retry', () => {
  const key = schoolPreferenceKey(defaults.ownerKey);
  localStorage.setItem(key, JSON.stringify({ schoolId: 'school-a' }));
  navigation.pathname = '/events/shared-id';
  navigation.replace.mockImplementation(() => {});
  const view = render(<View />);
  act(() => capturedSelection.selectSchool('school-b'));
  navigation.pathname = '/community';
  view.rerender(<View />);
  navigation.pathname = '/events';
  navigation.search = '?campus=school-b';
  view.rerender(<View />);
  expect(localStorage.getItem(key)).toBe(JSON.stringify({ schoolId: 'school-a' }));
  navigation.pathname = '/events/shared-id';
  navigation.search = '';
  view.rerender(<View />);
  act(() => capturedSelection.selectSchool('school-b'));
  navigation.pathname = '/events';
  navigation.search = '?campus=school-b';
  view.rerender(<View />);
  expect(localStorage.getItem(key)).toBe(JSON.stringify({ schoolId: 'school-b' }));
});

it('does not persist an event destination that has disappeared from the live catalog', () => {
  const key = schoolPreferenceKey(defaults.ownerKey);
  localStorage.setItem(key, JSON.stringify({ schoolId: 'school-a' }));
  navigation.pathname = '/events/shared-id';
  navigation.replace.mockImplementation(() => {});
  const view = render(<View />);
  act(() => capturedSelection.selectSchool('school-b'));
  navigation.pathname = '/events';
  navigation.search = '?campus=school-b';
  view.rerender(<View schools={[schools[0]]} />);
  expect(capturedSelection.requestedUnavailable).toBe(true);
  expect(localStorage.getItem(key)).toBe(JSON.stringify({ schoolId: 'school-a' }));
  view.rerender(<View />);
  expect(screen.getByTestId('selected-school').textContent).toBe('乙校');
  expect(localStorage.getItem(key)).toBe(JSON.stringify({ schoolId: 'school-b' }));
});

it('cancels a pending school change when account identity changes', () => {
  for (const owner of [defaults.ownerKey, 'bob']) {
    localStorage.setItem(schoolPreferenceKey(owner), JSON.stringify({ schoolId: 'school-a' }));
  }
  const view = render(<DraftView />);
  fireEvent.change(screen.getByLabelText('助理草稿'), { target: { value: '舊帳草稿' } });
  fireEvent.change(screen.getByLabelText('瀏覽校園'), { target: { value: 'school-b' } });
  expect(screen.getByRole('dialog')).toBeTruthy();
  view.rerender(<DraftView ownerKey="bob" />);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByTestId('selected-school').textContent).toBe('甲校');
  expect(navigation.replace).not.toHaveBeenCalled();
  view.rerender(<DraftView />);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(navigation.replace).not.toHaveBeenCalled();
});

it('keeps the draft when discard is clicked while the catalog prevents committing', () => {
  localStorage.setItem(
    schoolPreferenceKey(defaults.ownerKey),
    JSON.stringify({ schoolId: 'school-a' }),
  );
  const view = render(<DraftView />);
  fireEvent.change(screen.getByLabelText('助理草稿'), { target: { value: '無法換校時保留' } });
  fireEvent.change(screen.getByLabelText('瀏覽校園'), { target: { value: 'school-b' } });
  view.rerender(<DraftView catalogStatus="loading" />);
  expect(screen.getByRole('dialog')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '捨棄草稿並切換' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect((screen.getByLabelText('助理草稿') as HTMLInputElement).value).toBe('無法換校時保留');
  expect(navigation.replace).not.toHaveBeenCalled();
  expect(localStorage.getItem(schoolPreferenceKey(defaults.ownerKey))).toBe(
    JSON.stringify({ schoolId: 'school-a' }),
  );
  view.rerender(<DraftView />);
  expect(screen.getByTestId('selected-school').textContent).toBe('甲校');
  expect((screen.getByLabelText('助理草稿') as HTMLInputElement).value).toBe('無法換校時保留');
});

it('cancels event-detail draft confirmation on a platform account change with the same Firebase uid', () => {
  function IdentityView({ account, identityReady = true }: { account: string; identityReady?: boolean }) {
    return (
      <SelectedSchoolProvider {...defaults} ownerKey={`firebase-one|${account}`} identityReady={identityReady}>
        <DraftHost uid={campusDraftIdentity('firebase-one', account)} identityReady={identityReady}>
          <Probe />
          <SchoolSelector />
          <DraftField />
        </DraftHost>
      </SelectedSchoolProvider>
    );
  }
  const alice = campusDraftIdentity('firebase-one', 'alice');
  const bob = campusDraftIdentity('firebase-one', 'bob');
  const alicePreference = schoolPreferenceKey('firebase-one|alice');
  const bobPreference = schoolPreferenceKey('firebase-one|bob');
  localStorage.setItem(alicePreference, JSON.stringify({ schoolId: 'school-a' }));
  localStorage.setItem(bobPreference, JSON.stringify({ schoolId: 'school-a' }));
  navigation.pathname = '/events/shared-id';
  navigation.search = '?source=school-events&q=講座&page=3';
  window.history.replaceState({}, '', '/events/shared-id#registration');
  navigation.replace.mockImplementation(() => {});
  const view = render(<IdentityView account="alice" />);
  fireEvent.change(screen.getByLabelText('助理草稿'), { target: { value: '甲帳活動草稿' } });
  act(() => capturedSelection.selectSchool('school-b'));
  fireEvent.click(screen.getByRole('button', { name: '保留在原校' }));
  expect((screen.getByLabelText('助理草稿') as HTMLInputElement).value).toBe('甲帳活動草稿');
  expect(screen.getByTestId('selected-school').textContent).toBe('甲校');
  expect(navigation.replace).not.toHaveBeenCalled();
  act(() => capturedSelection.selectSchool('school-b'));
  expect(screen.getByRole('dialog')).toBeTruthy();
  sessionStorage.setItem(scopeStorageKey(alice, 'school-b'), JSON.stringify({ assistant: '其他校草稿' }));
  sessionStorage.setItem(scopeStorageKey(null, 'school-a'), JSON.stringify({ assistant: '訪客草稿' }));
  view.rerender(<IdentityView account="bob" identityReady={false} />);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect((screen.getByLabelText('助理草稿') as HTMLInputElement).value).toBe('');
  expect(navigation.replace).not.toHaveBeenCalled();
  view.rerender(<IdentityView account="bob" />);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(navigation.replace).not.toHaveBeenCalled();
  expect(screen.getByTestId('selected-school').textContent).toBe('甲校');
  expect(sessionStorage.getItem(scopeStorageKey(alice, 'school-a'))).toBeNull();
  expect(sessionStorage.getItem(scopeStorageKey(alice, 'school-b'))).toBeNull();
  expect(sessionStorage.getItem(scopeStorageKey(null, 'school-a'))).toBeNull();
  expect(localStorage.getItem(alicePreference)).toBe(JSON.stringify({ schoolId: 'school-a' }));
  fireEvent.change(screen.getByLabelText('助理草稿'), { target: { value: '乙帳活動草稿' } });
  expect(sessionStorage.getItem(scopeStorageKey(bob, 'school-a'))).toContain('乙帳活動草稿');
  act(() => capturedSelection.selectSchool('school-b'));
  fireEvent.click(screen.getByRole('button', { name: '捨棄草稿並切換' }));
  expect(navigation.replace).toHaveBeenCalledExactlyOnceWith('/events?schoolId=school-b&campus=school-b&school=B', { scroll: false });
  expect(sessionStorage.getItem(scopeStorageKey(bob, 'school-a'))).toBeNull();
  expect(localStorage.getItem(bobPreference)).toBe(JSON.stringify({ schoolId: 'school-a' }));
  expect(screen.getByTestId('selected-school').textContent).toBe('甲校');
  navigation.pathname = '/events';
  navigation.search = '?campus=school-b';
  view.rerender(<IdentityView account="bob" />);
  expect(localStorage.getItem(bobPreference)).toBe(JSON.stringify({ schoolId: 'school-b' }));
  expect(screen.getByTestId('selected-school').textContent).toBe('乙校');
});

for (const scenario of [
  { name: '無偏好時採用帳號學校', expected: '甲校' },
  { name: '無法解析偏好時採用帳號學校', stored: '{', expected: '甲校' },
  { name: 'campus=all 優先於帳號學校', query: 'campus=all', expected: '不限校園' },
  { name: 'schoolId=all 優先於帳號學校', query: 'schoolId=all', expected: '不限校園' },
  { name: '網址指定其他校優先於帳號學校', query: 'campus=school-b', expected: '乙校' },
  { name: '已存其他校優先於帳號學校', stored: JSON.stringify({ schoolId: 'school-b' }), expected: '乙校' },
  { name: '已存不限校園優先於帳號學校', stored: JSON.stringify({ schoolId: null }), expected: '不限校園' },
]) {
  it(scenario.name, () => {
    navigation.search = scenario.query ?? '';
    const key = schoolPreferenceKey(defaults.ownerKey);
    if (scenario.stored) localStorage.setItem(key, scenario.stored);
    render(<View accountSchoolId="school-a" />);
    expect(screen.getByTestId('selected-school').textContent).toBe(scenario.expected);
    expect(localStorage.getItem(key)).toBe(scenario.stored ?? null);
    expect(navigation.replace).not.toHaveBeenCalled();
  });
}

it('訪客或帳號學校不在目前目錄時維持不限校園', () => {
  const view = render(<View ownerKey={null} />);
  expect(screen.getByTestId('selected-school').textContent).toBe('不限校園');
  view.rerender(<View accountSchoolId="missing" />);
  expect(screen.getByTestId('selected-school').textContent).toBe('不限校園');
  expect(capturedSelection.requestedUnavailable).toBe(false);
});
