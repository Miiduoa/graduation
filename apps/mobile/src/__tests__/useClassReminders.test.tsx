import { act, renderHook } from '@testing-library/react-native';
import { defaultNotificationPreferences } from '@campus/shared/src/notifications';
import { useClassReminders } from '../hooks/useClassReminders';
import { refreshClassReminders } from '../services/classReminders';
import { cachedNotificationPreferences } from '../services/notifications';
import { loadPersonalImports } from '../services/personalImports';
import { notifyTimetableChanged } from '../widgets/timetableChanges';

jest.mock('../state/personalImportScope', () => ({
  usePersonalImportScope: () => ({ owner: 'firebase:alice', schoolId: 'pu' }),
}));
jest.mock('../services/classReminders', () => ({ refreshClassReminders: jest.fn(async () => undefined) }));
jest.mock('../services/notifications', () => ({
  cachedNotificationPreferences: jest.fn(),
  defaultNotificationPreferences: jest.requireActual('@campus/shared/src/notifications').defaultNotificationPreferences,
}));
jest.mock('../services/personalImports', () => ({
  loadPersonalImports: jest.fn(async () => ({ records: [] })),
  subscribePersonalImports: jest.fn(() => () => undefined),
}));
jest.mock('../services/personalTimetable', () => ({
  loadPersonalTimetable: jest.fn(async () => null),
  personalTimetableRecords: jest.fn(() => []),
}));

const refresh = jest.mocked(refreshClassReminders);
const preferences = jest.mocked(cachedNotificationPreferences);
const taipei = (clock: string) => new Date(`2026-11-02T${clock}:00+08:00`).getTime();
const SCOPE = JSON.stringify({ owner: 'firebase:alice', schoolId: 'pu' });

async function mount() {
  const view = renderHook(() => useClassReminders());
  await act(async () => undefined);
  return view;
}

/** The `allowed` check the hook handed to the last refresh that kept reminders on. */
function lastAllowed() {
  const call = refresh.mock.calls.filter(([scope]) => scope === SCOPE).at(-1);
  expect(call).toBeDefined();
  return call![3]!;
}

beforeEach(() => {
  jest.clearAllMocks();
  preferences.mockResolvedValue(null);
});

test('with nothing saved the defaults apply and every reminder time is allowed', async () => {
  const view = await mount();
  expect(preferences).toHaveBeenCalledWith('alice', 'pu');
  const allowed = lastAllowed();
  expect(allowed(taipei('08:50'))).toBe(true);
  expect(allowed(taipei('23:50'))).toBe(true);
  view.unmount();
});

test.each([
  ['all notifications are off', { enabled: false }],
  ['上課提醒 is off', { classReminders: false }],
])('when %s only the class reminders are taken back, without reading the timetable', async (_label, patch) => {
  preferences.mockResolvedValue({ ...defaultNotificationPreferences, ...patch });
  const view = await mount();
  expect(refresh.mock.calls).toEqual([[null]]);
  expect(loadPersonalImports).not.toHaveBeenCalled();
  view.unmount();
});

test('a settings read that fails counts as off', async () => {
  preferences.mockRejectedValue(new Error('storage unavailable'));
  const view = await mount();
  expect(refresh.mock.calls).toEqual([[null]]);
  view.unmount();
});

test('quiet hours across midnight refuse reminders from the start up to, not including, the end', async () => {
  preferences.mockResolvedValue({
    ...defaultNotificationPreferences,
    quietHoursEnabled: true,
    quietHoursStart: '22:00',
    quietHoursEnd: '08:00',
  });
  const view = await mount();
  const allowed = lastAllowed();
  expect(allowed(taipei('21:59'))).toBe(true);
  expect(allowed(taipei('22:00'))).toBe(false);
  expect(allowed(taipei('07:59'))).toBe(false);
  expect(allowed(taipei('08:00'))).toBe(true);
  view.unmount();
});

test('daytime quiet hours refuse a class reminder inside them and allow one at their end', async () => {
  preferences.mockResolvedValue({
    ...defaultNotificationPreferences,
    quietHoursEnabled: true,
    quietHoursStart: '12:00',
    quietHoursEnd: '13:00',
  });
  const view = await mount();
  const allowed = lastAllowed();
  expect(allowed(taipei('12:50'))).toBe(false);
  expect(allowed(taipei('13:00'))).toBe(true);
  view.unmount();
});

test('a saved change that sets the reminders again uses the new settings, even if an older read ends later', async () => {
  let finishOld!: (value: typeof defaultNotificationPreferences) => void;
  preferences.mockReturnValueOnce(new Promise((resolve) => { finishOld = resolve; }));
  const view = renderHook(() => useClassReminders());
  preferences.mockResolvedValueOnce({ ...defaultNotificationPreferences, enabled: false });
  await act(async () => notifyTimetableChanged());
  expect(refresh.mock.calls).toEqual([[null]]);
  await act(async () => finishOld({ ...defaultNotificationPreferences }));
  expect(refresh.mock.calls).toEqual([[null]]);
  view.unmount();
});
