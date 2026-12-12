import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import {
  assistantBatchProgressLine,
  assistantEventTimeLabel,
  assistantTaskLogSections,
  splitAssistantTaskLog,
} from '@campus/shared/src/assistantTaskLog';
import { assistantTaskLogItems } from '../features/assistantTaskLog';
import { AssistantTaskLogScreen } from '../screens/assistant/AssistantTaskLogScreen';
import { AssistantExecutionResultScreen } from '../screens/assistant/AssistantExecutionResultScreen';
import type { AssistantCalendarTask } from '../services/assistantCalendarExecution';
import type { AssistantCalendarBatchView } from '../services/assistantCalendarBatchExecution';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../ui/haptics', () => ({
  useHaptics: () => ({
    enabled: true,
    selection: jest.fn(),
    commit: jest.fn(),
    success: jest.fn(),
    warning: jest.fn(),
    destructive: jest.fn(),
  }),
}));

const context = { uid: 'A', schoolId: 'pu', isCurrent: () => true };
let mockScope: { context: typeof context; owner: string | null; resolving: boolean } = {
  context,
  owner: 'firebase:A',
  resolving: false,
};
jest.mock('../screens/assistant/useAssistantCalendarScope', () => ({
  useAssistantCalendarScope: () => mockScope,
}));
let mockRecovery: {
  loading: boolean;
  error: string;
  batchError: string;
  tasks: AssistantCalendarTask[];
  batches: AssistantCalendarBatchView[];
  reload: jest.Mock;
  updateTask: jest.Mock;
  updateBatch: jest.Mock;
};
jest.mock('../state/useAssistantCalendarRecovery', () => ({
  useAssistantCalendarRecovery: () => mockRecovery,
}));
jest.mock('../screens/AssistantCalendarAction', () => ({ AssistantCalendarAction: () => null }));
jest.mock('../screens/AssistantCalendarBatchAction', () => ({
  AssistantCalendarBatchAction: () => null,
}));

const proposal = (mutationId: string, title: string, createdAt: string) => ({
  owner: 'firebase:A',
  schoolId: 'pu',
  mutationId,
  createdAt,
  event: { title, date: '2026-12-11', allDay: false, startTime: '19:00', endTime: '20:00' },
});

const verified = {
  proposal: proposal('mut_verified_1', '英文讀書', '2026-12-11T10:00:00Z'),
  state: 'verified',
  receipt: { verifiedAt: '2026-12-11T10:01:00Z' },
} as unknown as AssistantCalendarTask;
const unknown = {
  proposal: proposal('mut_unknown_1', '資料庫複習', '2026-12-12T02:00:00Z'),
  state: 'unknown',
  reason: 'unavailable',
  message: '目前無法確認',
} as unknown as AssistantCalendarTask;

beforeEach(() => {
  mockScope = { context, owner: 'firebase:A', resolving: false };
  mockRecovery = {
    loading: false,
    error: '',
    batchError: '',
    tasks: [],
    batches: [],
    reload: jest.fn(),
    updateTask: jest.fn(),
    updateBatch: jest.fn(),
  };
});

test('the shared task model only marks a read-back result as done and groups by Taipei day', () => {
  const items = assistantTaskLogItems([verified, unknown], []);
  const { active, finished } = splitAssistantTaskLog(items);
  expect(active.map((item) => [item.title, item.status])).toEqual([['資料庫複習', 'needsCheck']]);
  expect(finished.map((item) => [item.title, item.status])).toEqual([['英文讀書', 'done']]);
  const now = Date.parse('2026-12-12T04:00:00Z');
  expect(
    assistantTaskLogSections([...active, ...finished], now).map((section) => section.title),
  ).toEqual(['今天', '昨天']);
  expect(assistantEventTimeLabel(verified.proposal.event)).toBe('12/11 19:00–20:00');
  expect(assistantBatchProgressLine(2, 3)).toBe('2 段已加入・1 段待處理');
  expect(assistantBatchProgressLine(0, 2)).toBe('2 段待處理');
});

test('M19 lists processing tasks with a status pill and completed ones without, and opens a result', () => {
  mockRecovery.tasks = [verified, unknown];
  const navigate = jest.fn();
  const view = render(
    <AssistantTaskLogScreen
      navigation={{ navigate, getState: () => ({ routeNames: ['AssistantExecutionResult'] }) } as never}
    />,
  );
  expect(view.getByText('任務紀錄')).toBeTruthy();
  expect(view.getByText('資料庫複習')).toBeTruthy();
  expect(view.getByText('待核對')).toBeTruthy();
  expect(view.queryByText('英文讀書')).toBeNull();
  fireEvent.press(view.getByTestId('assistant-task-tabs-finished'));
  expect(view.getByText('英文讀書')).toBeTruthy();
  // Completed tasks carry no pill; no Figma sample data appears.
  expect(view.queryByText('已核對')).toBeNull();
  expect(view.queryByText('完成期末報告')).toBeNull();
  fireEvent.press(view.getByTestId('assistant-task-mut_verified_1'));
  expect(navigate).toHaveBeenCalledWith('AssistantExecutionResult', {
    kind: 'event',
    id: 'mut_verified_1',
  });
});

test('M19 keeps loading, empty, failed and signed-out states distinct', () => {
  mockRecovery.loading = true;
  const view = render(<AssistantTaskLogScreen />);
  expect(view.getByText('正在讀取任務紀錄…')).toBeTruthy();
  mockRecovery = { ...mockRecovery, loading: false };
  view.rerender(<AssistantTaskLogScreen />);
  expect(view.getByText('目前沒有處理中的任務')).toBeTruthy();
  mockRecovery = { ...mockRecovery, error: '目前無法讀取先前的行程操作紀錄。' };
  view.rerender(<AssistantTaskLogScreen />);
  expect(view.getByText('無法讀取任務紀錄')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '重新讀取' }));
  expect(mockRecovery.reload).toHaveBeenCalledTimes(1);
  mockScope = { context, owner: null, resolving: false };
  view.rerender(<AssistantTaskLogScreen />);
  expect(view.getByText('登入學校帳號後才有任務紀錄')).toBeTruthy();
});

test('M18 shows 已核對 only for a verified receipt and 待核對 for an unread result', () => {
  mockRecovery.tasks = [verified, unknown];
  const view = render(
    <AssistantExecutionResultScreen route={{ params: { kind: 'event', id: 'mut_verified_1' } }} />,
  );
  expect(view.getByText('執行結果')).toBeTruthy();
  expect(view.getByText('行程已建立')).toBeTruthy();
  expect(view.getByText('已核對')).toBeTruthy();
  view.rerender(
    <AssistantExecutionResultScreen route={{ params: { kind: 'event', id: 'mut_unknown_1' } }} />,
  );
  expect(view.getByText('行程結果尚未確認')).toBeTruthy();
  expect(view.getByText('待核對')).toBeTruthy();
  expect(view.queryByText('已核對')).toBeNull();
  view.rerender(
    <AssistantExecutionResultScreen route={{ params: { kind: 'event', id: 'missing' } }} />,
  );
  expect(view.getByText('找不到這項任務')).toBeTruthy();
});
