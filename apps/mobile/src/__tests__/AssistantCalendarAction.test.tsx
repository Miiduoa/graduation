import React, { useState } from 'react';
import { Linking } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AssistantCalendarAction } from '../screens/AssistantCalendarAction';
import {
  createAssistantCalendarTask,
  type AssistantCalendarContext,
  type AssistantCalendarTask,
} from '../services/assistantCalendarExecution';
import { loadPersonalImports, personalImportStorageKey } from '../services/personalImports';
import type { ServiceScreenProps } from '../screens/UnavailableFeatureScreen';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
const mockHaptics = {
  enabled: true,
  selection: jest.fn(),
  commit: jest.fn(),
  success: jest.fn(),
  warning: jest.fn(),
  destructive: jest.fn(),
};
jest.mock('../ui/haptics', () => ({ useHaptics: () => mockHaptics }));
jest.mock('../firebase', () => ({
  getAuthInstance: () => ({ currentUser: { uid: 'A' } }),
  isFirebaseMockMode: () => false,
}));
const originalGet = jest.mocked(AsyncStorage.getItem).getMockImplementation()!;
const originalSet = jest.mocked(AsyncStorage.setItem).getMockImplementation()!;
const context: AssistantCalendarContext = { uid: 'A', schoolId: 'pu', isCurrent: () => true };
const ledgerKey = personalImportStorageKey({ owner: 'firebase:A', schoolId: 'pu' });
const ledgerWrites = () =>
  jest.mocked(AsyncStorage.setItem).mock.calls.filter(([key]) => key === ledgerKey);
const event = {
  title: '英文讀書',
  date: '2099-01-02',
  allDay: false,
  startTime: '19:00',
  endTime: '20:00',
};
const navigation = () => ({
  navigate: jest.fn(),
  getState: () => ({ routeNames: ['PersonalCalendar'] }),
});
function Harness({
  initial,
  access = context,
  nav,
  changed = () => undefined,
}: {
  initial: AssistantCalendarTask;
  access?: AssistantCalendarContext;
  nav: ServiceScreenProps['navigation'];
  changed?: (task: AssistantCalendarTask) => void;
}) {
  const [task, setTask] = useState(initial);
  return (
    <AssistantCalendarAction
      task={task}
      context={access}
      navigation={nav}
      disabled={false}
      onChange={(next) => {
        changed(next);
        setTask(next);
      }}
    />
  );
}
beforeEach(async () => {
  jest.mocked(AsyncStorage.getItem).mockReset().mockImplementation(originalGet);
  jest.mocked(AsyncStorage.setItem).mockReset().mockImplementation(originalSet);
  await AsyncStorage.clear();
  jest.clearAllMocks();
});
afterEach(() => jest.restoreAllMocks());

test('review requires an explicit click, duplicate taps create once, and the verified receipt opens the exact stored event', async () => {
  const task = createAssistantCalendarTask(event, context);
  const nav = navigation();
  const changed = jest.fn();
  const view = render(<Harness initial={task} nav={nav} changed={changed} />);
  expect(view.getByText('英文讀書')).toBeTruthy();
  expect(view.getByText(/2099-01-02.*19:00–20:00.*台灣時間/)).toBeTruthy();
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  expect(view.getByLabelText('狀態：待確認')).toBeTruthy();
  const confirm = view.getByRole('button', { name: '確認加入個人行事曆' });
  expect(confirm.props.accessibilityHint).toMatch(/沒有排程手機通知/);
  await act(async () => {
    fireEvent.press(confirm);
    fireEvent.press(confirm);
  });
  expect(ledgerWrites()).toHaveLength(1);
  // The success haptic follows the verified read-back, once, and only then.
  expect(mockHaptics.success).toHaveBeenCalledTimes(1);
  expect(mockHaptics.warning).not.toHaveBeenCalled();
  expect(changed.mock.calls.map(([next]) => next.state)).toEqual(['saving', 'verified']);
  expect(view.getByText('已在這台手機保存並核對行程。')).toBeTruthy();
  expect(view.getByLabelText('狀態：已核對')).toBeTruthy();
  // The receipt still says no phone reminder was scheduled; the folded scope note is gone.
  expect(view.getByText('沒有排程手機通知')).toBeTruthy();
  expect(view.queryByRole('button', { name: '這項操作的範圍' })).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '查看已建立的行程' }));
  expect(nav.navigate).toHaveBeenCalledWith('PersonalCalendar', {
    eventId: task.proposal.mutationId,
  });
});

test('cancelling an unconfirmed draft never writes or offers a misleading success', () => {
  const view = render(
    <Harness initial={createAssistantCalendarTask(event, context)} nav={navigation()} />,
  );
  fireEvent.press(view.getByRole('button', { name: '先不要' }));
  expect(view.getByText('已取消這份草稿，尚未建立行程。')).toBeTruthy();
  expect(view.getByLabelText('狀態：已取消')).toBeTruthy();
  expect(mockHaptics.success).not.toHaveBeenCalled();
  expect(view.queryByRole('button', { name: '確認加入個人行事曆' })).toBeNull();
  expect(AsyncStorage.getItem).not.toHaveBeenCalled();
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
});

test('an unknown result offers only same-ID checking and can verify a committed save after a read fault', async () => {
  const task = createAssistantCalendarTask(event, context);
  let saved = false;
  let readsAfterWrite = 0;
  jest.mocked(AsyncStorage.setItem).mockImplementation(async (key, value) => {
    await originalSet(key, value);
    if (key === ledgerKey) saved = true;
  });
  jest.mocked(AsyncStorage.getItem).mockImplementation(async (key) => {
    if (key === ledgerKey && saved && ++readsAfterWrite > 1)
      throw new Error('temporarily unavailable after commit');
    return originalGet(key);
  });
  const view = render(<Harness initial={task} nav={navigation()} />);
  await act(async () => fireEvent.press(view.getByRole('button', { name: '確認加入個人行事曆' })));
  expect(view.queryByRole('button', { name: '確認加入個人行事曆' })).toBeNull();
  expect(view.queryByRole('button', { name: '先不要' })).toBeNull();
  expect(view.queryByText('已在這台手機保存並核對行程。')).toBeNull();
  // Unknown is never shown as success: a warning badge and haptic, no success haptic.
  expect(view.getByLabelText('狀態：無法確認')).toBeTruthy();
  expect(view.queryByLabelText('狀態：已核對')).toBeNull();
  expect(mockHaptics.warning).toHaveBeenCalledTimes(1);
  expect(mockHaptics.success).not.toHaveBeenCalled();
  jest.mocked(AsyncStorage.getItem).mockImplementation(originalGet);
  await act(async () => fireEvent.press(view.getByRole('button', { name: '重新核對行程' })));
  expect(view.getByText('已在這台手機保存並核對行程。')).toBeTruthy();
  expect(view.getByLabelText('狀態：已核對')).toBeTruthy();
  expect(mockHaptics.success).toHaveBeenCalledTimes(1);
  expect(ledgerWrites()).toHaveLength(1);
});

test('a lost native response offers same-ID checking and leaves late unproven bytes unverified', async () => {
  const task = createAssistantCalendarTask(event, context);
  const changed = jest.fn();
  const nav = navigation();
  let lateValue: string | undefined;
  jest.mocked(AsyncStorage.setItem).mockImplementation(async (key, value) => {
    if (key === ledgerKey) {
      lateValue = value;
      throw new Error('lost native response');
    }
    await originalSet(key, value);
  });
  const view = render(<Harness initial={task} nav={nav} changed={changed} />);
  await act(async () => fireEvent.press(view.getByRole('button', { name: '確認加入個人行事曆' })));
  expect(view.queryByRole('button', { name: '確認加入個人行事曆' })).toBeNull();
  expect(view.queryByRole('button', { name: '先不要' })).toBeNull();
  expect(view.queryByText('已在這台手機保存並核對行程。')).toBeNull();
  expect(lateValue).toEqual(expect.any(String));
  await originalSet(ledgerKey, lateValue!);
  await act(async () => fireEvent.press(view.getByRole('button', { name: '重新核對行程' })));
  expect(changed).toHaveBeenLastCalledWith(
    expect.objectContaining({ proposal: task.proposal, state: 'unknown' }),
  );
  expect(view.getByRole('button', { name: '重新核對行程' })).toBeTruthy();
  expect(view.queryByRole('button', { name: '查看已建立的行程' })).toBeNull();
  expect(view.queryByText('已在這台手機保存並核對行程。')).toBeNull();
  expect(nav.navigate).not.toHaveBeenCalled();
  expect((await loadPersonalImports({ owner: 'firebase:A', schoolId: 'pu' })).records).toEqual([]);
  expect(ledgerWrites()).toHaveLength(1);
});

test('same-ID checking remains available while a timed-out native write is still pending', async () => {
  jest.useFakeTimers();
  const task = createAssistantCalendarTask(event, context);
  const changed = jest.fn();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let entered!: () => void;
  const landed = new Promise<void>((resolve) => {
    entered = resolve;
  });
  jest.mocked(AsyncStorage.setItem).mockImplementation(async (key, value) => {
    await originalSet(key, value);
    if (key === ledgerKey) {
      entered();
      await held;
    }
  });
  try {
    const view = render(<Harness initial={task} nav={navigation()} changed={changed} />);
    await act(async () => {
      fireEvent.press(view.getByRole('button', { name: '確認加入個人行事曆' }));
      await landed;
    });
    expect(JSON.parse((await originalGet(ledgerKey))!).records[0].id).toBe(
      task.proposal.mutationId,
    );
    await act(async () => jest.advanceTimersByTimeAsync(20_001));
    expect(view.queryByRole('button', { name: '確認加入個人行事曆' })).toBeNull();
    await act(async () => {
      fireEvent.press(view.getByRole('button', { name: '重新核對行程' }));
      await jest.advanceTimersByTimeAsync(20_001);
    });
    expect(changed).toHaveBeenLastCalledWith(
      expect.objectContaining({ proposal: task.proposal, state: 'unknown' }),
    );
    expect(view.queryByText('已在這台手機保存並核對行程。')).toBeNull();
    await act(async () => release());
    await act(async () => fireEvent.press(view.getByRole('button', { name: '重新核對行程' })));
    expect(changed).toHaveBeenLastCalledWith(
      expect.objectContaining({ proposal: task.proposal, state: 'unknown' }),
    );
    expect((await loadPersonalImports({ owner: 'firebase:A', schoolId: 'pu' })).records).toEqual(
      [],
    );
    expect(ledgerWrites()).toHaveLength(1);
  } finally {
    release();
    jest.useRealTimers();
  }
});

test('a device receipt never opens an unavailable native route or a website that lacks the local record', async () => {
  const nav = { navigate: jest.fn(), getState: () => ({ routeNames: ['NuniWorkspace'] }) };
  const web = jest.spyOn(Linking, 'openURL');
  const view = render(<Harness initial={createAssistantCalendarTask(event, context)} nav={nav} />);
  await act(async () => fireEvent.press(view.getByRole('button', { name: '確認加入個人行事曆' })));
  fireEvent.press(view.getByRole('button', { name: '查看已建立的行程' }));
  expect(view.getByRole('alert')).toHaveTextContent(/目前無法從此頁開啟行事曆/);
  expect(nav.navigate).not.toHaveBeenCalled();
  expect(web).not.toHaveBeenCalled();
});

test('buttons from an old account or school stop before storage or navigation', async () => {
  let current = true;
  const access = { ...context, isCurrent: () => current };
  const nav = navigation();
  const view = render(
    <Harness initial={createAssistantCalendarTask(event, access)} access={access} nav={nav} />,
  );
  current = false;
  await act(async () => fireEvent.press(view.getByRole('button', { name: '確認加入個人行事曆' })));
  expect(AsyncStorage.getItem).not.toHaveBeenCalled();
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  expect(nav.navigate).not.toHaveBeenCalled();
});

test('rechecking a completed card keeps its original proof and timestamp when reading is temporarily unavailable', async () => {
  const changed = jest.fn();
  const view = render(
    <Harness
      initial={createAssistantCalendarTask(event, context)}
      nav={navigation()}
      changed={changed}
    />,
  );
  await act(async () => fireEvent.press(view.getByRole('button', { name: '確認加入個人行事曆' })));
  const before = changed.mock.calls.at(-1)![0];
  jest
    .mocked(AsyncStorage.getItem)
    .mockImplementation((key) =>
      key === ledgerKey
        ? Promise.reject(new Error('temporary storage read failure'))
        : originalGet(key),
    );
  await act(async () => fireEvent.press(view.getByRole('button', { name: '重新核對行程' })));
  expect(view.getByText('已在這台手機保存並核對行程。')).toBeTruthy();
  expect(view.getByRole('alert')).toHaveTextContent(/仍保留先前已核對的回執與時間/);
  const after = changed.mock.calls.at(-1)![0];
  expect(after.state).toBe('verified');
  expect(after.receipt).toEqual(before.receipt);
  expect(ledgerWrites()).toHaveLength(1);
});

test('the preview describes renewed timetable and permission checks only for an attached availability check', () => {
  const ordinary = createAssistantCalendarTask(event, context);
  const view = render(
    <AssistantCalendarAction
      task={ordinary}
      context={context}
      navigation={navigation()}
      disabled={false}
      onChange={jest.fn()}
    />,
  );
  expect(view.queryByText(/確認時會重新核對權限/)).toBeNull();
  expect(view.queryByText(/確認後會加入目前帳號/)).toBeNull();
  const checked = createAssistantCalendarTask(event, context, undefined, {
    availabilityCheck: jest.fn(),
  });
  view.rerender(
    <AssistantCalendarAction
      task={checked}
      context={context}
      navigation={navigation()}
      disabled={false}
      onChange={jest.fn()}
    />,
  );
  // The condition is spoken with the confirm button, not shown as a caption.
  expect(view.queryByText(/確認時會重新核對權限/)).toBeNull();
  expect(
    view.getByRole('button', { name: '確認加入個人行事曆' }).props.accessibilityHint,
  ).toMatch(/重新核對權限.*沒有排程手機通知/);
  expect(ledgerWrites()).toHaveLength(0);
});
