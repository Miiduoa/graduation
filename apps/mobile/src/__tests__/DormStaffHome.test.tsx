import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
const mockCall = jest.fn();
let mockUid = 'staff';
let mockSchoolId = 'pu';
jest.mock('firebase/functions', () => ({ httpsCallable: () => mockCall }));
jest.mock('../firebase', () => ({ getFunctionsInstance: () => ({}) }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: mockSchoolId } }) }));
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: { uid: mockUid } }) }));
jest.mock('../ui/theme', () => ({
  ...jest.requireActual('../ui/theme'),
  getThemeVersion: () => 0,
  subscribeToTheme: () => () => {},
}));
jest.mock('../components/dorm/DormWorkflow', () => {
  const { Text } = require('react-native');
  return { DormWorkflow: () => <Text>實際宿舍工作台</Text> };
});
jest.mock('../ui/aiFirst', () => {
  const { Text, View } = require('react-native');
  return {
    aiTokens: {},
    AIDetailScreen: ({ children }: { children: React.ReactNode }) => <View>{children}</View>,
    AICard: ({ children }: { children: React.ReactNode }) => <View>{children}</View>,
    AIButton: ({ label, onPress }: { label: string; onPress: () => void }) => <Text onPress={onPress}>{label}</Text>,
  };
});
import { DormStaffHome } from '../screens/DormStaffHome';
import { UnavailableFeatureScreen } from '../screens/UnavailableFeatureScreen';

const home = () => (
  <DormStaffHome
    fallback={(children) => (
      <UnavailableFeatureScreen title="校務服務">{children}</UnavailableFeatureScreen>
    )}
    onOpen={jest.fn()}
  />
);
const expectOriginalEntries = (view: ReturnType<typeof render>) => {
  expect(view.getByText('查看校方公告')).toBeTruthy();
  expect(view.getByText('查看校園活動')).toBeTruthy();
};
beforeEach(() => {
  mockCall.mockReset();
  mockUid = 'staff';
  mockSchoolId = 'pu';
});
test('confirmed capability adds dorm workspace while keeping original entries', async () => {
  mockCall.mockResolvedValue({ data: { enabled: true, repairs: true } });
  const view = render(home());
  expectOriginalEntries(view);
  expect(view.queryByText('實際宿舍工作台')).toBeNull();
  expect(await view.findByText('實際宿舍工作台')).toBeTruthy();
  expect(view.getByText('宿舍服務')).toBeTruthy();
  expectOriginalEntries(view);
});
test('disabled school keeps the original home', async () => {
  mockCall.mockResolvedValue({ data: { enabled: false, repairs: true } });
  const view = render(home());
  await waitFor(() => expect(mockCall).toHaveBeenCalledTimes(1));
  expectOriginalEntries(view);
  expect(view.queryByText('實際宿舍工作台')).toBeNull();
  expect(view.queryByText('宿舍服務')).toBeNull();
});
test.each([
  ['tw-pu', 'pu'],
  ['ntnu', 'ntnu'],
])('config lookup maps %s to %s through the service', async (schoolId, expectedSchoolId) => {
  mockSchoolId = schoolId;
  mockCall.mockResolvedValue({ data: { enabled: true, packages: true } });
  const view = render(home());
  expect(await view.findByText('實際宿舍工作台')).toBeTruthy();
  expect(mockCall).toHaveBeenCalledWith({ action: 'config', schoolId: expectedSchoolId });
});
test('failed capability query keeps the original home intact', async () => {
  mockCall.mockRejectedValue(new Error('offline'));
  const view = render(home());
  await waitFor(() => expect(mockCall).toHaveBeenCalledTimes(1));
  expectOriginalEntries(view);
  expect(view.queryByText('實際宿舍工作台')).toBeNull();
  expect(view.queryByText('宿舍服務')).toBeNull();
});
test.each(['account', 'school'])(
  '%s changes require capability confirmation again',
  async (change) => {
    mockCall.mockResolvedValue({ data: { enabled: true, packages: true } });
    const view = render(home());
    expect(await view.findByText('實際宿舍工作台')).toBeTruthy();
    mockCall.mockImplementation(() => new Promise(() => {}));
    if (change === 'account') mockUid = 'other-staff';
    else mockSchoolId = 'ntnu';
    view.rerender(home());
    expectOriginalEntries(view);
    expect(view.queryByText('實際宿舍工作台')).toBeNull();
    expect(view.queryByText('宿舍服務')).toBeNull();
  },
);

test.each(['unassigned', 'denied'])('ordinary staff home keeps its own tasks when dorm duty is %s', async (result) => {
  if (result === 'denied') mockCall.mockRejectedValueOnce(Object.assign(new Error('Permission denied'), {
    code: 'functions/permission-denied',
  }));
  else mockCall.mockResolvedValueOnce({ data: { enabled: true, repairs: false, packages: false } });
  const view = render(home());
  await act(async () => {});
  expect(mockCall).toHaveBeenCalledTimes(1);
  expectOriginalEntries(view);
  expect(view.queryByText(/沒有輔導員工作台|只開放給校方指派/)).toBeNull();
  expect(view.queryByText('實際宿舍工作台')).toBeNull();
});

test('a network failure is reported as temporary with a retry, not as missing access', async () => {
  mockCall.mockRejectedValueOnce(Object.assign(new Error('Failed to fetch'), { code: 'functions/unavailable' }));
  const view = render(home());
  expect(await view.findByText('無法讀取宿舍紀錄')).toBeTruthy();
  expect(view.getByText('目前無法確認最新工單與權限')).toBeTruthy();
  expect(view.queryByText(/沒有此棟工作權限|輔導員工作台只開放給/)).toBeNull();
  expectOriginalEntries(view);
  mockCall.mockResolvedValueOnce({ data: { enabled: true, packages: true } });
  fireEvent.press(view.getByText('重新讀取'));
  expect(await view.findByText('實際宿舍工作台')).toBeTruthy();
});
