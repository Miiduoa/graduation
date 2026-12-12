import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
const mockCall = jest.fn();
let mockUid = 'staff';
let mockSchoolId = 'pu';
jest.mock('firebase/functions', () => ({ httpsCallable: () => mockCall }));
jest.mock('../firebase', () => ({ getFunctionsInstance: () => ({}) }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: mockSchoolId } }) }));
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: { uid: mockUid } }) }));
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
test('a school that has not enabled the dorm workflow says so, separate from missing access', async () => {
  mockCall.mockResolvedValue({ data: { enabled: false, repairs: true } });
  const onOpen = jest.fn();
  const view = render(<DormStaffHome fallback={(children) => <>{children}</>} onOpen={onOpen} />);
  expect(await view.findByText('本校宿舍服務尚未開通')).toBeTruthy();
  expect(view.getByText('校方尚未啟用此項宿舍工作流程。')).toBeTruthy();
  expect(view.queryByText('沒有此棟工作權限')).toBeNull();
  expect(view.queryByText('實際宿舍工作台')).toBeNull();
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

test('一般帳號可看到工作台說明並前往宿舍頁', async () => {
  mockUid = 'student';
  mockCall.mockResolvedValue({ data: { enabled: true, repairs: false, packages: false } });
  const onOpen = jest.fn();
  const view = render(<DormStaffHome fallback={(children) => <>{children}</>} onOpen={onOpen} />);
  expect(await view.findByText('沒有此棟工作權限')).toBeTruthy();
  expect(view.getByText('此帳號尚未取得此棟宿舍輔導員授權。')).toBeTruthy();
  expect(view.queryByText(/此頁供宿舍輔導員使用/)).toBeNull();
  fireEvent.press(view.getByText('前往宿舍服務'));
  expect(onOpen).toHaveBeenCalledWith('Dormitory');
  expect(view.queryByText('實際宿舍工作台')).toBeNull();
});

test('a refused capability check explains the missing counselor access instead of silently hiding the tool', async () => {
  mockCall.mockRejectedValueOnce(
    Object.assign(new Error('User is not an active member of this school'), { code: 'functions/permission-denied' }),
  );
  const onOpen = jest.fn();
  const view = render(<DormStaffHome fallback={(children) => <>{children}</>} onOpen={onOpen} />);
  expect(await view.findByText('沒有此棟工作權限')).toBeTruthy();
  expect(view.queryByText('無法確認輔導員工作台')).toBeNull();
  fireEvent.press(view.getByText('前往宿舍服務'));
  expect(onOpen).toHaveBeenCalledWith('Dormitory');
  // 校方調整指派後可直接重新確認。
  mockCall.mockResolvedValueOnce({ data: { enabled: true, repairs: true } });
  fireEvent.press(view.getByText('重新確認權限'));
  expect(await view.findByText('實際宿舍工作台')).toBeTruthy();
  expect(mockCall).toHaveBeenCalledTimes(2);
});

test('a network failure is reported as temporary with a retry, not as missing access', async () => {
  mockCall.mockRejectedValueOnce(Object.assign(new Error('Failed to fetch'), { code: 'functions/unavailable' }));
  const view = render(home());
  expect(await view.findByText('無法確認輔導員工作台')).toBeTruthy();
  expect(view.getByText('請確認網路後重試。')).toBeTruthy();
  expect(view.queryByText('沒有此棟工作權限')).toBeNull();
  expectOriginalEntries(view);
  mockCall.mockResolvedValueOnce({ data: { enabled: true, packages: true } });
  fireEvent.press(view.getByText('重新確認'));
  expect(await view.findByText('實際宿舍工作台')).toBeTruthy();
});
