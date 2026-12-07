import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

const mockGetDocs = jest.fn();
const mockCallable = jest.fn();
const mockCallableNames: string[] = [];
const mockNavigate = jest.fn();
type MockAuth = {
  user: { uid: string } | null;
  profile: Record<string, unknown> | null;
  loading: boolean;
  profileLoading: boolean;
  isAdmin: boolean;
};
let mockAuth: MockAuth;

jest.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...path: string[]) => ({ path: path.join('/') }),
  where: (field: string, op: string, value: unknown) => ({ where: [field, op, value] }),
  limit: (count: number) => ({ limit: count }),
  startAfter: (doc: { id: string }) => ({ startAfter: doc.id }),
  query: (ref: { path: string }, ...constraints: unknown[]) => ({ path: ref.path, constraints }),
  getDocs: (q: unknown) => mockGetDocs(q),
}));
jest.mock('firebase/functions', () => ({
  httpsCallable: (_fns: unknown, name: string) => (data: unknown) => {
    mockCallableNames.push(name);
    return mockCallable(name, data);
  },
}));
jest.mock('../firebase', () => ({ getDb: () => ({}), getFunctionsInstance: () => ({}) }));
jest.mock('../state/auth', () => ({ useAuth: () => mockAuth }));
jest.mock('../ui/theme', () => ({ getThemeVersion: () => 0, subscribeToTheme: () => () => {} }));
jest.mock('../utils/safeNavigate', () => ({
  safeNavigate: (_navigation: unknown, route: string) => mockNavigate(route),
}));
jest.mock('../ui/aiFirst', () => {
  const { Pressable, Text, View } = require('react-native');
  return {
    aiTokens: { text: '#111', muted: '#666', border: '#ddd' },
    AIDetailScreen: ({ title, children }: { title: string; children: React.ReactNode }) => (
      <View>
        <Text>{title}</Text>
        {children}
      </View>
    ),
    AICard: ({ title, children }: { title?: string; children: React.ReactNode }) => (
      <View>
        {title ? <Text>{title}</Text> : null}
        {children}
      </View>
    ),
    AIButton: ({ label, onPress, disabled }: { label: string; onPress?: () => void; disabled?: boolean }) => (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: Boolean(disabled) }}
        disabled={disabled}
        onPress={onPress}
      >
        <Text>{label}</Text>
      </Pressable>
    ),
    AIChip: ({ label, onPress, active }: { label: string; onPress?: () => void; active?: boolean }) => (
      <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: active }} onPress={onPress}>
        <Text>{label}</Text>
      </Pressable>
    ),
  };
});

import { ServiceTicketsScreen } from '../screens/ServiceTicketsScreen';

type Row = { id: string; data: Record<string, unknown> };
const snapshot = (rows: Row[]) => ({ docs: rows.map((row) => ({ id: row.id, data: () => row.data })) });
const at = (ms: number) => ({ toMillis: () => ms });
let collections: Record<string, Row[]>;

function staff(serviceRoles: string[], patch: Partial<MockAuth> = {}) {
  mockAuth = {
    user: { uid: 'staff-1' },
    profile: {
      uid: 'staff-1',
      role: 'staff',
      schoolId: 'pu',
      schoolMembershipSchoolId: 'pu',
      schoolMembershipRole: 'member',
      serviceRoles,
    },
    loading: false,
    profileLoading: false,
    isAdmin: false,
    ...patch,
  };
}

const queriedStatuses = (path: string) =>
  mockGetDocs.mock.calls
    .filter(([q]) => q.path === path)
    .map(([q]) => q.constraints.find((c: { where?: unknown[] }) => c.where)?.where[2]);

beforeEach(() => {
  jest.clearAllMocks();
  mockCallableNames.length = 0;
  collections = {
    'schools/pu/repairRequests': [
      {
        id: 'old',
        data: { status: 'pending', category: '水電', dormitory: 'A 棟', room: '101', description: '水龍頭漏水', userId: 'student-a', createdAt: at(1_000) },
      },
      {
        id: 'new',
        data: { status: 'pending', category: '門窗', dormitory: 'B 棟', room: '202', description: '窗戶關不起來', urgency: 'high', userId: 'student-b', createdAt: at(5_000) },
      },
      {
        id: 'dorm',
        data: { status: 'pending', workflow: 'dorm_staff', category: '輔導員工單', userId: 'student-c', createdAt: at(9_000) },
      },
      {
        id: 'doing',
        data: { status: 'in_progress', category: '照明', dormitory: 'C 棟', room: '303', description: '走廊燈不亮', createdAt: at(3_000) },
      },
    ],
    'schools/pu/printJobs': [
      { id: 'job', data: { status: 'queued', fileName: '期末報告.pdf', copies: 2, color: true, duplex: false, createdAt: at(2_000) } },
    ],
  };
  // 與 Firestore 相同：沒有 orderBy 時依文件 ID 排序，startAfter 從游標之後開始，limit 限制筆數。
  mockGetDocs.mockImplementation(
    async (q: { path: string; constraints: Array<{ where?: unknown[]; limit?: number; startAfter?: string }> }) => {
      const status = q.constraints.find((c) => c.where)?.where?.[2];
      const after = q.constraints.find((c) => c.startAfter)?.startAfter;
      const count = q.constraints.find((c) => c.limit)?.limit ?? Infinity;
      const rows = (collections[q.path] ?? [])
        .filter((row) => row.data.status === status)
        .sort((a, b) => a.id.localeCompare(b.id))
        .filter((row) => after === undefined || row.id.localeCompare(after) > 0);
      return snapshot(rows.slice(0, count));
    },
  );
  mockCallable.mockResolvedValue({ data: { success: true } });
  staff(['repairs']);
});

test('a staff primary role without a service role sees why there is no ticket work, and reads nothing', () => {
  staff([]);
  const view = render(<ServiceTicketsScreen />);
  expect(view.getByText('這個帳號沒有可處理的工單')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '前往宿舍頁' }));
  expect(mockNavigate).toHaveBeenCalledWith('Dormitory');
  expect(mockGetDocs).not.toHaveBeenCalled();
});

test('a profile from another account is not used to open the workspace', () => {
  staff(['repairs'], { user: { uid: 'staff-2' } });
  const view = render(<ServiceTicketsScreen />);
  expect(view.getByText('這個帳號沒有可處理的工單')).toBeTruthy();
  expect(mockGetDocs).not.toHaveBeenCalled();
});

test('repair staff see pending memos newest first, without dorm counselor tickets or account ids', async () => {
  const view = render(<ServiceTicketsScreen />);
  expect(await view.findByText('【緊急】門窗')).toBeTruthy();
  expect(queriedStatuses('schools/pu/repairRequests')).toEqual(['pending']);
  expect(queriedStatuses('schools/pu/printJobs')).toEqual([]);
  const ids = view.getAllByTestId(/^service-ticket-/).map((node) => node.props.testID);
  expect(ids).toEqual(['service-ticket-new', 'service-ticket-old']);
  expect(view.queryByText('輔導員工單')).toBeNull();
  expect(view.queryByText(/student-/)).toBeNull();
  expect(view.getByText(/不是學校報修系統的正式工單/)).toBeTruthy();
  // 只有一個領域時不顯示領域切換。
  expect(view.queryByRole('button', { name: '列印紀錄' })).toBeNull();
});

test('filters by status through the server query', async () => {
  const view = render(<ServiceTicketsScreen />);
  await view.findByText('水電');
  fireEvent.press(view.getByRole('button', { name: '處理中' }));
  expect(await view.findByText('照明')).toBeTruthy();
  expect(view.queryByText('水電')).toBeNull();
  expect(queriedStatuses('schools/pu/repairRequests')).toEqual(['pending', 'in_progress']);
  fireEvent.press(view.getByRole('button', { name: '已取消' }));
  expect(await view.findByText('目前沒有「已取消」的報修備忘。')).toBeTruthy();
});

test('a confirmed update is reported only after the callable succeeds, then the list is read again', async () => {
  let resolveUpdate!: (value: unknown) => void;
  mockCallable.mockImplementation(() => new Promise((resolve) => (resolveUpdate = resolve)));
  const view = render(<ServiceTicketsScreen />);
  await view.findByText('水電');
  fireEvent.press(view.getAllByRole('button', { name: '標成「已指派」' })[1]);
  expect(mockCallableNames).toEqual(['updateRepairStatus']);
  expect(mockCallable).toHaveBeenCalledWith('updateRepairStatus', { schoolId: 'pu', requestId: 'old', status: 'assigned' });
  expect(view.getByText('正在更新，請稍候…')).toBeTruthy();
  expect(view.queryByText(/已將/)).toBeNull();
  // 等待期間不能再送出第二個變更。
  for (const button of view.getAllByRole('button', { name: /^標成/ })) expect(button).toBeDisabled();
  collections['schools/pu/repairRequests'][0].data.status = 'assigned';
  await act(async () => resolveUpdate({ data: { success: true } }));
  expect(await view.findByText('已將「水電」更新為「已指派」。')).toBeTruthy();
  await waitFor(() => expect(view.queryByTestId('service-ticket-old')).toBeNull());
  expect(queriedStatuses('schools/pu/repairRequests')).toEqual(['pending', 'pending']);
});

test.each([
  ['a dropped connection', () => Promise.reject(Object.assign(new Error('network'), { code: 'functions/unavailable' }))],
  ['an internal error after the write', () => Promise.reject(Object.assign(new Error('INTERNAL'), { code: 'functions/internal' }))],
  ['a deadline', () => Promise.reject(Object.assign(new Error('deadline'), { code: 'functions/deadline-exceeded' }))],
  ['a response without success', () => Promise.resolve({ data: null })],
])('%s is shown as unconfirmed, never as success', async (_label, outcome) => {
  mockCallable.mockImplementation(outcome);
  const view = render(<ServiceTicketsScreen />);
  await view.findByText('水電');
  fireEvent.press(view.getAllByRole('button', { name: '標成「處理中」' })[0]);
  expect(await view.findByText(/無法確認狀態是否已更新/)).toBeTruthy();
  expect(view.queryByText(/已將/)).toBeNull();
  await waitFor(() => expect(queriedStatuses('schools/pu/repairRequests')).toEqual(['pending', 'pending']));
});

test('a server permission refusal says the account lacks the work, not that the service failed', async () => {
  mockCallable.mockRejectedValue(Object.assign(new Error('Missing repairs operator permission'), { code: 'functions/permission-denied' }));
  const view = render(<ServiceTicketsScreen />);
  await view.findByText('水電');
  fireEvent.press(view.getAllByRole('button', { name: '標成「已取消」' })[0]);
  expect(await view.findByText(/這個帳號目前沒有處理這類工單的權限，狀態沒有改變/)).toBeTruthy();
  expect(view.queryByText(/已將/)).toBeNull();
});

test('a missing ticket and a refused change are reported without claiming success', async () => {
  mockCallable.mockRejectedValueOnce(Object.assign(new Error('gone'), { code: 'functions/not-found' }));
  const view = render(<ServiceTicketsScreen />);
  await view.findByText('水電');
  fireEvent.press(view.getAllByRole('button', { name: '標成「已指派」' })[0]);
  expect(await view.findByText(/找不到這張工單/)).toBeTruthy();
  await view.findByText('水電');
  mockCallable.mockRejectedValueOnce(Object.assign(new Error('Invalid status'), { code: 'functions/invalid-argument' }));
  fireEvent.press(view.getAllByRole('button', { name: '標成「已指派」' })[0]);
  expect(await view.findByText(/這次更新沒有被接受，狀態沒有改變/)).toBeTruthy();
  expect(view.queryByText(/已將/)).toBeNull();
});

test('a read refused by the rules is explained as missing permission, without a retry loop', async () => {
  mockGetDocs.mockRejectedValue(Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }));
  const view = render(<ServiceTicketsScreen />);
  expect(await view.findByText(/這個帳號目前沒有讀取報修備忘的權限/)).toBeTruthy();
  expect(view.queryByText(/暫時讀不到/)).toBeNull();
  expect(view.queryByRole('button', { name: '重新讀取工單' })).toBeNull();
});

test('a network read failure offers a retry and is not shown as a permission problem', async () => {
  mockGetDocs.mockRejectedValueOnce(Object.assign(new Error('Failed to fetch'), { code: 'unavailable' }));
  const view = render(<ServiceTicketsScreen />);
  expect(await view.findByText('工單暫時讀不到，請確認網路後重試。')).toBeTruthy();
  expect(view.queryByText(/沒有讀取/)).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '重新讀取工單' }));
  expect(await view.findByText('水電')).toBeTruthy();
});

test('print staff work on print jobs with the print callable', async () => {
  staff(['printing']);
  const view = render(<ServiceTicketsScreen />);
  fireEvent.press(view.getByRole('button', { name: '已排入佇列' }));
  expect(await view.findByText('期末報告.pdf')).toBeTruthy();
  expect(view.getByText('2 份 · 彩色 · 單面')).toBeTruthy();
  expect(view.getByText(/遠端列印目前沒有開放/)).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '標成「列印中」' }));
  await view.findByText('已將「期末報告.pdf」更新為「列印中」。');
  expect(mockCallable).toHaveBeenCalledWith('updatePrintJobStatus', { schoolId: 'pu', jobId: 'job', status: 'printing' });
  expect(queriedStatuses('schools/pu/repairRequests')).toEqual([]);
});

test('a school admin can switch between repair memos and print jobs', async () => {
  staff([], { isAdmin: true });
  const view = render(<ServiceTicketsScreen />);
  await view.findByText('水電');
  fireEvent.press(view.getByRole('button', { name: '列印紀錄' }));
  fireEvent.press(view.getByRole('button', { name: '已排入佇列' }));
  expect(await view.findByText('期末報告.pdf')).toBeTruthy();
});

test('a late list response from the previous filter does not replace the current one', async () => {
  let resolvePending!: (value: unknown) => void;
  mockGetDocs.mockImplementationOnce(() => new Promise((resolve) => (resolvePending = resolve)));
  const view = render(<ServiceTicketsScreen />);
  fireEvent.press(view.getByRole('button', { name: '處理中' }));
  expect(await view.findByText('照明')).toBeTruthy();
  await act(async () =>
    resolvePending(snapshot(collections['schools/pu/repairRequests'].filter((r) => r.data.status === 'pending'))),
  );
  expect(view.queryByText('水電')).toBeNull();
  expect(view.getByText('照明')).toBeTruthy();
});

describe('dorm-workflow tickets do not use up the page', () => {
  const pad = (n: number) => String(n).padStart(4, '0');
  const dormRows = (count: number, prefix = 'a') =>
    Array.from({ length: count }, (_, i) => ({
      id: `${prefix}-dorm-${pad(i)}`,
      data: { status: 'pending', workflow: 'dorm_staff', category: '輔導員工單', createdAt: at(i) },
    }));
  const repairRows = (count: number, prefix = 'z') =>
    Array.from({ length: count }, (_, i) => ({
      id: `${prefix}-repair-${pad(i)}`,
      data: { status: 'pending', category: `報修${i}`, dormitory: 'A 棟', room: String(i), createdAt: at(10_000 + i) },
    }));
  const reads = () => mockGetDocs.mock.calls.filter(([q]) => q.path === 'schools/pu/repairRequests').length;

  test('reads past a full page of dorm-workflow tickets to the ordinary requests after them', async () => {
    collections['schools/pu/repairRequests'] = [...dormRows(150), ...repairRows(2)];
    const view = render(<ServiceTicketsScreen />);
    expect(await view.findByText('報修1')).toBeTruthy();
    expect(view.getByText('報修0')).toBeTruthy();
    expect(view.queryByText('輔導員工單')).toBeNull();
    expect(view.queryByText(/沒有全部讀完/)).toBeNull();
    expect(reads()).toBe(2);
  });

  test('stops at the scan limit and says the list was not fully read instead of "no tickets"', async () => {
    collections['schools/pu/repairRequests'] = [...dormRows(101 * 10 + 5), ...repairRows(1)];
    const view = render(<ServiceTicketsScreen />);
    expect(await view.findByText(/都屬於宿舍輔導員流程，不在這裡處理/)).toBeTruthy();
    expect(view.queryByText(/目前沒有/)).toBeNull();
    expect(reads()).toBe(10);
  });

  test('more than a page of ordinary requests lists the first page and says the rest were not read', async () => {
    collections['schools/pu/repairRequests'] = [...dormRows(30), ...repairRows(120)];
    const view = render(<ServiceTicketsScreen />);
    expect(await view.findByText('符合條件的紀錄沒有全部讀完，這裡只列出其中 100 筆；處理後重新讀取可看到其餘紀錄。')).toBeTruthy();
    expect(view.getAllByTestId(/^service-ticket-/)).toHaveLength(100);
    expect(reads()).toBe(2);
  });
});
