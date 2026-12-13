import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ClubPortal as ClubProfile } from './ClubPortal';
import { callClubPortal } from './clubPortalService';
import { leaveMemberGroup } from './groupService';
import type { ClubPortalView } from '@campus/shared/src/clubPortal';
vi.mock('./clubPortalService', () => ({ callClubPortal: vi.fn() }));
vi.mock('./groupService', () => ({ leaveMemberGroup: vi.fn() }));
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
  vi.resetAllMocks();
  vi.mocked(callClubPortal).mockResolvedValue(profile);
});
test('找社團清單可用連結進入明細，搜尋無結果時顯示空態', async () => {
  vi.mocked(callClubPortal).mockResolvedValue({
    success: true,
    office: false,
    clubs: [
      {
        id: 'club-a',
        name: '攝影社',
        category: '學藝',
        meetingTime: '',
        recruiting: false,
        approval: 'approved',
        joinPolicy: 'open',
      },
    ],
  });
  render(<ClubProfile uid="one" schoolId="pu" />);
  await screen.findByRole('link', { name: '查看社團：攝影社' });
  expect(screen.getByRole('link', { name: '查看社團：攝影社' }).getAttribute('href')).toBe(
    '/clubs/club-a?schoolId=pu&tab=discover',
  );
  fireEvent.change(screen.getByLabelText('搜尋學校社團'), { target: { value: '不存在' } });
  expect(screen.getByText('找不到符合的學校社團')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '清除搜尋' }));
  expect((screen.getByLabelText('搜尋學校社團') as HTMLInputElement).value).toBe('');
  expect(screen.getByRole('link', { name: '查看社團：攝影社' })).toBeTruthy();
});

test('開放社團一鍵加入，伺服器確認後才呈現已加入', async () => {
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  await screen.findByRole('heading', { name: '攝影社' });
  vi.mocked(callClubPortal).mockResolvedValue({ ...profile, status: 'active', role: 'member' });
  fireEvent.click(screen.getByRole('button', { name: '加入' }));
  await screen.findByRole('button', { name: '已加入' });
  expect(callClubPortal).toHaveBeenCalledWith('one', 'pu', { action: 'join', groupId: 'club' });
});
test('需審核社團送出後顯示鎖定文案，未核可不冒充正式社團', async () => {
  vi.mocked(callClubPortal).mockResolvedValue({
    ...profile,
    club: { ...profile.club!, joinPolicy: 'review' },
  });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  await screen.findByText('申請加入');
  vi.mocked(callClubPortal).mockResolvedValue({ ...profile, status: 'pending' });
  fireEvent.click(screen.getByRole('button', { name: '申請加入' }));
  await waitFor(() => expect(screen.getAllByText('已送出申請，等幹部回覆')).toHaveLength(1));
});
test('待審中的入社申請可由學生自行取消', async () => {
  vi.mocked(callClubPortal).mockResolvedValue({
    ...profile,
    club: { ...profile.club!, joinPolicy: 'review' },
    status: 'pending',
  });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  await screen.findByText('已送出申請，等幹部回覆');
  fireEvent.click(screen.getByRole('button', { name: '取消入社申請' }));
  expect(callClubPortal).not.toHaveBeenCalledWith('one', 'pu', {
    action: 'cancelJoin',
    groupId: 'club',
  });
  fireEvent.click(screen.getByRole('button', { name: '確認取消入社申請' }));
  await waitFor(() =>
    expect(callClubPortal).toHaveBeenCalledWith('one', 'pu', {
      action: 'cancelJoin',
      groupId: 'club',
    }),
  );
});
test('幹部可審核、編輯、建立活動；學生看不到管理與電話', async () => {
  vi.mocked(callClubPortal).mockResolvedValue({
    ...profile,
    role: 'admin',
    status: 'active',
    requests: [{ id: 'applicant', name: '申請人' }],
    members: [{ id: 'one', name: '社員', role: 'member', phone: '', duesPaid: false }],
  });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  fireEvent.click(await screen.findByRole('button', { name: '管理' }));
  expect(screen.getByText('編輯社團介紹')).toBeTruthy();
  expect(screen.getByRole('heading', { name: '新增活動' })).toBeTruthy();
  expect(screen.getByText(/電話 未提供/)).toBeTruthy();
  expect(screen.getByText(/社員 · 電話 未提供/)).toBeTruthy();
  expect(screen.getByRole('heading', { name: '待審入社申請' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /申請人/ }));
  expect(screen.getByRole('heading', { name: '入社申請詳情' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '通過申請' }));
  expect(screen.getByRole('heading', { name: '通過入社申請' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '確認通過' }));
  await waitFor(() =>
    expect(callClubPortal).toHaveBeenCalledWith('one', 'pu', {
      groupId: 'club',
      action: 'review',
      targetUid: 'applicant',
      decision: 'approved',
    }),
  );
  expect(await screen.findByRole('heading', { name: '入社申請已通過' })).toBeTruthy();
});
test('退出需確認並沿用既有 API', async () => {
  vi.mocked(callClubPortal).mockResolvedValue({ ...profile, status: 'active', role: 'member' });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  await screen.findByText('已加入');
  fireEvent.click(screen.getByRole('button', { name: '退出社團' }));
  expect(leaveMemberGroup).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '確認退出社團' }));
  await waitFor(() =>
    expect(leaveMemberGroup).toHaveBeenCalledWith('one', 'pu', 'club', expect.any(Function)),
  );
});
test('切換社團或帳號忽略延遲回應；可重試錯誤', async () => {
  let finish!: (value: ClubPortalView) => void;
  vi.mocked(callClubPortal).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const view = render(<ClubProfile uid="one" schoolId="pu" groupId="old" />);
  view.rerender(<ClubProfile uid="two" schoolId="pu" groupId="new" />);
  await screen.findByText('週三社課');
  await act(async () => finish({ ...profile, club: { ...profile.club!, name: '舊社團' } }));
  expect(screen.queryByText('舊社團')).toBeNull();
  expect(screen.queryByRole('button', { name: '管理' })).toBeNull();
});

test('分頁載入更多社員會保留先前名冊，失敗可重試', async () => {
  const first = { id: 'one', name: '第一位社員', role: 'member', phone: '', duesPaid: false };
  vi.mocked(callClubPortal).mockResolvedValue({
    ...profile,
    role: 'admin',
    status: 'active',
    members: [first],
    memberCursor: 'one',
  });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  await screen.findByText('載入更多社員');
  fireEvent.click(screen.getByRole('button', { name: '管理' }));
  vi.mocked(callClubPortal).mockRejectedValueOnce(new Error('暫時無法讀取'));
  fireEvent.click(screen.getByRole('button', { name: '載入更多社員' }));
  await screen.findByText('暫時無法讀取');
  vi.mocked(callClubPortal).mockResolvedValue({
    ...profile,
    role: 'admin', status: 'active',
    members: [{ ...first, id: 'two', name: '第二位社員' }],
  });
  fireEvent.click(screen.getByRole('button', { name: '載入更多社員' }));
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
  vi.mocked(callClubPortal).mockResolvedValue({
    ...memberProfile,
    events: events.slice(0, 3),
    eventCursor: 'event-3',
  });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  await screen.findByText('載入更多活動');
  vi.mocked(callClubPortal).mockResolvedValue({
    ...memberProfile,
    events: events.slice(3),
  });
  fireEvent.click(screen.getByRole('button', { name: '載入更多活動' }));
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
  fireEvent.click(screen.getAllByRole('button', { name: /^報名$/ })[4]);
  await waitFor(() =>
    expect(callClubPortal).toHaveBeenLastCalledWith('one', 'pu', {
      action: 'register',
      groupId: 'club',
      eventId: 'event-5',
    }),
  );
});

test('待審申請分頁保留已載入名單，失敗可重試', async () => {
  vi.mocked(callClubPortal).mockResolvedValue({
    ...profile,
    role: 'admin',
    status: 'active',
    requests: [{ id: 'first', name: '第一位申請者' }],
    requestCursor: 'first',
  });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  fireEvent.click(await screen.findByRole('button', { name: '管理' }));
  await screen.findByText('第一位申請者');
  vi.mocked(callClubPortal).mockRejectedValueOnce(new Error('請重試'));
  fireEvent.click(screen.getByRole('button', { name: '載入更多待審申請' }));
  await screen.findByText('請重試');
  expect(screen.getByText('第一位申請者')).toBeTruthy();
  vi.mocked(callClubPortal).mockResolvedValueOnce({
    ...profile,
    role: 'admin', status: 'active',
    requests: [{ id: 'second', name: '第二位申請者' }],
  });
  fireEvent.click(screen.getByRole('button', { name: '載入更多待審申請' }));
  await screen.findByText('第二位申請者');
  expect(screen.getByText('第一位申請者')).toBeTruthy();
  expect(callClubPortal).toHaveBeenLastCalledWith('one', 'pu', {
    action: 'read',
    groupId: 'club',
    requestCursor: 'first',
  });
  await waitFor(() => expect(screen.queryByText('載入更多待審申請')).toBeNull());
});

test('活動報名名單獨立分頁並保留其他活動與已載入名單', async () => {
  const event: NonNullable<ClubPortalView['events']>[number] = {
    id: 'first',
    title: '第一場活動',
    location: '教室',
    startsAt: Date.now() + 100000,
    endsAt: Date.now() + 200000,
    capacity: 200,
    registrationDeadline: 4000,
    cancellationDeadline: 3000,
    visibility: 'public',
    registered: 101,
    checkedIn: 0,
    mine: false,
    myCheckIn: false,
    registrationCursor: 'first-person',
    registrations: [{ uid: 'first-person', name: '第一位參加者', checkedInAt: null }],
  };
  vi.mocked(callClubPortal).mockResolvedValue({
    ...profile,
    role: 'admin',
    status: 'active',
    events: [
      event,
      {
        ...event,
        id: 'second',
        title: '第二場活動',
        registrationCursor: undefined,
        registrations: [],
      },
    ],
    eventCursor: 'second',
  });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  fireEvent.click(await screen.findByRole('button', { name: '管理' }));
  vi.mocked(callClubPortal).mockResolvedValueOnce({
    ...profile,
    role: 'admin', status: 'active',
    events: [
      {
        ...event,
        registrationCursor: undefined,
        registrations: [{ uid: 'last-person', name: '最後一位參加者', checkedInAt: null }],
      },
    ],
  });
  fireEvent.click(screen.getByRole('button', { name: '載入更多報名名單' }));
  await screen.findByText(/最後一位參加者/);
  expect(screen.getByText(/第一位參加者/)).toBeTruthy();
  expect(screen.getByRole('heading', { name: '第二場活動' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '載入更多活動' })).toBeTruthy();
  expect(screen.queryByText('載入更多報名名單')).toBeNull();
  expect(callClubPortal).toHaveBeenLastCalledWith('one', 'pu', {
    action: 'read',
    groupId: 'club',
    rosterEventId: 'first',
    registrationCursor: 'first-person',
  });
});

vi.mock('./ClubCheckIn', () => ({
  ClubCheckIn: ({ acceptingCheckIns }: { acceptingCheckIns: boolean }) => (
    <span>{acceptingCheckIns ? '測試簽到開放' : '測試佇列管理'}</span>
  ),
}));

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
  vi.mocked(callClubPortal).mockResolvedValueOnce({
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
  fireEvent.click(await screen.findByRole('button', { name: '管理' }));
  expect(screen.getByText('測試佇列管理')).toBeTruthy();
  expect(screen.queryByText(/這位不在報名名單/)).toBeNull();
  expect(screen.queryByText('仍然簽到')).toBeNull();
  vi.mocked(callClubPortal).mockRejectedValueOnce(new Error('測試分頁失敗'));
  fireEvent.click(screen.getByRole('button', { name: '載入更多報名名單' }));
  await screen.findByText('測試分頁失敗');
  expect(screen.queryByText(/這位不在報名名單/)).toBeNull();
  vi.mocked(callClubPortal).mockResolvedValueOnce({
    ...profile,
    role: 'admin', status: 'active',
    events: [
      {
        ...event,
        registrationCursor: undefined,
        registrations: [{ uid: 'later', name: '後頁報名者', checkedInAt: null }],
      },
    ],
  });
  fireEvent.click(screen.getByRole('button', { name: '載入更多報名名單' }));
  await screen.findByText(/未報名社員 · 這位不在報名名單/);
  expect(screen.queryByText(/後頁社員 · 這位不在報名名單/)).toBeNull();
});

test('官方幹部與名冊統一顯示社長', async () => {
  vi.mocked(callClubPortal).mockResolvedValue({
    ...profile,
    role: 'owner',
    status: 'active',
    members: [{ id: 'one', name: '王同學', role: 'owner', phone: '', duesPaid: false }],
    officialOfficers: [{ id: 'one', role: 'owner', status: 'confirmed' }],
  });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  fireEvent.click(await screen.findByRole('button', { name: '管理' }));
  expect(screen.getByText(/王同學 · 社長 · 電話/)).toBeTruthy();
  expect(screen.getByText(/王同學 · 社長 · 課外組已確認/)).toBeTruthy();
  expect(screen.queryByText(/會長/)).toBeNull();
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
  vi.mocked(callClubPortal).mockResolvedValue({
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
  expect(screen.queryByText('過往社課')).toBeNull();
  if (kind === 'none') {
    expect(screen.queryByText('查看過往活動')).toBeNull();
  } else {
    fireEvent.click(screen.getByRole('button', { name: '查看過往活動' }));
    expect(screen.getByText('過往社課')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '只看近期活動' }));
    expect(screen.queryByText('過往社課')).toBeNull();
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
      vi.mocked(callClubPortal).mockResolvedValue({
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
        fireEvent.click(screen.getByRole('button', { name: '填寫社課時間' }));
        expect(screen.getByText('編輯社團介紹')).toBeTruthy();
        expect((screen.getByLabelText('社課時間') as HTMLInputElement).value).toBe('');
        expect((screen.getByLabelText('介紹') as HTMLInputElement).value).toBe('');
        fireEvent.click(screen.getByRole('button', { name: '管理' }));
        fireEvent.click(screen.getByRole('button', { name: '填寫社團介紹' }));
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
    vi.mocked(callClubPortal).mockResolvedValue({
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
    fireEvent.click(screen.getByRole('button', { name: '管理' }));
    for (const label of ['社課時間', '介紹']) {
      expect((screen.getByLabelText(label) as HTMLInputElement).value).toBe(content);
    }
    expect(callClubPortal).toHaveBeenCalledTimes(1);
  },
);

// The announcement and event composers have their own 確認內容 buttons; target the membership review's.
function reviewConfirmButton() {
  const buttons = screen
    .getAllByRole('button', { name: '確認內容' })
    .filter(
      (button) =>
        !button.closest('form[aria-label="發布社團公告"]') && !button.closest('#club-create'),
    );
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
  vi.mocked(callClubPortal).mockResolvedValue(officerView);
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  await screen.findByText('管理');
  fireEvent.click(screen.getByRole('button', { name: '管理' }));
  fireEvent.click(screen.getByRole('button', { name: /申請人/ }));
  fireEvent.click(screen.getByRole('button', { name: '不通過' }));
  fireEvent.change(screen.getByLabelText('不通過理由：申請人'), {
    target: { value: '請補充資料' },
  });
  fireEvent.click(reviewConfirmButton());
  expect(screen.getByRole('heading', { name: '確認不通過入社申請' })).toBeTruthy();
  vi.mocked(callClubPortal).mockRejectedValueOnce(new Error('連線中斷，請重試'));
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '確認不通過' }));
  expect(await screen.findByRole('heading', { name: '不通過入社申請未完成' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '入社申請未通過' })).toBeNull();
  expect(screen.getByText('連線中斷，請重試')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回修改' }));
  expect((screen.getByLabelText('不通過理由：申請人') as HTMLTextAreaElement).value).toBe('請補充資料');
  vi.mocked(callClubPortal).mockResolvedValue({ ...officerView, requests: [] });
  fireEvent.click(reviewConfirmButton());
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '確認不通過' }));
  expect(await screen.findByRole('heading', { name: '入社申請未通過' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回工作台' }));
  await screen.findByRole('heading', { name: '目前沒有待審入社申請' });
  expect(callClubPortal).toHaveBeenCalledWith('one', 'pu', {
    action: 'review',
    groupId: 'club',
    targetUid: 'applicant',
    decision: 'declined',
    reason: '請補充資料',
  });
});

test('學生申請失敗可重試，未通過後也能重新申請', async () => {
  vi.mocked(callClubPortal).mockResolvedValue({
    ...profile,
    status: 'declined',
    reason: '請補充資料',
    club: { ...profile.club!, joinPolicy: 'review' },
  });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  await screen.findByText('申請未通過：請補充資料');
  vi.mocked(callClubPortal).mockRejectedValueOnce(new Error('連線中斷，請重試'));
  fireEvent.click(screen.getByRole('button', { name: '申請加入' }));
  await screen.findByText('連線中斷，請重試');
  vi.mocked(callClubPortal).mockResolvedValue({ ...profile, status: 'pending' });
  fireEvent.click(screen.getByRole('button', { name: '申請加入' }));
  await screen.findByText('已送出申請，等幹部回覆');
  expect(callClubPortal).toHaveBeenCalledWith('one', 'pu', { action: 'join', groupId: 'club' });
});

const deskView: ClubPortalView = {
  ...profile, role: 'admin', status: 'active',
  members: [{ id: 'person', name: '第一位社員', phone: '', role: 'member', duesPaid: false }],
  events: [{
    id: 'workshop', title: '資料庫工作坊', location: '資訊館 201',
    startsAt: Date.parse('2099-12-19T06:00:00Z'), endsAt: Date.parse('2099-12-19T09:00:00Z'),
    registrationDeadline: Date.parse('2099-12-18T06:00:00Z'),
    cancellationDeadline: Date.parse('2099-12-18T06:00:00Z'),
    visibility: 'members', capacity: 10, checkedIn: 0, registered: 1, mine: false, myCheckIn: false,
  }],
};

test('社團工作台依臺灣時間搜尋活動，並能直接開啟該活動的報名與簽到', async () => {
  vi.mocked(callClubPortal).mockResolvedValue(deskView);
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  fireEvent.click(await screen.findByRole('button', { name: '管理' }));
  const table = screen.getByRole('table', { name: '近期活動' });
  expect(table.textContent).toContain('12/19 14:00–17:00');
  expect(table.textContent).toContain('報名中');
  const link = screen.getByRole('link', { name: '報名與簽到' });
  expect(link.getAttribute('href')).toBe('#club-event-workshop');
  expect(document.getElementById('club-event-workshop')?.textContent).toContain('資料庫工作坊');
  const search = screen.getByLabelText('搜尋近期活動');
  fireEvent.change(search, { target: { value: '籃球場' } });
  expect(screen.queryByRole('table')).toBeNull();
  fireEvent.change(search, { target: { value: '資訊館' } });
  expect(screen.getByRole('table')).toBeTruthy();
  expect(screen.getByRole('link', { name: '社員' }).getAttribute('href')).toBe('#club-members');
});

test('翻頁時失去幹部權限立即關閉工作台並移除舊名單', async () => {
  vi.mocked(callClubPortal).mockResolvedValueOnce({ ...deskView, memberCursor: 'next' })
    .mockResolvedValueOnce({ ...profile, role: 'member', status: 'active' });
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  fireEvent.click(await screen.findByRole('button', { name: '管理' }));
  expect(screen.getByText(/第一位社員 · 社員 · 電話/)).toBeTruthy();
  fireEvent.click(screen.getByText('載入更多社員'));
  await waitFor(() => expect(screen.queryAllByText(/第一位社員/)).toHaveLength(0));
  expect(screen.queryByText('匯出社團名冊與活動 CSV')).toBeNull();
  expect(screen.queryByText('社團工作台')).toBeNull();
});

test('匯出重新驗證權限，每頁載入完整後才建立 CSV', async () => {
  vi.mocked(callClubPortal).mockResolvedValueOnce(deskView)
    .mockResolvedValueOnce({ ...deskView, memberCursor: 'm', eventCursor: 'e' })
    .mockResolvedValueOnce({ ...deskView, members: [], events: [] })
    .mockResolvedValueOnce({ ...deskView, members: [], events: [] });
  const create = vi.fn(() => 'blob:club');
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: vi.fn() });
  try {
    render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
    fireEvent.click(await screen.findByText('匯出社團名冊與活動 CSV'));
    await screen.findByText('社團 CSV 已準備完成。');
    expect(callClubPortal).toHaveBeenNthCalledWith(3, 'one', 'pu', { action: 'read', groupId: 'club', memberCursor: 'm' });
    expect(callClubPortal).toHaveBeenNthCalledWith(4, 'one', 'pu', { action: 'read', groupId: 'club', eventCursor: 'e' });
    expect(click).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledOnce();
  } finally {
    click.mockRestore();
    vi.unstubAllGlobals();
  }
});

test('匯出途中撤權不建立檔案', async () => {
  vi.mocked(callClubPortal).mockResolvedValueOnce(deskView)
    .mockResolvedValueOnce({ ...deskView, memberCursor: 'm' })
    .mockResolvedValueOnce({ ...profile, role: 'member', status: 'active' });
  const create = vi.fn();
  vi.stubGlobal('URL', { createObjectURL: create });
  try {
    render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
    fireEvent.click(await screen.findByText('匯出社團名冊與活動 CSV'));
    await screen.findByRole('alert');
    expect(create).not.toHaveBeenCalled();
    expect(screen.queryByText('匯出社團名冊與活動 CSV')).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

test('幹部操作被伺服器拒絕時關閉管理並顯示尚未取得幹部管理權', async () => {
  const officerView = {
    ...profile,
    role: 'admin',
    status: 'active',
    requests: [{ id: 'applicant', name: '申請人' }],
  };
  vi.mocked(callClubPortal).mockResolvedValue(officerView);
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" listHref="/clubs?schoolId=pu" />);
  fireEvent.click(await screen.findByRole('button', { name: '管理' }));
  vi.mocked(callClubPortal).mockRejectedValueOnce(
    Object.assign(new Error('沒有權限'), { name: 'ClubAccessDenied' }),
  );
  fireEvent.click(screen.getByRole('button', { name: /申請人/ }));
  fireEvent.click(screen.getByRole('button', { name: '通過申請' }));
  fireEvent.click(screen.getByRole('button', { name: '確認通過' }));
  await screen.findByRole('heading', { name: '尚未取得幹部管理權' });
  expect(screen.queryByText('編輯社團介紹')).toBeNull();
  expect(screen.queryByText('沒有權限')).toBeNull();
  expect(screen.getByRole('link', { name: '返回工作台' }).getAttribute('href')).toBe('/clubs?schoolId=pu');
  vi.mocked(callClubPortal).mockResolvedValue({ ...officerView, role: 'member' });
  fireEvent.click(screen.getByRole('button', { name: '重新確認權限' }));
  await waitFor(() =>
    expect(screen.queryByRole('heading', { name: '尚未取得幹部管理權' })).toBeNull(),
  );
  expect(screen.queryByRole('button', { name: '管理' })).toBeNull();
});

test('加入已確認但重新讀取失敗時，說明已收到回覆並提供更新 (R956)', async () => {
  render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
  await screen.findByRole('heading', { name: '攝影社' });
  vi.mocked(callClubPortal)
    .mockResolvedValueOnce({ ...profile, status: 'active', role: 'member' })
    .mockRejectedValueOnce(new Error('讀取失敗'));
  fireEvent.click(screen.getByRole('button', { name: '加入' }));
  expect(await screen.findByRole('heading', { name: '社團操作已收到回覆' })).toBeTruthy();
  expect(screen.getByText('先更新社團資料，無須再次建立相同公告或活動。')).toBeTruthy();
  expect(screen.queryByText('讀取失敗')).toBeNull();
  vi.mocked(callClubPortal).mockResolvedValueOnce({ ...profile, status: 'active', role: 'member' });
  fireEvent.click(screen.getByRole('button', { name: '更新社團資料' }));
  await screen.findByRole('button', { name: '已加入' });
  expect(screen.queryByRole('heading', { name: '社團操作已收到回覆' })).toBeNull();
});

describe('更新社費紀錄（R539D–R541D）', () => {
  const member = { id: 'm1', name: '林同學', role: 'member', phone: '', duesPaid: false };
  const officerView = { ...profile, role: 'admin', status: 'active', members: [member] };

  test('儲存後由伺服器回覆並重讀才顯示已更新', async () => {
    vi.mocked(callClubPortal).mockImplementation(async (_u, _s, input) =>
      (input as { action: string }).action === 'read' && vi.mocked(callClubPortal).mock.calls.length > 2
        ? { ...officerView, members: [{ ...member, duesPaid: true }] }
        : officerView,
    );
    render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
    fireEvent.click(await screen.findByRole('button', { name: '管理' }));
    fireEvent.click(screen.getByRole('button', { name: '更新社費紀錄：林同學' }));
    fireEvent.click(screen.getByRole('switch'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '儲存社費狀態' })));
    expect(callClubPortal).toHaveBeenCalledWith('one', 'pu', {
      action: 'dues',
      groupId: 'club',
      targetUid: 'm1',
      duesPaid: true,
    });
    expect(await screen.findByTestId('club-dues-done')).toBeTruthy();
  });

  test('寫入失敗時保留填寫值並顯示未完成', async () => {
    vi.mocked(callClubPortal).mockImplementation(async (_u, _s, input) => {
      if ((input as { action: string }).action === 'dues') throw new Error('offline');
      return officerView;
    });
    render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
    fireEvent.click(await screen.findByRole('button', { name: '管理' }));
    fireEvent.click(screen.getByRole('button', { name: '更新社費紀錄：林同學' }));
    fireEvent.click(screen.getByRole('switch'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '儲存社費狀態' })));
    expect(await screen.findByText('更新社費紀錄未完成')).toBeTruthy();
    expect((screen.getByRole('switch') as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByText('社費紀錄已更新')).toBeNull();
    expect(screen.getByRole('button', { name: '查詢目前狀態' })).toBeTruthy();
  });
});

describe('社團官方資料與幹部的確認流程', () => {
  const officeView: ClubPortalView = {
    ...profile,
    office: true,
    role: 'visitor',
    status: 'none',
    club: { ...profile.club!, approval: 'pending' as never },
    members: [{ id: 'two', name: '王同學', role: 'owner', phone: '', duesPaid: false }],
    officialOfficers: [{ id: 'two', role: 'owner', status: 'pending' }],
  };

  test('官方資料先核對內容，伺服器確認後才顯示已更新', async () => {
    vi.mocked(callClubPortal).mockResolvedValue(officeView);
    render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
    fireEvent.click(await screen.findByRole('button', { name: '確認內容' }));
    expect(screen.getByRole('heading', { name: '核對社團官方資料' })).toBeTruthy();
    const confirm = screen.getByRole('button', { name: '確認官方資料' });
    expect(confirm).toHaveProperty('disabled', true);
    expect(callClubPortal).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('checkbox', { name: '我已核對內容' }));
    fireEvent.click(confirm);
    expect(await screen.findByRole('heading', { name: '社團官方資料已更新' })).toBeTruthy();
    expect(callClubPortal).toHaveBeenCalledWith(
      'one',
      'pu',
      expect.objectContaining({ action: 'official', category: '學藝', status: 'approved' }),
    );
  });

  test('確認官方幹部失敗時不顯示成功，保留內容並可返回修改', async () => {
    vi.mocked(callClubPortal).mockResolvedValue(officeView);
    render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
    fireEvent.click(await screen.findByRole('button', { name: '確認官方幹部' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '我已核對內容' }));
    vi.mocked(callClubPortal).mockRejectedValueOnce(new Error('伺服器尚未確認，請重試'));
    fireEvent.click(screen.getByRole('button', { name: '確認官方幹部' }));
    expect(await screen.findByRole('heading', { name: '確認官方幹部未完成' })).toBeTruthy();
    expect(screen.getByText('資料未確認儲存，已保留本次填寫內容。')).toBeTruthy();
    expect(screen.queryByText('官方幹部身分已確認')).toBeNull();
    expect(screen.getByRole('button', { name: '查詢目前狀態' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '返回修改' }));
    expect(screen.queryByRole('heading', { name: '確認官方幹部未完成' })).toBeNull();
  });

  test('課外組入口沒有本校授權時顯示權限狀態，而不是讀取失敗', async () => {
    vi.mocked(callClubPortal)
      .mockResolvedValueOnce({ success: true, office: true, clubs: [] })
      .mockRejectedValueOnce(Object.assign(new Error('no'), { code: 'PERMISSION_DENIED' }));
    render(<ClubProfile uid="one" schoolId="pu" />);
    fireEvent.click(await screen.findByRole('button', { name: '課外組／平台維運（依本校授權）' }));
    expect(await screen.findByRole('heading', { name: '沒有這所學校的核可權限' })).toBeTruthy();
    expect(screen.queryByText('社團服務暫時無法使用，請稍後重試。')).toBeNull();
  });

  test('社團介紹儲存失敗時保留填寫內容，成功後才顯示已儲存', async () => {
    const owner = {
      ...profile,
      role: 'owner',
      status: 'active',
      members: [],
      requests: [],
    } as ClubPortalView;
    vi.mocked(callClubPortal).mockResolvedValue(owner);
    render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
    fireEvent.click(await screen.findByRole('button', { name: '管理' }));
    vi.mocked(callClubPortal).mockRejectedValueOnce(new Error('儲存失敗'));
    fireEvent.click(screen.getByRole('button', { name: '儲存社團資料' }));
    expect(await screen.findByRole('heading', { name: '編輯社團介紹未完成' })).toBeTruthy();
    expect(screen.queryByText('社團介紹已儲存')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '儲存社團資料' }));
    expect(await screen.findByRole('heading', { name: '社團介紹已儲存' })).toBeTruthy();
  });
  test('社團介紹被拒絕時顯示編輯權限狀態，不顯示課外組核可權限', async () => {
    const owner = {
      ...profile,
      role: 'owner',
      status: 'active',
      members: [],
      requests: [],
    } as ClubPortalView;
    vi.mocked(callClubPortal).mockResolvedValue(owner);
    render(<ClubProfile uid="one" schoolId="pu" groupId="club" />);
    fireEvent.click(await screen.findByRole('button', { name: '管理' }));
    vi.mocked(callClubPortal).mockRejectedValueOnce(
      Object.assign(new Error('no'), { code: 'PERMISSION_DENIED' }),
    );
    fireEvent.click(screen.getByRole('button', { name: '儲存社團資料' }));
    expect(await screen.findByRole('heading', { name: '沒有編輯社團介紹的權限' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '沒有這所學校的核可權限' })).toBeNull();
    expect(screen.queryByText('社團介紹已儲存')).toBeNull();
  });
});
