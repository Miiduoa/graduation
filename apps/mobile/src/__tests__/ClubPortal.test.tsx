import React from 'react';
import { AccessibilityInfo } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ClubPortal as ClubProfile } from '../screens/ClubPortal';
import { ClubProfile as ClubProfileScreen } from '../screens/ClubProfile';
import { callClubPortal } from '../services/clubPortal';
import { loadClubProfile } from '../services/clubProfile';
import type { ClubPortalView } from '@campus/shared/src/clubPortal';
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../hooks/useReducedMotion', () => ({ useReducedMotion: () => false }));
jest.mock('../services/clubExport', () => ({ shareClubCsv: jest.fn() }));
jest.mock('../services/clubPortal', () => ({ callClubPortal: jest.fn() }));
jest.mock('../services/clubProfile', () => ({ loadClubProfile: jest.fn() }));
jest.mock('../services/clubSummary', () => ({
  ...jest.requireActual('../services/clubSummary'),
  clubSummaryEnabled: () => true,
}));
jest.mock('../screens/ClubCheckIn', () => ({
  ClubCheckIn: ({ acceptingCheckIns }: any) => {
    const { Text } = require('react-native');
    return <Text>{acceptingCheckIns ? '測試簽到開放' : '測試佇列管理'}</Text>;
  },
}));
jest.mock('../firebase', () => ({ getFunctionsInstance: jest.fn() }));
jest.mock('firebase/functions', () => ({ httpsCallable: jest.fn() }));
jest.mock('../ui/components', () => {
  const { View, Text, Pressable } = require('react-native');
  return {
    Card: ({ children }: any) => <View>{children}</View>,
    Button: ({ text, onPress, disabled }: any) => (
      <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled}>
        <Text>{text}</Text>
      </Pressable>
    ),
  };
});
const profile: ClubPortalView = {
  success: true,
  office: false,
  club: {
    id: 'club',
    name: '攝影社',
    description: '週三社課',
    category: '學藝',
    meetingTime: '週三',
    recruiting: true,
    approval: 'approved',
    joinPolicy: 'open',
    memberCount: 3,
    instagram: '',
    line: '',
  },
  role: 'visitor',
  status: 'none',
  events: [],
  announcements: [],
};
beforeEach(() => {
  jest.resetAllMocks();
  // resetAllMocks also clears react-native's AccessibilityInfo preset mocks used by useReducedMotion.
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
  jest.mocked(AccessibilityInfo.addEventListener).mockReturnValue({ remove: jest.fn() } as any);
  jest.mocked(callClubPortal).mockResolvedValue(profile);
});

test.each(['success', 'failure'])('儲存途中禁止返回，保留延遲結果：%s', async (outcome) => {
  const officerView = {
    ...profile,
    role: 'admin',
    status: 'active',
    club: { ...profile.club!, meetingTime: '', description: '' },
  };
  const savedProfile = {
    name: '攝影社',
    role: 'admin',
    memberCount: 3,
    announcements: [],
    meetingTime: '週三 18:00',
    description: '更新後的介紹',
  };
  jest.mocked(loadClubProfile).mockResolvedValue({
    ...savedProfile,
    meetingTime: '',
    description: '',
  });
  jest.mocked(callClubPortal).mockResolvedValue(officerView);
  render(<ClubProfileScreen uid="one" schoolId="pu" groupId="club" />);
  fireEvent.press(await screen.findByText('填寫社團介紹'));
  fireEvent.press(await screen.findByText('填寫社團介紹'));
  fireEvent.changeText(screen.getByLabelText('介紹'), savedProfile.description);
  fireEvent.changeText(screen.getByLabelText('社課時間'), savedProfile.meetingTime);

  let finish!: (value: ClubPortalView) => void;
  let fail!: (error: Error) => void;
  jest.mocked(callClubPortal).mockReturnValueOnce(
    new Promise((resolve, reject) => {
      finish = resolve;
      fail = reject;
    }),
  );
  fireEvent.press(screen.getByText('儲存社團資料'));
  expect(callClubPortal).toHaveBeenLastCalledWith(
    'one',
    'pu',
    expect.objectContaining({
      action: 'profile',
      groupId: 'club',
      description: savedProfile.description,
      meetingTime: savedProfile.meetingTime,
    }),
  );
  expect(screen.getByText('回社團介紹')).toBeDisabled();
  fireEvent.press(screen.getByText('回社團介紹'));
  expect(loadClubProfile).toHaveBeenCalledTimes(1);
  expect(screen.getByText('編輯社團介紹')).toBeTruthy();

  if (outcome === 'failure') {
    await act(async () => fail(new Error('儲存失敗，請重試')));
    expect(screen.getByText('儲存失敗，請重試')).toBeTruthy();
    expect(screen.getByLabelText('介紹')).toHaveProp('value', savedProfile.description);
    expect(screen.getByText('回社團介紹')).toBeEnabled();
    expect(loadClubProfile).toHaveBeenCalledTimes(1);
    jest.mocked(callClubPortal).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    fireEvent.press(screen.getByText('儲存社團資料'));
    expect(screen.getByText('回社團介紹')).toBeDisabled();
  }

  let finishRead!: (value: ClubPortalView) => void;
  jest.mocked(callClubPortal).mockReturnValueOnce(
    new Promise((resolve) => {
      finishRead = resolve;
    }),
  );
  await act(async () => finish(officerView));
  expect(callClubPortal).toHaveBeenLastCalledWith('one', 'pu', { action: 'read', groupId: 'club' });
  expect(screen.getByText('回社團介紹')).toBeDisabled();
  fireEvent.press(screen.getByText('回社團介紹'));
  expect(loadClubProfile).toHaveBeenCalledTimes(1);
  await act(async () =>
    finishRead({ ...officerView, club: { ...officerView.club, ...savedProfile } }),
  );
  expect(screen.getByText('社團操作已收到回覆')).toBeTruthy();
  expect(screen.queryByText('已由伺服器確認')).toBeNull();
  expect(screen.getByText('回社團介紹')).toBeEnabled();
  jest.mocked(loadClubProfile).mockResolvedValue(savedProfile);
  fireEvent.press(screen.getByText('回社團介紹'));
  await screen.findByText(savedProfile.description);
  expect(screen.getByText(/週三 18:00/)).toBeTruthy();
  expect(screen.queryByText('填寫社團介紹')).toBeNull();
  expect(screen.queryByText('填寫社課時間')).toBeNull();
  expect(loadClubProfile).toHaveBeenCalledTimes(2);
});
test('開放入社一鍵送出，確認後才顯示已加入', async () => {
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  await screen.findByText('加入');
  jest.mocked(callClubPortal).mockResolvedValue({ ...profile, status: 'active', role: 'member' });
  fireEvent.press(screen.getByText('加入'));
  await screen.findByText('已加入');
  expect(callClubPortal).toHaveBeenCalledWith('one', 'pu', { action: 'join', groupId: 'club' });
});
test('審核申請顯示等待回覆；學生不顯示管理', async () => {
  jest
    .mocked(callClubPortal)
    .mockResolvedValue({ ...profile, club: { ...profile.club!, joinPolicy: 'review' } });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  await screen.findByText('申請加入');
  jest.mocked(callClubPortal).mockResolvedValue({ ...profile, status: 'pending' });
  fireEvent.press(screen.getByText('申請加入'));
  await waitFor(() => expect(screen.getAllByText('已送出申請，等幹部回覆')).toHaveLength(1));
  expect(screen.queryByText('管理')).toBeNull();
});
test('待審中的入社申請可由學生自行取消', async () => {
  jest.mocked(callClubPortal).mockResolvedValue({
    ...profile,
    club: { ...profile.club!, joinPolicy: 'review' },
    status: 'pending',
  });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  await screen.findByText('已送出申請，等幹部回覆');
  fireEvent.press(screen.getByText('取消入社申請'));
  expect(callClubPortal).not.toHaveBeenCalledWith('one', 'pu', {
    action: 'cancelJoin',
    groupId: 'club',
  });
  fireEvent.press(screen.getByText('確認取消入社申請'));
  await waitFor(() =>
    expect(callClubPortal).toHaveBeenCalledWith('one', 'pu', {
      action: 'cancelJoin',
      groupId: 'club',
    }),
  );
});
test('手機幹部可審核社員及新增活動公告', async () => {
  jest.mocked(callClubPortal).mockResolvedValue({
    ...profile,
    status: 'active',
    role: 'admin',
    requests: [{ id: 'applicant', name: '申請人' }],
  });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  fireEvent.press(await screen.findByText('管理'));
  expect(screen.getByText('新增活動')).toBeTruthy();
  expect(screen.getByLabelText('公告內容')).toBeTruthy();
  expect(screen.getByText('待審入社申請')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: '審核申請：申請人' }));
  expect(screen.getByText('入社申請詳情')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: '通過申請' }));
  expect(screen.getByText('通過入社申請')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: '確認通過' }));
  await waitFor(() =>
    expect(callClubPortal).toHaveBeenCalledWith('one', 'pu', {
      groupId: 'club',
      action: 'review',
      targetUid: 'applicant',
      decision: 'approved',
    }),
  );
  expect((await screen.findAllByText('入社申請已通過')).length).toBeGreaterThan(0);
});
test('切換帳號丟棄舊回應', async () => {
  let finish!: (value: ClubPortalView) => void;
  jest.mocked(callClubPortal).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const view = render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  view.rerender(<ClubProfile uid="two" schoolId="pu" groupId="club" />);
  await screen.findByText('週三社課');
  await act(async () => finish({ ...profile, club: { ...profile.club!, name: '舊社團' } }));
  expect(screen.queryByText('舊社團')).toBeNull();
});

test('分頁載入更多社員會保留先前名冊，失敗可重試', async () => {
  const first = { id: 'one', name: '第一位社員', role: 'member', phone: '', duesPaid: false };
  jest.mocked(callClubPortal).mockResolvedValue({
    ...profile,
    role: 'admin',
    status: 'active',
    members: [first],
    memberCursor: 'one',
  });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  await screen.findByText('載入更多社員');
  fireEvent.press(screen.getByText('管理'));
  jest.mocked(callClubPortal).mockRejectedValueOnce(new Error('暫時無法讀取'));
  fireEvent.press(screen.getByText('載入更多社員'));
  await screen.findByText('暫時無法讀取');
  jest.mocked(callClubPortal).mockResolvedValue({
    ...profile,
    members: [{ ...first, id: 'two', name: '第二位社員' }],
  });
  fireEvent.press(screen.getByText('載入更多社員'));
  await screen.findByText(/第二位社員/);
  expect(screen.getByText(/第一位社員/)).toBeTruthy();
  expect(callClubPortal).toHaveBeenLastCalledWith('one', 'pu', {
    action: 'read',
    groupId: 'club',
    memberCursor: 'one',
  });
  expect(screen.queryByText('載入更多社員')).toBeNull();
});

test('一般社員載入超過三場活動後保留全部活動並可報名第五場', async () => {
  const event: NonNullable<ClubPortalView['events']>[number] = {
    id: 'first',
    title: '第一場活動',
    location: '教室',
    startsAt: Date.now() + 100000,
    endsAt: Date.now() + 200000,
    capacity: 10,
    registrationDeadline: Date.now() + 90000,
    cancellationDeadline: 3000,
    visibility: 'public',
    registered: 0,
    checkedIn: 0,
    mine: false,
    myCheckIn: false,
  };
  const events = Array.from({ length: 5 }, (_, index) => ({
    ...event,
    id: `event-${index + 1}`,
    title: `第${index + 1}場活動`,
  }));
  const memberProfile = { ...profile, role: 'member', status: 'active' };
  jest.mocked(callClubPortal).mockResolvedValue({
    ...memberProfile,
    events: events.slice(0, 3),
    eventCursor: 'event-3',
  });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  await screen.findByText('載入更多活動');
  jest.mocked(callClubPortal).mockResolvedValue({
    ...memberProfile,
    events: events.slice(3),
  });
  fireEvent.press(screen.getByText('載入更多活動'));
  await screen.findByText(/第5場活動/);
  for (const row of events) {
    expect(screen.getByText(new RegExp(row.title))).toBeTruthy();
  }
  expect(screen.queryByText('載入更多活動')).toBeNull();
  expect(callClubPortal).toHaveBeenLastCalledWith('one', 'pu', {
    action: 'read',
    groupId: 'club',
    eventCursor: 'event-3',
  });
  fireEvent.press(screen.getAllByText('報名')[4]);
  await waitFor(() =>
    expect(callClubPortal).toHaveBeenLastCalledWith('one', 'pu', {
      action: 'register',
      groupId: 'club',
      eventId: 'event-5',
    }),
  );
});

test('待審申請分頁保留已載入名單，失敗可重試', async () => {
  jest.mocked(callClubPortal).mockResolvedValue({
    ...profile,
    role: 'admin',
    status: 'active',
    requests: [{ id: 'first', name: '第一位申請者' }],
    requestCursor: 'first',
  });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  fireEvent.press(await screen.findByText('管理'));
  await screen.findByText('第一位申請者');
  jest.mocked(callClubPortal).mockRejectedValueOnce(new Error('請重試'));
  fireEvent.press(screen.getByText('載入更多待審申請'));
  await screen.findByText('請重試');
  expect(screen.getByText('第一位申請者')).toBeTruthy();
  jest.mocked(callClubPortal).mockResolvedValueOnce({
    ...profile,
    requests: [{ id: 'second', name: '第二位申請者' }],
  });
  fireEvent.press(screen.getByText('載入更多待審申請'));
  await screen.findByText('第二位申請者');
  expect(screen.getByText('第一位申請者')).toBeTruthy();
  expect(callClubPortal).toHaveBeenLastCalledWith('one', 'pu', {
    action: 'read',
    groupId: 'club',
    requestCursor: 'first',
  });
  await waitFor(() => expect(screen.queryByText('載入更多待審申請')).toBeNull());
});

test('報名名單續載失敗保留原名單與游標，重試後合併同場活動', async () => {
  const event = {
    id: 'event',
    title: '社課',
    location: '教室',
    startsAt: 1,
    endsAt: 9999999999999,
    capacity: 200,
    registrationDeadline: 1,
    cancellationDeadline: 1,
    visibility: 'public',
    registered: 101,
    checkedIn: 0,
    mine: false,
    myCheckIn: false,
    registrations: [{ uid: 'first', name: '第一位', checkedInAt: null }],
    registrationCursor: 'first',
  };
  jest
    .mocked(callClubPortal)
    .mockResolvedValueOnce({ ...profile, role: 'admin', status: 'active', events: [event] });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  fireEvent.press(await screen.findByText('管理'));
  jest.mocked(callClubPortal).mockRejectedValueOnce(new Error('連線中斷'));
  fireEvent.press(screen.getByText('載入更多報名者'));
  await screen.findByText('連線中斷');
  expect(screen.getByText('第一位')).toBeTruthy();
  jest.mocked(callClubPortal).mockResolvedValueOnce({
    ...profile,
    events: [
      {
        ...event,
        registrationCursor: undefined,
        registrations: [{ uid: 'last', name: '第一百零一位', checkedInAt: null }],
      },
    ],
  });
  fireEvent.press(screen.getByText('載入更多報名者'));
  await screen.findByText('第一百零一位');
  expect(screen.getByText('第一位')).toBeTruthy();
  expect(screen.queryByText('載入更多報名者')).toBeNull();
  expect(callClubPortal).toHaveBeenLastCalledWith('one', 'pu', {
    action: 'read',
    groupId: 'club',
    rosterEventId: 'event',
    registrationCursor: 'first',
  });
});

test('活動結束保留佇列管理；完整報名名單載入前不判定社員未報名', async () => {
  const event = {
    id: 'ended',
    title: '已結束合成活動',
    location: '測試教室',
    startsAt: 1,
    endsAt: 2,
    capacity: 200,
    registrationDeadline: 1,
    cancellationDeadline: 1,
    visibility: 'public',
    registered: 101,
    checkedIn: 0,
    mine: false,
    myCheckIn: false,
    registrations: [{ uid: 'first', name: '首位', checkedInAt: null }],
    registrationCursor: 'first',
  };
  jest.mocked(callClubPortal).mockResolvedValueOnce({
    ...profile,
    role: 'admin',
    status: 'active',
    events: [event],
    members: [
      { id: 'later', name: '後頁社員', role: 'member', phone: '', duesPaid: false },
      { id: 'absent', name: '未報名社員', role: 'member', phone: '', duesPaid: false },
    ],
  });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  fireEvent.press(await screen.findByText('管理'));
  expect(screen.getByText('測試佇列管理')).toBeTruthy();
  expect(screen.queryByText(/這位不在報名名單/)).toBeNull();
  expect(screen.queryByText('仍然簽到')).toBeNull();
  jest.mocked(callClubPortal).mockRejectedValueOnce(new Error('測試分頁失敗'));
  fireEvent.press(screen.getByText('載入更多報名者'));
  await screen.findByText('測試分頁失敗');
  expect(screen.queryByText(/這位不在報名名單/)).toBeNull();
  jest.mocked(callClubPortal).mockResolvedValueOnce({
    ...profile,
    events: [
      {
        ...event,
        registrationCursor: undefined,
        registrations: [{ uid: 'later', name: '後頁報名者', checkedInAt: null }],
      },
    ],
  });
  fireEvent.press(screen.getByText('載入更多報名者'));
  await screen.findByText(/未報名社員 · 這位不在報名名單/);
  expect(screen.queryByText(/後頁社員 · 這位不在報名名單/)).toBeNull();
});

test('官方幹部與名冊統一顯示社長', async () => {
  jest.mocked(callClubPortal).mockResolvedValue({
    ...profile,
    role: 'owner',
    status: 'active',
    members: [{ id: 'one', name: '王同學', role: 'owner', phone: '', duesPaid: false }],
    officialOfficers: [{ id: 'one', role: 'owner', status: 'confirmed' }],
  });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  fireEvent.press(await screen.findByText('管理'));
  expect(screen.getByText(/王同學 · 社長 · 電話/)).toBeTruthy();
  expect(screen.getByText(/王同學 · 社長 · 課外組已確認/)).toBeTruthy();
  expect(screen.queryByText(/會長/)).toBeNull();
});

test('手機退出社團需再次確認', async () => {
  jest.mocked(callClubPortal).mockResolvedValue({ ...profile, role: 'member', status: 'active' });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  fireEvent.press(await screen.findByText('⋯ 退出社團'));
  expect(callClubPortal).not.toHaveBeenCalledWith('one', 'pu', {
    action: 'leave',
    groupId: 'club',
  });
  fireEvent.press(screen.getByText('確認退出社團'));
  await waitFor(() =>
    expect(callClubPortal).toHaveBeenCalledWith('one', 'pu', { action: 'leave', groupId: 'club' }),
  );
});

test.each(['none', 'past', 'mixed'])('活動篩選後提供空態與已載入的過往活動：%s', async (kind) => {
  const now = Date.now();
  const past = {
    id: 'past',
    title: '過往社課',
    location: '教室',
    startsAt: now - 20000,
    endsAt: now - 10000,
    capacity: 10,
    registrationDeadline: now - 30000,
    cancellationDeadline: now - 30000,
    visibility: 'public',
    registered: 0,
    checkedIn: 0,
    mine: false,
    myCheckIn: false,
  };
  jest.mocked(callClubPortal).mockResolvedValue({
    ...profile,
    events:
      kind === 'none'
        ? []
        : kind === 'past'
          ? [past]
          : [
              past,
              {
                ...past,
                id: 'next',
                title: '下次社課',
                startsAt: now + 100000,
                endsAt: now + 200000,
              },
            ],
  });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  await screen.findByText('近期活動');
  expect(!!screen.queryByText('目前沒有即將舉行的活動')).toBe(kind !== 'mixed');
  expect(screen.queryByText(/過往社課/)).toBeNull();
  if (kind === 'none') {
    expect(screen.queryByText('查看過往活動')).toBeNull();
  } else {
    fireEvent.press(screen.getByText('查看過往活動'));
    expect(screen.getByText(/過往社課/)).toBeTruthy();
    fireEvent.press(screen.getByText('只看近期活動'));
    expect(screen.queryByText(/過往社課/)).toBeNull();
  }
  expect(callClubPortal).toHaveBeenCalledTimes(1);
});

describe.each(['owner', 'admin', 'member', 'visitor'])(
  '缺漏資料只向本社幹部提供既有編輯入口：%s',
  (role) => {
    test.each([
      ['社課時間未提供', '  '],
      ['  ', ''],
      [' 未提供 ', ' 未提供 '],
      [' 社團尚未提供介紹 ', ' 社團尚未提供介紹 '],
      [' 社團尚未提供介紹。 ', ' 社團尚未提供介紹。 '],
    ])('缺漏值：%s / %s', async (meetingTime, description) => {
      jest.mocked(callClubPortal).mockResolvedValue({
        ...profile,
        role,
        status: 'active',
        office: role === 'visitor',
        club: { ...profile.club!, meetingTime, description },
      });
      render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
      await screen.findByText('社團介紹待補齊');
      expect(screen.getByText(/社課時間未提供/)).toBeTruthy();
      if (role === 'owner' || role === 'admin') {
        fireEvent.press(screen.getByText('填寫社課時間'));
        expect(screen.getByText('編輯社團介紹')).toBeTruthy();
        expect(screen.getByLabelText('社課時間')).toHaveProp('value', '');
        expect(screen.getByLabelText('介紹')).toHaveProp('value', '');
        fireEvent.press(screen.getByText('管理'));
        fireEvent.press(screen.getByText('填寫社團介紹'));
        expect(screen.getByText('編輯社團介紹')).toBeTruthy();
      } else {
        expect(screen.queryByText('填寫社課時間')).toBeNull();
        expect(screen.queryByText('填寫社團介紹')).toBeNull();
      }
      expect(callClubPortal).toHaveBeenCalledTimes(1);
    });
  },
);

test.each(['未提供', '社課時間未提供', '社團尚未提供介紹', '社團尚未提供介紹。'])(
  '包含佔位片語的完整句子仍保留內容：%s',
  async (phrase) => {
    const content = `原資料註記「${phrase}」，本學期每週三舉行社課。`;
    jest.mocked(callClubPortal).mockResolvedValue({
      ...profile,
      role: 'admin',
      status: 'active',
      club: { ...profile.club!, meetingTime: ` ${content} `, description: ` ${content} ` },
    });
    render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
    await screen.findByText(content);
    expect(screen.getAllByText(content, { exact: false })).toHaveLength(2);
    expect(screen.queryByText('填寫社課時間')).toBeNull();
    expect(screen.queryByText('填寫社團介紹')).toBeNull();
    expect(screen.queryByText('社團介紹待補齊')).toBeNull();
    fireEvent.press(screen.getByText('管理'));
    for (const label of ['社課時間', '介紹']) {
      expect(screen.getByLabelText(label)).toHaveProp('value', content);
    }
    expect(callClubPortal).toHaveBeenCalledTimes(1);
  },
);

// The announcement and event composers have their own 確認內容 buttons; target the membership review's.
function reviewConfirmButton() {
  const insideComposer = (node: { parent: any; props: any } | null): boolean =>
    !!node &&
    (['club-announcement-edit', 'club-event-composer'].includes(node.props?.testID) ||
      insideComposer(node.parent));
  const buttons = screen
    .getAllByRole('button', { name: '確認內容' })
    .filter((button) => !insideComposer(button));
  expect(buttons).toHaveLength(1);
  return buttons[0];
}

test('幹部不通過申請失敗後可保留理由重試，成功後更新待審名單', async () => {
  const officerView = {
    ...profile,
    role: 'admin',
    status: 'active',
    requests: [{ id: 'applicant', name: '申請人' }],
  };
  jest.mocked(callClubPortal).mockResolvedValue(officerView);
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  await screen.findByText('管理');
  fireEvent.press(screen.getByText('管理'));
  fireEvent.press(screen.getByRole('button', { name: '審核申請：申請人' }));
  fireEvent.press(screen.getByRole('button', { name: '不通過' }));
  fireEvent.changeText(screen.getByLabelText('不通過理由：申請人'), '請補充資料');
  fireEvent.press(reviewConfirmButton());
  expect(screen.getByText('確認不通過入社申請')).toBeTruthy();
  jest.mocked(callClubPortal).mockRejectedValueOnce(new Error('連線中斷，請重試'));
  fireEvent.press(screen.getByRole('checkbox', { name: '我已核對內容' }));
  fireEvent.press(screen.getByRole('button', { name: '確認不通過' }));
  await screen.findByText('不通過入社申請未完成');
  expect(screen.queryByText('入社申請未通過')).toBeNull();
  // 伺服器或連線回報的原因要留在未完成畫面上。
  expect(screen.getByText('連線中斷，請重試')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: '返回修改' }));
  expect(screen.getByLabelText('不通過理由：申請人')).toHaveProp('value', '請補充資料');
  jest.mocked(callClubPortal).mockResolvedValue({ ...officerView, requests: [] });
  fireEvent.press(reviewConfirmButton());
  fireEvent.press(screen.getByRole('checkbox', { name: '我已核對內容' }));
  fireEvent.press(screen.getByRole('button', { name: '確認不通過' }));
  expect((await screen.findAllByText('入社申請未通過')).length).toBeGreaterThan(0);
  fireEvent.press(screen.getByRole('button', { name: '返回工作台' }));
  await screen.findByText('目前沒有待審入社申請');
  expect(callClubPortal).toHaveBeenCalledWith('one', 'pu', {
    action: 'review',
    groupId: 'club',
    targetUid: 'applicant',
    decision: 'declined',
    reason: '請補充資料',
  });
});

test('學生申請失敗可重試，未通過後也能重新申請', async () => {
  jest.mocked(callClubPortal).mockResolvedValue({
    ...profile,
    status: 'declined',
    reason: '請補充資料',
    club: { ...profile.club!, joinPolicy: 'review' },
  });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  await screen.findByText('申請未通過：請補充資料');
  jest.mocked(callClubPortal).mockRejectedValueOnce(new Error('連線中斷，請重試'));
  fireEvent.press(screen.getByText('申請加入'));
  await screen.findByText('連線中斷，請重試');
  jest.mocked(callClubPortal).mockResolvedValue({ ...profile, status: 'pending' });
  fireEvent.press(screen.getByText('申請加入'));
  await screen.findByText('已送出申請，等幹部回覆');
  expect(callClubPortal).toHaveBeenCalledWith('one', 'pu', { action: 'join', groupId: 'club' });
});

test('幹部操作被拒時關閉管理並顯示尚未取得幹部管理權', async () => {
  const officerView = {
    ...profile,
    status: 'active' as const,
    role: 'admin' as const,
    requests: [{ id: 'applicant', name: '申請人' }],
  };
  jest.mocked(callClubPortal).mockResolvedValue(officerView);
  const onBack = jest.fn();
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" onBack={onBack} />);
  fireEvent.press(await screen.findByText('管理'));
  jest
    .mocked(callClubPortal)
    .mockRejectedValueOnce(Object.assign(new Error('沒有權限'), { code: 'PERMISSION_DENIED' }));
  fireEvent.press(screen.getByRole('button', { name: '審核申請：申請人' }));
  fireEvent.press(screen.getByRole('button', { name: '通過申請' }));
  fireEvent.press(screen.getByRole('button', { name: '確認通過' }));
  expect(await screen.findByText('尚未取得幹部管理權')).toBeTruthy();
  expect(screen.queryByText('新增活動')).toBeNull();
  expect(screen.queryByText('沒有權限')).toBeNull();
  fireEvent.press(screen.getByText('返回工作台'));
  expect(onBack).toHaveBeenCalled();
  jest.mocked(callClubPortal).mockResolvedValue({ ...officerView, role: 'member' });
  fireEvent.press(screen.getByText('重新確認權限'));
  await waitFor(() => expect(screen.queryByText('尚未取得幹部管理權')).toBeNull());
});

test('a confirmed write whose refresh fails says the write landed and offers a refresh (R956)', async () => {
  const officerView = {
    ...profile,
    role: 'admin',
    status: 'active',
    club: { ...profile.club!, meetingTime: '', description: '' },
  };
  jest.mocked(loadClubProfile).mockResolvedValue({
    name: '攝影社',
    role: 'admin',
    memberCount: 3,
    announcements: [],
    meetingTime: '',
    description: '',
  });
  jest.mocked(callClubPortal).mockResolvedValue(officerView);
  render(<ClubProfileScreen uid="one" schoolId="pu" groupId="club" />);
  fireEvent.press(await screen.findByText('填寫社團介紹'));
  fireEvent.press(await screen.findByText('填寫社團介紹'));
  fireEvent.changeText(screen.getByLabelText('介紹'), '新的介紹');
  jest
    .mocked(callClubPortal)
    .mockResolvedValueOnce(officerView)
    .mockRejectedValueOnce(new Error('讀取失敗'));
  fireEvent.press(screen.getByText('儲存社團資料'));
  expect(await screen.findByText('社團操作已收到回覆')).toBeTruthy();
  expect(screen.getByText('先更新社團資料，無須再次建立相同公告或活動。')).toBeTruthy();
  // The write itself is not reported as failed.
  expect(screen.queryByText('讀取失敗')).toBeNull();
  jest.mocked(callClubPortal).mockResolvedValueOnce(officerView);
  fireEvent.press(screen.getByRole('button', { name: '更新社團資料' }));
  await waitFor(() => expect(screen.queryByText('社團操作已收到回覆')).toBeNull());
});

describe('更新社費紀錄（R539–R541）', () => {
  const member = { id: 'm1', name: '林同學', role: 'member', phone: '', duesPaid: false };
  const officerView = { ...profile, role: 'admin', status: 'active', members: [member] };
  beforeEach(() => {
    // resetAllMocks clears the jest-setup AccessibilityInfo stub the kit's reduced-motion hook reads.
    const { AccessibilityInfo } = require('react-native');
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  });

  test('伺服器回覆並重讀後才顯示已更新', async () => {
    let saved = false;
    jest.mocked(callClubPortal).mockImplementation(async (_u: string, _s: string, input: any) => {
      if (input.action === 'dues') saved = true;
      return saved ? { ...officerView, members: [{ ...member, duesPaid: true }] } : officerView;
    });
    render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
    fireEvent.press(await screen.findByText('管理'));
    fireEvent.press(screen.getByText('更新社費紀錄'));
    fireEvent.press(screen.getByTestId('club-dues-switch'));
    await act(async () => fireEvent.press(screen.getByText('儲存社費狀態')));
    expect(callClubPortal).toHaveBeenCalledWith('one', 'pu', {
      action: 'dues',
      groupId: 'club',
      targetUid: 'm1',
      duesPaid: true,
    });
    expect(await screen.findByTestId('club-dues-done')).toBeTruthy();
  });

  test('寫入失敗時顯示未完成並保留填寫值', async () => {
    jest.mocked(callClubPortal).mockImplementation(async (_u: string, _s: string, input: any) => {
      if (input.action === 'dues') throw new Error('offline');
      return officerView;
    });
    render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
    fireEvent.press(await screen.findByText('管理'));
    fireEvent.press(screen.getByText('更新社費紀錄'));
    fireEvent.press(screen.getByTestId('club-dues-switch'));
    await act(async () => fireEvent.press(screen.getByText('儲存社費狀態')));
    expect(await screen.findByText('更新社費紀錄未完成')).toBeTruthy();
    expect(screen.getByTestId('club-dues-switch').props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.queryByText('社費紀錄已更新')).toBeNull();
  });
});

describe('社團官方資料與幹部的確認流程（手機）', () => {
  const officeView = () =>
    ({
      ...profile,
      office: true,
      role: 'visitor',
      status: 'none',
      members: [{ id: 'two', name: '王同學', role: 'owner', phone: '', duesPaid: false }],
      officialOfficers: [{ id: 'two', role: 'owner', status: 'pending' }],
    }) as ClubPortalView;

  test('官方資料先核對內容，勾選後才可送出，伺服器確認後顯示已更新', async () => {
    jest.mocked(callClubPortal).mockResolvedValue(officeView());
    render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
    fireEvent.press(await screen.findByText('確認內容'));
    expect(screen.getByText('核對社團官方資料')).toBeTruthy();
    fireEvent.press(screen.getByText('確認官方資料'));
    expect(callClubPortal).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByRole('checkbox', { name: '我已核對內容' }));
    fireEvent.press(screen.getByText('確認官方資料'));
    expect(await screen.findAllByText('社團官方資料已更新')).not.toHaveLength(0);
    expect(callClubPortal).toHaveBeenCalledWith(
      'one',
      'pu',
      expect.objectContaining({ action: 'official', status: 'approved' }),
    );
  });

  test('確認官方幹部失敗時顯示未完成，不顯示成功', async () => {
    jest.mocked(callClubPortal).mockResolvedValue(officeView());
    render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
    fireEvent.press(await screen.findByText('確認官方幹部'));
    fireEvent.press(screen.getByRole('checkbox', { name: '我已核對內容' }));
    jest.mocked(callClubPortal).mockRejectedValueOnce(new Error('伺服器尚未確認，請重試'));
    fireEvent.press(screen.getByText('確認官方幹部'));
    expect(await screen.findByText('確認官方幹部未完成')).toBeTruthy();
    expect(screen.getByText('資料未確認儲存，已保留本次填寫內容。')).toBeTruthy();
    expect(screen.queryByText('官方幹部身分已確認')).toBeNull();
  });

  test('課外組入口沒有本校授權時顯示權限狀態', async () => {
    jest
      .mocked(callClubPortal)
      .mockResolvedValueOnce({ success: true, office: true, clubs: [] } as ClubPortalView)
      .mockRejectedValueOnce(Object.assign(new Error('no'), { code: 'PERMISSION_DENIED' }));
    render(<ClubProfile uid="one" schoolId="pu" />);
    fireEvent.press(await screen.findByText('課外組／平台維運（依本校授權）'));
    expect(await screen.findByText('沒有這所學校的核可權限')).toBeTruthy();
    expect(screen.queryByText('社團服務暫時無法使用，請稍後重試。')).toBeNull();
  });
});

test('匯出前先提示名冊仍有下一頁，確認後才交給分享 (R562–R565)', async () => {
  const { shareClubCsv } = jest.requireMock('../services/clubExport');
  const owner: ClubPortalView = {
    ...profile,
    role: 'owner',
    status: 'active',
    members: [{ id: 'one', name: '王同學', role: 'owner', phone: '', duesPaid: false }],
    memberCursor: 'next',
  };
  jest.mocked(callClubPortal).mockResolvedValue(owner);
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  fireEvent.press(await screen.findByText('管理'));
  fireEvent.press(screen.getByText('匯出社團名冊與活動'));
  expect(screen.getByText('名冊仍有資料尚未載入')).toBeTruthy();
  expect(screen.getByText('還有下一頁')).toBeTruthy();
  fireEvent.press(screen.getByText('只匯出目前資料'));
  const exportButton = screen.getByRole('button', { name: '匯出 CSV' });
  expect(exportButton).toBeDisabled();
  fireEvent.press(screen.getByRole('checkbox', { name: '已確認匯出範圍與使用權限' }));
  jest.mocked(shareClubCsv).mockRejectedValueOnce(new Error('io'));
  await act(async () => fireEvent.press(screen.getByRole('button', { name: '匯出 CSV' })));
  expect(screen.getByText('匯出社團名冊與活動未完成')).toBeTruthy();
  expect(screen.queryByText('社團 CSV 已準備完成')).toBeNull();
  jest.mocked(shareClubCsv).mockResolvedValueOnce(undefined);
  await act(async () => fireEvent.press(screen.getByText('重試匯出')));
  expect(screen.getByText('社團 CSV 已準備完成')).toBeTruthy();
  expect(shareClubCsv).toHaveBeenCalledTimes(2);
});
