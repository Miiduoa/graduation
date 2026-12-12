import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import MenuRemindersPage from './page';
import {
  mealsDue,
  reminderCalendar,
  reminderKey,
  parseReminders,
  initial,
  type Reminder,
} from './menuReminders';
import { MenuReminderDelivery } from './MenuReminderDelivery';
import { showAgentNotification } from '@/lib/agentPerception/notify';

const s = vi.hoisted(() => ({
  school: 'pu',
  uid: 'alice',
  platform: 'p1',
  loading: false,
  accountError: false,
  catalog: vi.fn(),
  permission: 'default',
  request: vi.fn(),
}));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({
    status: s.school ? 'ready' : 'unselected',
    schoolId: s.school,
    schoolName: '靜宜大學',
  }),
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({
    loading: s.loading,
    error: s.accountError,
    user: s.uid ? { uid: s.uid } : null,
  }),
}));
vi.mock('@/features/nuni/Session', () => ({
  useOptionalNuniSession: () => ({
    session: s.platform ? { platformAccountId: s.platform } : null,
  }),
}));
vi.mock('@/lib/cafeteriaCatalog', () => ({ fetchCafeteriaCatalog: s.catalog }));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ title, children }: { title: string; children: React.ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));
vi.mock('@/components/SchoolQuickPicker', () => ({
  SchoolQuickPicker: () => <button>選擇學校</button>,
}));
vi.mock('@/lib/agentPerception/notify', () => ({
  agentNotificationPermission: () => s.permission,
  requestAgentNotificationPermission: s.request,
  showAgentNotification: vi.fn(async () => true),
}));
const cafe = { id: 'c1', name: '靜園餐廳', schoolId: 'pu' };
const item: Reminder = {
  id: 'r1',
  restaurant: cafe.id,
  name: cafe.name,
  days: [1, 3],
  meals: ['breakfast', 'lunch'],
  enabled: true,
};
const key = () => reminderKey(s.school, s.uid || undefined, s.platform || undefined);
function seed() {
  localStorage.setItem(key(), JSON.stringify({ items: [item], prefs: initial.prefs }));
}
function stored() {
  return parseReminders(localStorage.getItem(key()) ?? '')!;
}
const button = (name: string) => screen.getByRole('button', { name });
async function openCreate() {
  render(<MenuRemindersPage />);
  fireEvent.click(await screen.findByRole('button', { name: '新增提醒' }));
  await screen.findByRole('combobox', { name: '餐廳' });
}
function fill() {
  fireEvent.change(screen.getByLabelText('餐廳'), { target: { value: 'c1' } });
  fireEvent.click(button('選擇平日'));
  fireEvent.click(screen.getByLabelText('午餐 11:30'));
}
beforeEach(() => {
  s.school = 'pu';
  s.uid = 'alice';
  s.platform = 'p1';
  s.loading = false;
  s.accountError = false;
  s.permission = 'default';
  localStorage.clear();
  vi.clearAllMocks();
  s.request.mockResolvedValue('granted');
  s.catalog.mockReset().mockResolvedValue({
    cafeterias: [
      cafe,
      { ...cafe, id: 'fake', name: '示範店', reviewStatus: 'demo' },
      { ...cafe, id: 'other', name: '外校店', schoolId: 'other' },
    ],
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('uses the selected campus catalog, validates required selections, persists and restores a reminder', async () => {
  await openCreate();
  expect(screen.queryByText('示範店')).toBeNull();
  expect(screen.queryByText('外校店')).toBeNull();
  fireEvent.click(button('建立提醒'));
  expect(screen.getByRole('alert').textContent).toContain('請選擇餐廳、星期與時段');
  fill();
  fireEvent.click(button('建立提醒'));
  expect(await screen.findByRole('heading', { name: '菜單提醒已建立' })).toBeTruthy();
  expect(stored().items).toMatchObject([
    { restaurant: 'c1', name: cafe.name, days: [1, 2, 3, 4, 5], meals: ['lunch'], enabled: true },
  ]);
  expect(s.catalog).toHaveBeenCalledTimes(2);
  cleanup();
  render(<MenuRemindersPage />);
  expect(await screen.findByRole('button', { name: /靜園餐廳.*平日.*午餐/ })).toBeTruthy();
});

it('rejects a restaurant removed before submission without saving a stale reminder', async () => {
  await openCreate();
  fill();
  s.catalog.mockResolvedValue({ cafeterias: [{ ...cafe, id: 'r2', name: '新餐廳' }] });
  fireEvent.click(button('建立提醒'));
  expect(await screen.findByText('重新選擇目前校園餐廳')).toBeTruthy();
  expect(stored().items).toEqual([]);
  expect(screen.getByRole('option', { name: '新餐廳' })).toBeTruthy();
});

it('handles a campus with no catalog and offers a real retry after an error', async () => {
  s.catalog.mockRejectedValue(new Error('offline'));
  render(<MenuRemindersPage />);
  fireEvent.click(await screen.findByRole('button', { name: '新增提醒' }));
  expect((await screen.findByRole('alert')).textContent).toContain('無法讀取目前校園餐廳');
  s.catalog.mockResolvedValue({ cafeterias: [] });
  fireEvent.click(button('重新整理'));
  expect(await screen.findByText('目前沒有可用餐廳')).toBeTruthy();
});

it('prevents duplicate submission and drops an outstanding save when the account changes', async () => {
  let resolve!: (value: unknown) => void;
  await openCreate();
  fill();
  s.catalog.mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  const submit = button('建立提醒');
  fireEvent.click(submit);
  fireEvent.click(submit);
  expect(s.catalog).toHaveBeenCalledTimes(2);
  cleanup();
  s.uid = 'bob';
  render(<MenuRemindersPage />);
  await act(async () => {
    resolve({ cafeterias: [cafe] });
  });
  expect(localStorage.length).toBe(0);
});

it('gates pending or failed identity and isolates both account identifiers and school', async () => {
  seed();
  const view = render(<MenuRemindersPage />);
  expect(await screen.findByRole('button', { name: /靜園餐廳/ })).toBeTruthy();
  for (const patch of [
    { platform: 'p2' },
    { platform: 'p1', uid: 'other' },
    { uid: 'alice', school: 'u2' },
  ]) {
    Object.assign(s, patch);
    view.rerender(<MenuRemindersPage />);
    expect(await screen.findByText('尚未設定菜單提醒')).toBeTruthy();
  }
  s.loading = true;
  view.rerender(<MenuRemindersPage />);
  expect(screen.queryByText('尚未設定菜單提醒')).toBeNull();
  s.loading = false;
  s.accountError = true;
  view.rerender(<MenuRemindersPage />);
  expect(screen.getByRole('alert').textContent).toContain('無法確認');
});

it('pauses, re-enables, backs out of deletion and deletes only on confirmation', async () => {
  seed();
  render(<MenuRemindersPage />);
  fireEvent.click(await screen.findByRole('button', { name: /靜園餐廳/ }));
  fireEvent.click(button('停用提醒'));
  expect(stored().items[0].enabled).toBe(false);
  await waitFor(() => expect(s.catalog).toHaveBeenCalled());
  fireEvent.click(button('重新啟用'));
  expect(stored().items[0].enabled).toBe(true);
  fireEvent.click(button('刪除提醒'));
  fireEvent.click(button('保留提醒'));
  expect(stored().items.length).toBe(1);
  fireEvent.click(button('刪除提醒'));
  fireEvent.click(button('確認刪除'));
  expect(stored().items).toEqual([]);
});

it('sets the lead and opt-in desktop alerts without requesting permission on entry and supports turning alerts off', async () => {
  seed();
  render(<MenuRemindersPage />);
  fireEvent.click(await screen.findByRole('button', { name: '提醒設定' }));
  fireEvent.click(screen.getByLabelText('60 分鐘'));
  fireEvent.click(screen.getByText('檢查裝置通知'));
  expect(s.request).not.toHaveBeenCalled();
  fireEvent.click(button('允許系統通知'));
  await screen.findByText('瀏覽器已允許系統通知。');
  fireEvent.click(button('套用提醒設定'));
  expect(stored().prefs).toEqual({ enabled: true, system: true, lead: 60 });
  fireEvent.click(screen.getByRole('switch', { name: '啟用菜單通知' }));
  fireEvent.click(button('套用提醒設定'));
  expect(stored().prefs.enabled).toBe(false);
  expect(await screen.findByText('菜單通知已關閉')).toBeTruthy();
});

it.each([
  ['unsupported', '這個瀏覽器僅支援頁面內提醒。'],
  ['denied', '系統通知權限已封鎖，可在瀏覽器網站設定中變更。'],
])('shows actual %s OS permission', async (perm, copy) => {
  s.permission = perm;
  render(<MenuRemindersPage />);
  fireEvent.click(await screen.findByRole('button', { name: '提醒設定' }));
  fireEvent.click(screen.getByText('檢查裝置通知'));
  expect(screen.getByText(copy)).toBeTruthy();
  expect(screen.queryByRole('button', { name: '允許系統通知' })).toBeNull();
});

it('reports a failed write, preserves previous settings and refuses to overwrite corrupted data', async () => {
  seed();
  render(<MenuRemindersPage />);
  fireEvent.click(await screen.findByRole('button', { name: /靜園餐廳/ }));
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('quota');
  });
  fireEvent.click(button('停用提醒'));
  expect((await screen.findByRole('alert')).textContent).toContain('菜單提醒尚未變更');
  expect(stored().items[0].enabled).toBe(true);
  write.mockRestore();
  localStorage.setItem(key(), 'broken');
  fireEvent.click(button('重新讀取提醒'));
  expect((await screen.findByRole('alert')).textContent).toContain('無法讀取');
  expect(localStorage.getItem(key())).toBe('broken');
});

it('previews a downloadable weekly calendar with its own alarm, without reporting an import', async () => {
  seed();
  render(<MenuRemindersPage />);
  fireEvent.click(await screen.findByRole('button', { name: /靜園餐廳/ }));
  fireEvent.click(await screen.findByRole('button', { name: '加入系統行事曆' }));
  const link = screen.getByRole('link', { name: '下載行事曆檔（.ics）' });
  expect(link.getAttribute('download')).toBe('nuni-menu-reminder.ics');
  expect(decodeURIComponent(link.getAttribute('href')!)).toContain('TRIGGER:-PT30M');
  expect(screen.getByText(/請下載後匯入行事曆/)).toBeTruthy();
});

it('uses campus wall-clock time across UTC midnight and omits past alarm occurrences from exports', () => {
  const now = new Date('2026-12-13T22:45:00Z'); // Monday 06:45 Taipei, 15 minutes before breakfast
  expect(mealsDue(item, 15, now).map((m) => m.id)).toEqual(['breakfast']);
  expect(mealsDue(item, 30, now)).toEqual([]);
  const text = reminderCalendar({ ...item, name: '食堂,\r\nEND:VEVENT' }, 30, now);
  expect(text).toContain('DTSTART;TZID=Asia/Taipei:20261216T070000');
  expect(text).toContain('DTSTART;TZID=Asia/Taipei:20261214T113000');
  expect(text.match(/RRULE:FREQ=WEEKLY;BYDAY=MO,WE/g)).toHaveLength(2);
  expect(text.match(/BEGIN:VALARM/g)).toHaveLength(2);
  expect(text.match(/\r\nEND:VEVENT\r\n/g)).toHaveLength(2);
  expect(text).not.toContain(s.uid);
});

it('delivers a due meal once on the mounted page, only sends opted-in system notices, and stops when disabled', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-13T22:30:00Z'));
  const state = { items: [item], prefs: { enabled: true, system: true, lead: 30 } };
  const ids = new Set(['c1']);
  const view = render(<MenuReminderDelivery state={state} schoolId="pu" restaurantIds={ids} />);
  act(() => {
    vi.advanceTimersByTime(20000);
  });
  expect(screen.getByRole('status').textContent).toContain('靜園餐廳 · 早餐菜單');
  expect(showAgentNotification).toHaveBeenCalledTimes(1);
  view.rerender(
    <MenuReminderDelivery
      state={{ ...state, prefs: { ...state.prefs, enabled: false } }}
      schoolId="pu"
      restaurantIds={ids}
    />,
  );
  expect(screen.queryByRole('status')).toBeNull();
  act(() => {
    vi.advanceTimersByTime(120000);
  });
  expect(showAgentNotification).toHaveBeenCalledTimes(1);
});
