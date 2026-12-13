import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Share } from 'react-native';
const mockCall = jest.fn();
jest.mock('../firebase', () => ({
  getAuthInstance: () => ({ currentUser: { uid: 'staff' } }),
}));
jest.mock('../services/nuniWebFn', () => ({
  postNuniWebFn: (_name: string, data: unknown) => mockCall(data),
}));
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));
jest.mock('../ui/aiFirst', () => ({ aiTokens: { border: '#ddd', text: '#111', ai: '#355e52' } }));
import { DormWorkflow } from '../components/dorm/DormWorkflow';
beforeEach(() => {
  mockCall.mockImplementation(async (data) =>
    data.action === 'config'
      ? { enabled: true, repairs: false, packages: false, admin: false }
      : data.action === 'mine'
        ? { repairs: [], leaves: [] }
        : { success: true },
  );
});
afterEach(() => jest.clearAllMocks());
test('resident notifications read the current building bulletin or leave decision, including when staff receive them', async () => {
  let headline = '今晚停水';
  mockCall.mockImplementation(async (data) => data.action === 'config'
    ? { enabled: true, repairs: true, packages: true, role: 'dorm_staff' }
    : { announcements: [{ id: 'a', title: headline, building: 'A', body: '請提前儲水。' }],
        leaves: [{ id: 'l', date: '2026-11-25', building: 'A', room: '101', status: 'approved', history: [], reason: '返家' }] });
  const incoming = (section: 'announcements' | 'leave') => (
    <DormWorkflow schoolId="tw-pu" uid="resident" residentSection={section} notificationParams={{ notificationView: section }} />
  );
  const view = render(incoming('announcements'));
  await view.findByText('今晚停水 · A');
  expect(view.queryByText('返家')).toBeNull();
  headline = '供水已恢復';
  view.rerender(incoming('announcements'));
  await view.findByText('供水已恢復 · A');
  view.rerender(incoming('leave'));
  await view.findByText('2026-11-25 · A 101 · 已核可');
  expect(view.queryByText('供水已恢復 · A')).toBeNull();
  expect(mockCall).toHaveBeenCalledWith({ action: 'mine', schoolId: 'pu' });
  expect(mockCall).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'workspace' }));
});

test('a bulletin tap shows only its verified ID, then handles a failed read and a move out of the building', async () => {
  const selected = { id: 'selected', title: '電梯維修', building: 'A', body: '請改走樓梯。' };
  const other = { id: 'other', title: '另一則公告', building: 'B', body: '新棟別公告。' };
  let bulletins = [other, selected];
  let offline = false;
  mockCall.mockImplementation(async (data) => {
    if (data.action === 'config') return { enabled: true };
    if (offline) throw new Error('offline');
    return { announcements: bulletins };
  });
  const incoming = () => <DormWorkflow schoolId="pu" uid="resident" residentSection="announcements"
    notificationParams={{ notificationView: 'announcements', dormAnnouncementId: selected.id }} />;
  const view = render(incoming());
  await view.findByText('請改走樓梯。');
  expect(view.queryByText('新棟別公告。')).toBeNull();
  offline = true;
  view.rerender(incoming());
  await view.findByText('無法讀取宿舍紀錄，請稍後再試。');
  expect(view.queryByText('請改走樓梯。')).toBeNull();
  offline = false;
  bulletins = [other];
  fireEvent.press(view.getByText('重新讀取'));
  await view.findByText('目前查不到這則宿舍公告，可能已移除或不屬於目前住宿棟別。');
  expect(view.queryByText('新棟別公告。')).toBeNull();
});

test('mobile converts an edited memo to a real ticket without losing location', async () => {
  const view = render(
    <DormWorkflow
      schoolId="tw-pu"
      uid="student"
      building="A"
      room="101"
      draft={{ title: '電燈故障', category: 'electric', location: '浴室', description: '無法開啟' }}
      submitOnly
    />,
  );
  fireEvent.press(await view.findByText('送給宿舍輔導員'));
  await waitFor(() =>
    expect(mockCall).toHaveBeenCalledWith(
      expect.objectContaining({
        schoolId: 'pu',
        action: 'submitRepair',
        title: '電燈故障',
        description: '浴室\n無法開啟',
      }),
    ),
  );
  expect(view.queryByText('外宿卡')).toBeNull();
});
test('disabled schools hide official submission', async () => {
  mockCall.mockResolvedValue({ enabled: false });
  const view = render(<DormWorkflow schoolId="pu" uid="student" />);
  await waitFor(() => expect(mockCall).toHaveBeenCalled());
  expect(view.queryByText('送給宿舍輔導員')).toBeNull();
});
test('student can reopen the same repaired ticket', async () => {
  mockCall.mockImplementation(async (data) =>
    data.action === 'config'
      ? { enabled: true }
      : data.action === 'mine'
        ? {
            repairs: [
              {
                id: 'r',
                title: '電燈故障',
                dormStatus: 'fixed',
                dormitory: 'A',
                room: '101',
                history: [{ status: 'fixed', at: 1 }],
              },
            ],
            leaves: [],
          }
        : { success: true },
  );
  const view = render(<DormWorkflow schoolId="pu" uid="student" />);
  fireEvent.press(await view.findByText('還沒修好'));
  await waitFor(() =>
    expect(mockCall).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'repairStatus', id: 'r', status: 'sent' }),
    ),
  );
});

test('disabled school keeps history read-only', async () => {
  mockCall.mockImplementation(async (data) =>
    data.action === 'config'
      ? { enabled: false, repairs: true }
      : {
          repairs: [
            {
              id: 'r',
              title: '歷史報修',
              dormitory: 'A',
              room: '101',
              dormStatus: 'fixed',
              history: [{ status: 'fixed', at: 1 }],
            },
          ],
          leaves: [],
        },
  );
  const view = render(<DormWorkflow schoolId="pu" uid="student" />);
  expect(await view.findByText('歷史報修 · A 101')).toBeTruthy();
  expect(view.queryByText('還沒修好')).toBeNull();
  expect(view.queryByText('開啟輔導員工作台')).toBeNull();
});
test('changing parcel search clears the previously selected resident', async () => {
  mockCall.mockImplementation(async (data) =>
    data.action === 'config'
      ? { enabled: true, packages: true }
      : {
          repairs: [],
          leaves: [],
          packages: [],
          residents: [
            { id: 'dw_roster', studentId: '***123', name: '小明', building: 'A', room: '101' },
          ],
        },
  );
  const view = render(<DormWorkflow schoolId="pu" uid="staff" initialStaff />);
  await waitFor(() =>
    expect(mockCall).toHaveBeenCalledWith(expect.objectContaining({ action: 'workspace' })),
  );
  fireEvent.press(await view.findByRole('button', { name: '登錄包裹' }));
  const search = view.getByLabelText('學號末三碼或姓名');
  fireEvent.changeText(search, '123');
  expect(view.getByText('小明 · ***123 · 101')).toBeTruthy();
  fireEvent.changeText(search, '456');
  // A different query drops the earlier match; nothing can be registered for it.
  expect(view.queryByText('小明 · ***123 · 101')).toBeNull();
  expect(view.getByText('找不到本棟住宿生')).toBeTruthy();
  expect(mockCall.mock.calls.some(([d]) => d.action === 'registerPackage')).toBe(false);
});

test('mobile re-evaluates capabilities after account and school changes', async () => {
  const view = render(<DormWorkflow schoolId="pu" uid="alice" />);
  await waitFor(() =>
    expect(mockCall).toHaveBeenCalledWith(expect.objectContaining({ action: 'mine' })),
  );
  view.rerender(<DormWorkflow schoolId="pu" uid="bob" />);
  await waitFor(() =>
    expect(mockCall.mock.calls.filter(([d]) => d.action === 'config')).toHaveLength(2),
  );
  expect(view.getByText('宿舍輔導員服務')).toBeTruthy();
  view.rerender(<DormWorkflow schoolId="ntnu" uid="bob" />);
  await waitFor(() => expect(mockCall).toHaveBeenCalledWith({ action: 'mine', schoolId: 'ntnu' }));
  expect(view.getByText('宿舍輔導員服務')).toBeTruthy();
});
test('unknown capabilities hide the mobile workflow forms', async () => {
  mockCall.mockRejectedValue(new Error('offline'));
  const view = render(<DormWorkflow schoolId="pu" uid="student" />);
  expect(await view.findByText('宿舍服務暫時無法使用，請稍後再試。')).toBeTruthy();
  expect(view.queryByText('送給宿舍輔導員')).toBeNull();
  expect(view.queryByText('送給輔導員核可')).toBeNull();
  expect(view.queryByLabelText('外宿原因')).toBeNull();
});

test.each([false, true])(
  'mobile tonight summary uses own leaves in staff mode (own approved=%s)',
  async (approved) => {
    const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    mockCall.mockImplementation(async (data) =>
      data.action === 'config'
        ? { enabled: true, repairs: true }
        : data.action === 'mine'
          ? {
              repairs: [],
              leaves: approved
                ? [{ id: 'own', date: today, status: 'approved', history: [], reason: '本人返家' }]
                : [],
            }
          : {
              repairs: [],
              leaves: [
                {
                  id: 'other',
                  date: today,
                  status: 'approved',
                  history: [],
                  reason: '其他住宿生返家',
                },
              ],
            },
    );
    const onTonight = jest.fn();
    const view = render(
      <DormWorkflow schoolId="pu" uid="staff" onTonightLeaveChange={onTonight} />,
    );
    await waitFor(() => expect(onTonight).toHaveBeenLastCalledWith(approved));
    fireEvent.press(await view.findByText('開啟輔導員工作台'));
    await waitFor(() =>
      expect(mockCall).toHaveBeenCalledWith({ action: 'workspace', schoolId: 'pu' }),
    );
    fireEvent.press(view.getByRole('button', { name: '外宿審核' }));
    expect(await view.findByText('其他住宿生返家')).toBeTruthy();
    expect(onTonight).toHaveBeenLastCalledWith(approved);
    fireEvent.press(view.getByText('回學生服務'));
    expect(await view.findByText('開啟輔導員工作台')).toBeTruthy();
    expect(onTonight).toHaveBeenLastCalledWith(approved);
  },
);

test.each([true, false])('resident withdrawal reads the final decision when the reviewer acts first=%s', async (reviewed) => {
  let status = 'pending';
  mockCall.mockImplementation(async (data) => {
    if (data.action === 'config') return { enabled: true, repairs: false, packages: false };
    if (data.action === 'withdrawLeave') {
      expect(data.id).toBe('my-leave');
      status = reviewed ? 'approved' : 'withdrawn';
      if (reviewed) throw new Error('這筆申請已審核，無法撤回。');
      return { success: true };
    }
    return { leaves: [{ id: 'my-leave', date: '2099-03-08', building: 'A', room: '101', status, reason: '返家', history: [] }] };
  });
  const view = render(<DormWorkflow schoolId="pu" uid="student" />);
  fireEvent.press(await view.findByRole('button', { name: '撤回這份申請：2099-03-08 外宿' }));
  expect(await view.findByText(`2099-03-08 · A 101 · ${reviewed ? '已核可' : '已撤回'}`)).toBeTruthy();
  expect(view.queryByRole('button', { name: /撤回這份申請/ })).toBeNull();
  expect(mockCall.mock.calls.filter(([input]) => input.action === 'withdrawLeave')).toHaveLength(1);
});

test('mobile leave reviewers see applicant name and masked student ID', async () => {
  mockCall.mockImplementation(async (data) =>
    data.action === 'config'
      ? { enabled: true, repairs: true }
      : {
          repairs: [],
          packages: [],
          residents: [],
          leaves: [
            {
              id: 'leave',
              date: '2099-01-01',
              building: 'A',
              room: '101',
              reason: '返家',
              status: 'pending',
              history: [],
              applicantName: '王同學',
              maskedStudentId: '***456',
            },
          ],
        },
  );
  const view = render(<DormWorkflow schoolId="pu" uid="staff" initialStaff />);
  fireEvent.press(await view.findByRole('button', { name: '外宿審核' }));
  expect(await view.findByText('申請人：王同學 · 學號 ***456')).toBeTruthy();
  expect(view.queryByText('撤回這份申請')).toBeNull();
  fireEvent.press(view.getByText('核可外宿'));
  await waitFor(() => expect(mockCall).toHaveBeenCalledWith(
    expect.objectContaining({ action: 'decideLeave', id: 'leave', status: 'approved' }),
  ));
  expect(view.queryByText('123456')).toBeNull();
});
test('mobile loads another workspace page using server cursors', async () => {
  const cursors = { leaves: 'last-row' };
  mockCall.mockImplementation(async (data) =>
    data.action === 'config'
      ? { enabled: true, repairs: true }
      : {
          repairs: [],
          leaves: [],
          packages: [],
          residents: [],
          nextCursors: data.cursors ? { leaves: null } : cursors,
        },
  );
  const view = render(<DormWorkflow schoolId="pu" uid="staff" initialStaff />);
  fireEvent.press(await view.findByText('載入更多紀錄'));
  await waitFor(() =>
    expect(mockCall).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'workspace', cursors }),
    ),
  );
  await waitFor(() => expect(view.queryByText('載入更多紀錄')).toBeNull());
  fireEvent.press(view.getByText('包含已結案及已處理紀錄'));
  await waitFor(() =>
    expect(mockCall).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'workspace', includeHistory: true }),
    ),
  );
});

test('mobile blocks partial statistics until all 51 records have loaded', async () => {
  const polling = jest.spyOn(globalThis, 'setInterval');
  const parcel = (i: number) => ({
    id: String(i),
    building: 'A',
    status: 'waiting',
    description: '包裹',
    location: '管理室',
  });
  mockCall.mockImplementation(async (data) =>
    data.action === 'config'
      ? { enabled: true, repairs: true, packages: true, admin: true }
      : data.action === 'mine'
        ? { repairs: [], leaves: [] }
        : {
            repairs: [],
            leaves: [],
            residents: [],
            packages: data.cursors ? [parcel(50)] : Array.from({ length: 50 }, (_, i) => parcel(i)),
            nextCursors: { parcels: data.cursors ? null : '49' },
          },
  );
  const view = render(<DormWorkflow schoolId="pu" uid="admin" initialStaff />);
  await view.findByText('匯出宿舍統計');
  expect(view.queryByText('輔導員帳號 UID')).toBeNull();
  expect(view.queryByText('值班棟別（授權時必填，多棟以逗號分隔）')).toBeNull();
  expect(view.queryByText('授予包裹及報修權限')).toBeNull();
  expect(view.queryByText('移除宿舍服務權限')).toBeNull();
  expect(view.getByRole('button', { name: '匯出宿舍統計' }).props.accessibilityState.disabled).toBe(
    true,
  );
  expect(view.getByText('請先載入全部紀錄，再查看或匯出完整統計。')).toBeTruthy();
  expect(view.getByText('尚未載入完整宿舍統計')).toBeTruthy();
  expect(await view.findByRole('button', { name: '載入剩餘紀錄' })).toBeTruthy();
  fireEvent.press(await view.findByText('載入更多紀錄'));
  await waitFor(() =>
    expect(
      view.getByRole('button', { name: '匯出宿舍統計' }).props.accessibilityState.disabled,
    ).toBe(false),
  );
  expect(view.getByText(/"A","51","0","0"/)).toBeTruthy();
  const count = mockCall.mock.calls.length;
  const tick = polling.mock.calls.find(([, ms]) => ms === 60000)?.[0] as () => void;
  await act(async () => {
    tick();
  });
  expect(mockCall.mock.calls.length).toBe(count);
  expect(view.getByRole('button', { name: '匯出宿舍統計' }).props.accessibilityState.disabled).toBe(
    false,
  );
  expect(view.getByText('完整宿舍統計')).toBeTruthy();
  const share = jest
    .spyOn(Share, 'share')
    .mockResolvedValueOnce({ action: Share.dismissedAction })
    .mockRejectedValueOnce(new Error('share failed'))
    .mockResolvedValueOnce({ action: Share.sharedAction });
  await act(async () => fireEvent.press(view.getByRole('button', { name: '匯出宿舍統計' })));
  expect(view.queryByText('宿舍統計已準備完成')).toBeNull();
  await act(async () => fireEvent.press(view.getByRole('button', { name: '匯出宿舍統計' })));
  expect(view.getByText('匯出失敗，請先確認完整紀錄已載入。')).toBeTruthy();
  await act(async () => fireEvent.press(view.getByRole('button', { name: '匯出宿舍統計' })));
  expect(view.getByText('宿舍統計已準備完成')).toBeTruthy();
  share.mockRestore();
  polling.mockRestore();
});

test('mobile resolves repair photos through the authorized backend', async () => {
  mockCall.mockImplementation(async (data) =>
    data.action === 'config'
      ? { enabled: true }
      : data.action === 'repairPhoto'
        ? { url: 'https://signed.invalid/random' }
        : {
            repairs: [
              {
                id: 'dw_photo',
                title: '合成報修',
                dormitory: 'A',
                room: '101',
                dormStatus: 'sent',
                history: [],
                images: ['0'],
              },
            ],
            leaves: [],
          },
  );
  const view = render(<DormWorkflow schoolId="pu" uid="student" />);
  fireEvent.press(await view.findByText('查看報修照片 1'));
  await waitFor(() =>
    expect(mockCall).toHaveBeenCalledWith({
      schoolId: 'pu',
      action: 'repairPhoto',
      id: 'dw_photo',
      index: 0,
    }),
  );
  expect((await view.findAllByLabelText('報修照片 1')).length).toBeGreaterThan(0);
});

test.each([
  ['宿舍管理室', '包裹已登錄', false],
  ['校內郵局', '郵件已登錄，請依領取地點通知', true],
  ['掛號領取處', '郵件已登錄，請依領取地點通知', true],
  ['第一宿舍收發室', '郵件已登錄，請依領取地點通知', true],
  ['Post Office', '郵件已登錄，請依領取地點通知', true],
])('registers the selected masked resident and reports parcel visibility at %s', async (location, title, postal) => {
  mockCall.mockImplementation(async (data) =>
    data.action === 'config'
      ? { enabled: true, packages: true }
      : data.action === 'registerPackage'
        ? { success: true }
        : {
            repairs: [],
            leaves: [],
            packages: [],
            residents: [
              {
                id: 'dw_resident',
                studentId: '***456',
                name: '合成同學',
                building: 'A',
                room: '101',
              },
            ],
          },
  );
  const view = render(<DormWorkflow schoolId="pu" uid="staff" initialStaff />);
  fireEvent.press(await view.findByRole('button', { name: '登錄包裹' }));
  fireEvent.changeText(view.getByLabelText('學號末三碼或姓名'), '456');
  fireEvent.press(await view.findByText('合成同學 · ***456 · 101'));
  fireEvent.changeText(view.getByLabelText('品名'), '紙箱');
  fireEvent.changeText(view.getByLabelText('領取地點'), location);
  fireEvent.press(view.getByRole('button', { name: '登錄包裹' }));
  await waitFor(() =>
    expect(mockCall).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'registerPackage', studentId: 'dw_resident', location }),
    ),
  );
  expect(await view.findByText(title)).toBeTruthy();
  expect(!!view.queryByText(/學生的宿舍包裹清單不會列出/)).toBe(postal);
});

it('keeps the parcel draft and the same request key when registration is not confirmed', async () => {
  let attempts = 0;
  mockCall.mockImplementation(async (data) => {
    if (data.action === 'config') return { enabled: true, packages: true };
    if (data.action === 'registerPackage') {
      attempts += 1;
      if (attempts === 1) throw new Error('連線中斷');
      return { success: true };
    }
    return {
      repairs: [],
      leaves: [],
      packages: [],
      residents: [{ id: 'dw_r', studentId: '***789', name: '重試同學', building: 'A', room: '102' }],
    };
  });
  const view = render(<DormWorkflow schoolId="pu" uid="staff" initialStaff />);
  fireEvent.press(await view.findByRole('button', { name: '登錄包裹' }));
  fireEvent.changeText(view.getByLabelText('學號末三碼或姓名'), '789');
  fireEvent.press(await view.findByText('重試同學 · ***789 · 102'));
  fireEvent.changeText(view.getByLabelText('品名'), '文件袋');
  fireEvent.changeText(view.getByLabelText('領取地點'), '服務台');
  fireEvent.press(view.getByRole('button', { name: '登錄包裹' }));
  expect(await view.findAllByText('登錄包裹未完成')).toBeTruthy();
  expect(view.getByText('資料未確認儲存，已保留本次填寫內容。')).toBeTruthy();
  expect(view.queryByText('包裹已登錄')).toBeNull();
  expect(view.getByLabelText('品名').props.value).toBe('文件袋');
  fireEvent.press(view.getByRole('button', { name: '登錄包裹' }));
  expect(await view.findByText('包裹已登錄')).toBeTruthy();
  const keys = mockCall.mock.calls
    .filter(([d]) => d.action === 'registerPackage')
    .map(([d]) => d.key);
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBe(keys[1]);
});

it('完整學號查詢與零筆核銷提示', async () => {
  mockCall.mockImplementation(async (data) =>
    data.action === 'config'
      ? { enabled: true, packages: true }
      : data.action === 'findResident'
        ? {
            residents: [
              { id: 'dw_found', studentId: '***456', name: '查詢同學', building: 'A', room: '101' },
            ],
          }
        : data.action === 'collectPackages'
          ? { success: false, updated: 0, skipped: 1 }
          : data.action === 'registerPackage'
            ? { success: true }
            : { repairs: [], leaves: [], packages: [], residents: [] },
  );
  const view = render(<DormWorkflow schoolId="pu" uid="staff" initialStaff />);
  fireEvent.press(await view.findByRole('button', { name: '登錄包裹' }));
  fireEvent.changeText(view.getByLabelText('學號末三碼或姓名'), 'SYNTHETIC123456');
  fireEvent.press(view.getByText('完整學號查詢'));
  fireEvent.press(await view.findByText('查詢同學 · ***456 · 101'));
  fireEvent.changeText(view.getByLabelText('品名'), '紙箱');
  fireEvent.changeText(view.getByLabelText('領取地點'), '服務台');
  fireEvent.press(view.getByRole('button', { name: '登錄包裹' }));
  await waitFor(() =>
    expect(mockCall).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'registerPackage', studentId: 'dw_found' }),
    ),
  );
  expect(await view.findByText('包裹已登錄')).toBeTruthy();
  fireEvent.press(view.getByText('返回包裹清單'));
  fireEvent.press(await view.findByText('核對領取'));
  fireEvent.changeText(view.getByLabelText('核對領取碼上的完整學號'), 'wrong');
  // Identity must be checked before the collection can be confirmed.
  expect(view.getByRole('button', { name: '確認內容' }).props.accessibilityState.disabled).toBe(true);
  fireEvent.press(view.getByRole('checkbox', { name: '已核對本人姓名與完整學號' }));
  fireEvent.press(view.getByRole('button', { name: '確認內容' }));
  expect(view.getByText('確認核對身分並領取包裹')).toBeTruthy();
  expect(mockCall.mock.calls.some(([d]) => d.action === 'collectPackages')).toBe(false);
  fireEvent.press(view.getByText('全部核銷領取'));
  expect(await view.findByText('沒有包裹被核銷')).toBeTruthy();
  expect(view.getByText('0 件已更新，1 件略過')).toBeTruthy();
  expect(view.queryByText('包裹已核銷領取')).toBeNull();
});

it('reports a partial collection with the server counts', async () => {
  mockCall.mockImplementation(async (data) =>
    data.action === 'config'
      ? { enabled: true, packages: true }
      : data.action === 'collectPackages'
        ? { updated: 1, skipped: 1 }
        : {
            repairs: [],
            leaves: [],
            residents: [],
            packages: [
              { id: 'p1', studentId: '***123', building: 'A', description: '紙箱', location: '服務台', status: 'waiting', arrivedAt: Date.now() },
            ],
          },
  );
  const view = render(<DormWorkflow schoolId="pu" uid="staff" initialStaff />);
  fireEvent.press(await view.findByText('核對領取'));
  fireEvent.changeText(view.getByLabelText('核對領取碼上的完整學號'), 'S0000123');
  expect(view.getByText('紙箱')).toBeTruthy();
  fireEvent.press(view.getByRole('checkbox', { name: '已核對本人姓名與完整學號' }));
  fireEvent.press(view.getByRole('button', { name: '確認內容' }));
  fireEvent.press(view.getByText('全部核銷領取'));
  expect(await view.findByText('包裹核銷部分完成')).toBeTruthy();
  expect(view.getByText('1 件已更新，1 件略過')).toBeTruthy();
  expect(view.getByText('重新核對待領包裹')).toBeTruthy();
});

it('marks an overdue parcel returned only after confirmation and a server receipt', async () => {
  const arrivedAt = Date.now() - 4 * 86400000;
  let fail = true;
  mockCall.mockImplementation(async (data) => {
    if (data.action === 'config') return { enabled: true, packages: true };
    if (data.action === 'returnPackage') {
      if (fail) {
        fail = false;
        throw new Error('伺服器忙碌');
      }
      return { success: true };
    }
    return {
      repairs: [],
      leaves: [],
      residents: [],
      packages: [
        { id: 'p9', studentId: '***205', building: 'A', description: '文件袋', location: '服務台', status: 'waiting', arrivedAt },
      ],
    };
  });
  const view = render(<DormWorkflow schoolId="pu" uid="staff" initialStaff />);
  expect(await view.findByText('逾期處理（1）')).toBeTruthy();
  fireEvent.press(view.getByText('逾期處理（1）'));
  fireEvent.press(view.getByRole('button', { name: '標記退件：文件袋' }));
  const submit = view.getByRole('button', { name: '確認標記退件' });
  expect(submit.props.accessibilityState.disabled).toBe(true);
  fireEvent.press(view.getByRole('checkbox', { name: '已確認此包裹退件' }));
  fireEvent.press(view.getByRole('button', { name: '確認標記退件' }));
  expect(await view.findAllByText('標記包裹退件未完成')).toBeTruthy();
  expect(view.getByText('伺服器忙碌')).toBeTruthy();
  expect(view.queryByText('包裹已標記退件')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '確認標記退件' }));
  expect(await view.findByText('包裹已標記退件')).toBeTruthy();
});

test('failed config also hides the mobile memo submission form', async () => {
  mockCall.mockRejectedValue(new Error('unauthenticated'));
  const view = render(<DormWorkflow schoolId="pu" uid="student" submitOnly />);
  expect(await view.findByText('宿舍服務暫時無法使用，請稍後再試。')).toBeTruthy();
  expect(view.queryByText('送給宿舍輔導員')).toBeNull();
});

test.each([undefined, 0, 1])(
  'reports only confirmed provider acceptance (%s accepted)',
  async (acceptedRecipients) => {
    let pending = acceptedRecipients === 1;
    mockCall.mockImplementation(async (data) =>
      data.action === 'config'
        ? { enabled: true, packages: true }
        : ['mine', 'workspace'].includes(data.action)
          ? { repairs: [], leaves: [], packages: [], residents: [] }
          : pending ? { acceptedRecipients: 0, recipients: 1, pendingRecipients: 1 }
          : { success: true, delivered: 1, acceptedRecipients, recipients: 1 },
    );
    const view = render(<DormWorkflow schoolId="pu" uid="staff" />);
    fireEvent.press(await view.findByText('開啟輔導員工作台'));
    fireEvent.press(await view.findByText('住宿生'));
    fireEvent.press(await view.findByText('確認內容'));
    expect(view.getByText('請填寫要發布公告的棟別。')).toBeTruthy();
    expect(view.queryByText('確認發布本棟公告')).toBeNull();
    fireEvent.changeText(view.getByLabelText('公告棟別'), 'A');
    fireEvent.changeText(view.getByLabelText('公告標題'), '停水');
    fireEvent.changeText(view.getByLabelText('公告內容'), '週三上午施工');
    fireEvent.press(view.getByText('確認內容'));
    fireEvent.press(view.getByLabelText('我已核對內容'));
    fireEvent.press(view.getByText('確認發布本棟公告'));
    if (pending) {
      await view.findByText('公告已發布。名冊共 1 人，推播服務已受理 0 人。還有 1 人待處理。');
      await waitFor(() => expect(view.getByText('繼續傳送待處理的推播')).toBeEnabled());
      pending = false;
      fireEvent.press(view.getByText('繼續傳送待處理的推播'));
      await waitFor(() => expect(mockCall.mock.calls.filter(([row]) => row.action === 'announce')).toHaveLength(3));
      const [first, continued, retry] = mockCall.mock.calls.filter(([row]) => row.action === 'announce');
      expect(continued[0].key).toBe(first[0].key);
      expect(retry[0].key).toBe(first[0].key);
    }
    expect(
      await view.findByText(acceptedRecipients === undefined ? '公告已發布，可在宿舍頁查看。推播結果尚未確認。'
        : acceptedRecipients ? '公告已發布。名冊共 1 人，推播服務已受理其中 1 人的通知。' : '公告已發布，目前沒有推播受理紀錄。'),
    ).toBeTruthy();
  },
);

test.each([false, true])('設定查詢失敗可重試並重新開啟服務（submitOnly=%s）', async (submitOnly) => {
  mockCall.mockRejectedValueOnce(new Error('offline'));
  const view = render(<DormWorkflow schoolId="pu" uid="student" submitOnly={submitOnly} draft={{ title: '燈壞了', description: '不亮', category: 'electric', location: '浴室' }} />);
  await view.findByText('宿舍服務暫時無法使用，請稍後再試。');
  fireEvent.press(view.getByText('重試'));
  expect(await view.findByText('送給宿舍輔導員')).toBeTruthy();
  expect(mockCall.mock.calls.filter(([data]) => data.action === 'config')).toHaveLength(2);
});

test('工單區分載入、失敗、重試與空白結果', async () => {
  let rejectRows!: (reason: Error) => void;
  mockCall.mockImplementation(async (data) => data.action === 'config'
    ? { enabled: true, repairs: false, packages: false }
    : new Promise((_, reject) => { rejectRows = reject; }));
  const view = render(<DormWorkflow schoolId="pu" uid="student" />);
  expect(await view.findByText('正在讀取工單…')).toBeTruthy();
  expect(view.queryByText('目前沒有送給輔導員的工單。')).toBeNull();
  await act(async () => rejectRows(new Error('offline')));
  expect(await view.findByText('工單讀取失敗，請重試。')).toBeTruthy();
  expect(view.queryByText('目前沒有送給輔導員的工單。')).toBeNull();
  mockCall.mockResolvedValue({ repairs: [], leaves: [] });
  fireEvent.press(view.getByText('重試'));
  expect(await view.findByText('目前沒有送給輔導員的工單。')).toBeTruthy();
  expect(view.queryByText('工單讀取失敗，請重試。')).toBeNull();
  expect(view.queryByText('讀取失敗，請重試。')).toBeNull();
});

test('外宿卡說明使用校方名冊且不送出本機棟別與房間', async () => {
  const view = render(<DormWorkflow schoolId="pu" uid="student" building="本機棟別" room="999" />);
  expect(await view.findByText('外宿卡')).toBeTruthy();
  expect(view.queryByText('棟別與寢室依校方住宿名冊帶入')).toBeNull();
  expect(view.queryByText('外宿棟別')).toBeNull();
  expect(view.queryByText('外宿房間')).toBeNull();
  fireEvent.changeText(view.getByLabelText('外宿日期 YYYY-MM-DD'), '2099-01-01');
  fireEvent.changeText(view.getByLabelText('外宿原因'), '返家');
  fireEvent.press(view.getByText('送給輔導員核可'));
  await waitFor(() => expect(mockCall).toHaveBeenCalledWith(expect.objectContaining({ action: 'requestLeave', date: '2099-01-01', reason: '返家' })));
  const payload = mockCall.mock.calls.find(([data]) => data.action === 'requestLeave')![0];
  expect(payload).not.toHaveProperty('building');
  expect(payload).not.toHaveProperty('room');
});

test.each([
  ['manual', true, true],
  ['manual', false, true],
  ['manual', true, false],
  ['timer', true, true],
  ['timer', false, true],
  ['timer', true, false],
] as const)(
  'only the latest row read updates the UI (%s, olderFails=%s, latestFirst=%s)',
  async (source, olderFails, latestFirst) => {
    const polling = jest.spyOn(globalThis, 'setInterval');
    const pending: { resolve: (value: unknown) => void; reject: (reason: Error) => void }[] = [];
    const repair = (title: string) => ({
      repairs: [{ id: title, title, dormitory: 'A', room: '101', dormStatus: 'sent', history: [] }],
      leaves: [],
    });
    try {
      const view = render(<DormWorkflow schoolId="pu" uid="student" />);
      await view.findByText('目前沒有送給輔導員的工單。');
      mockCall.mockImplementation(() => new Promise((resolve, reject) => {
        pending.push({ resolve, reject });
      }));
      fireEvent.press(view.getByText('重新整理'));
      await waitFor(() => expect(pending).toHaveLength(1));
      if (source === 'timer') {
        await act(async () => {
          for (const [tick, ms] of polling.mock.calls) {
            if (ms === 60000 && typeof tick === 'function') tick();
          }
        });
      } else {
        fireEvent.press(view.getByText('重新整理'));
      }
      await waitFor(() => expect(pending).toHaveLength(2));
      const settleOlder = () => olderFails
        ? pending[0].reject(new Error('older request failed'))
        : pending[0].resolve(repair('舊工單'));
      const settleLatest = () => olderFails
        ? pending[1].resolve(repair('新工單'))
        : pending[1].reject(new Error('latest request failed'));
      await act(async () => { (latestFirst ? settleLatest : settleOlder)(); });
      if (!latestFirst) {
        expect(view.getByText('正在讀取工單…')).toBeTruthy();
        expect(view.queryByText('工單讀取失敗，請重試。')).toBeNull();
        expect(view.queryByText('讀取失敗，請重試。')).toBeNull();
      }
      await act(async () => { (latestFirst ? settleOlder : settleLatest)(); });
      expect(view.queryByText('舊工單 · A 101')).toBeNull();
      expect(view.queryByText('正在讀取工單…')).toBeNull();
      if (olderFails) {
        expect(view.getByText('新工單 · A 101')).toBeTruthy();
        expect(view.queryByText('工單讀取失敗，請重試。')).toBeNull();
        expect(view.queryByText('讀取失敗，請重試。')).toBeNull();
      } else {
        expect(view.getByText('工單讀取失敗，請重試。')).toBeTruthy();
        expect(view.queryByText('目前沒有送給輔導員的工單。')).toBeNull();
      }
    } finally {
      polling.mockRestore();
    }
  },
);

test.each([
  ['2026-11-17T15:04:05+08:00', '2026/11/17 15:04:05'],
  ['2026-11-17T17:04:05Z', '2026/11/18 01:04:05'],
])('工單與外宿歷程以台灣時間顯示（%s）', async (instant, expected) => {
  const at = Date.parse(instant);
  mockCall.mockImplementation(async (data) =>
    data.action === 'config'
      ? { enabled: true, repairs: false, packages: false, admin: false }
      : {
          repairs: [{
            id: 'r-time', title: '歷程時間測試', dormitory: 'A', room: '101',
            dormStatus: 'fixed', expectedDate: '2026-11-19',
            history: [{ status: 'fixed', at }],
          }],
          leaves: [{
            id: 'l-time', building: 'A', room: '101', date: '2026-11-18',
            reason: '外宿歷程時間測試', status: 'approved', history: [{ status: 'approved', at }],
          }],
        },
  );
  const view = render(<DormWorkflow schoolId="pu" uid="student" />);
  expect(await view.findByText(`已修好，請確認 · ${expected}`)).toBeTruthy();
  expect(view.getByText(`已核可 · ${expected}`)).toBeTruthy();
  expect(view.getByText('2026-11-18 · A 101 · 已核可')).toBeTruthy();
  expect(view.getByText('預計日期：2026-11-19')).toBeTruthy();
});

const denied = (message: string) =>
  Object.assign(new Error(message), { code: 'functions/permission-denied' });

test('a school membership refusal explains the missing eligibility instead of a service outage', async () => {
  mockCall.mockImplementation(async (data) => {
    if (data.action === 'config') throw denied('User is not an active member of this school');
    return { repairs: [], leaves: [] };
  });
  const view = render(<DormWorkflow schoolId="pu" uid="student" />);
  expect(await view.findByText('這個帳號沒有這所學校的宿舍服務資格')).toBeTruthy();
  expect(view.getByText(/請確認目前選擇的學校，並用該校的 TronClass 帳號重新登入/)).toBeTruthy();
  expect(view.queryByText('宿舍服務暫時無法使用，請稍後再試。')).toBeNull();
  mockCall.mockImplementation(async (data) =>
    data.action === 'config' ? { enabled: true, repairs: false, packages: false } : { repairs: [], leaves: [] });
  fireEvent.press(view.getByText('資格更新後重新確認'));
  expect(await view.findByText('宿舍輔導員服務')).toBeTruthy();
});

test('a connection failure is still a temporary outage with retry', async () => {
  mockCall.mockImplementation(async (data) => {
    if (data.action === 'config') throw Object.assign(new Error('Network request failed'), { code: 'functions/unavailable' });
    return { repairs: [], leaves: [] };
  });
  const view = render(<DormWorkflow schoolId="pu" uid="student" />);
  expect(await view.findByText('宿舍服務暫時無法使用，請稍後再試。')).toBeTruthy();
  expect(view.queryByText('這個帳號沒有這所學校的宿舍服務資格')).toBeNull();
  expect(view.getByText('重試')).toBeTruthy();
});

test('a staff workspace refusal explains the missing counselor assignment instead of a read failure', async () => {
  mockCall.mockImplementation(async (data) => {
    if (data.action === 'config') return { enabled: true, repairs: true, packages: false, admin: false };
    if (data.action === 'workspace') throw denied('需要宿舍服務權限');
    return { repairs: [], leaves: [] };
  });
  const view = render(<DormWorkflow schoolId="pu" uid="staff" initialStaff />);
  expect(await view.findByText('沒有此棟工作權限')).toBeTruthy();
  expect(view.getByText('此帳號尚未取得此棟宿舍輔導員授權。')).toBeTruthy();
  expect(view.getByText('重新確認權限')).toBeTruthy();
  expect(view.queryByText('讀取失敗，請重試。')).toBeNull();
  expect(view.queryByText('無法讀取宿舍紀錄')).toBeNull();
});

test('a staff workspace connection failure is still a read failure', async () => {
  mockCall.mockImplementation(async (data) => {
    if (data.action === 'config') return { enabled: true, repairs: true, packages: false, admin: false };
    if (data.action === 'workspace') throw Object.assign(new Error('INTERNAL'), { code: 'functions/internal' });
    return { repairs: [], leaves: [] };
  });
  const view = render(<DormWorkflow schoolId="pu" uid="staff" initialStaff />);
  expect(await view.findByText('無法讀取宿舍紀錄')).toBeTruthy();
  expect(view.getByText('重新讀取')).toBeTruthy();
  expect(view.queryByText('沒有此棟工作權限')).toBeNull();
});

it('does not claim a return when the server skipped the parcel', async () => {
  mockCall.mockImplementation(async (data) => {
    if (data.action === 'config') return { enabled: true, packages: true };
    if (data.action === 'returnPackage') return { success: false, updated: 0, skipped: 1 };
    return {
      repairs: [],
      leaves: [],
      residents: [],
      packages: [
        { id: 'p8', studentId: '***301', building: 'A', description: '掛號信', location: '服務台', status: 'waiting', arrivedAt: Date.now() - 4 * 86400000 },
      ],
    };
  });
  const view = render(<DormWorkflow schoolId="pu" uid="staff" initialStaff />);
  fireEvent.press(await view.findByText('逾期處理（1）'));
  fireEvent.press(view.getByRole('button', { name: '標記退件：掛號信' }));
  fireEvent.press(view.getByRole('checkbox', { name: '已確認此包裹退件' }));
  fireEvent.press(view.getByRole('button', { name: '確認標記退件' }));
  expect(await view.findByText('包裹未標記退件')).toBeTruthy();
  expect(view.queryByText('包裹已標記退件')).toBeNull();
});

it('uses a new request key once the parcel draft is edited after a failure', async () => {
  let attempts = 0;
  mockCall.mockImplementation(async (data) => {
    if (data.action === 'config') return { enabled: true, packages: true };
    if (data.action === 'registerPackage') {
      attempts += 1;
      if (attempts === 1) throw new Error('連線中斷');
      return { success: true };
    }
    return {
      repairs: [],
      leaves: [],
      packages: [],
      residents: [{ id: 'dw_r', studentId: '***789', name: '重試同學', building: 'A', room: '102' }],
    };
  });
  const view = render(<DormWorkflow schoolId="pu" uid="staff" initialStaff />);
  fireEvent.press(await view.findByRole('button', { name: '登錄包裹' }));
  fireEvent.changeText(view.getByLabelText('學號末三碼或姓名'), '789');
  fireEvent.press(await view.findByText('重試同學 · ***789 · 102'));
  fireEvent.changeText(view.getByLabelText('品名'), '文件袋');
  fireEvent.changeText(view.getByLabelText('領取地點'), '服務台');
  fireEvent.press(view.getByRole('button', { name: '登錄包裹' }));
  expect(await view.findAllByText('登錄包裹未完成')).toBeTruthy();
  fireEvent.changeText(view.getByLabelText('品名'), '紙箱');
  fireEvent.press(view.getByRole('button', { name: '登錄包裹' }));
  expect(await view.findByText('包裹已登錄')).toBeTruthy();
  const keys = mockCall.mock.calls.filter(([d]) => d.action === 'registerPackage').map(([d]) => d.key);
  expect(keys).toHaveLength(2);
  expect(keys[0]).not.toBe(keys[1]);
});

it('filters the waiting list and never names a resident when the masked suffix is shared', async () => {
  mockCall.mockImplementation(async (data) =>
    data.action === 'config'
      ? { enabled: true, packages: true }
      : {
          repairs: [],
          leaves: [],
          residents: [
            { id: 'r1', studentId: '***123', name: '甲同學', building: 'A', room: '101' },
            { id: 'r2', studentId: '***123', name: '乙同學', building: 'A', room: '102' },
          ],
          packages: [
            { id: 'p1', studentId: '***123', building: 'A', description: '紙箱', location: '服務台', status: 'waiting', arrivedAt: Date.now() },
          ],
        },
  );
  const view = render(<DormWorkflow schoolId="pu" uid="staff" initialStaff />);
  expect(await view.findByText('***123 · 紙箱')).toBeTruthy();
  expect(view.queryByText(/甲同學/)).toBeNull();
  fireEvent.changeText(view.getByLabelText('搜尋姓名或學號末三碼'), '不存在');
  expect(view.getByText('沒有符合的待領包裹')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '清除篩選' }));
  expect(view.getByText('***123 · 紙箱')).toBeTruthy();
});

test('staff confirm a repair status change and see the receipt only after the server accepts it (R464–R466)', async () => {
  let reject = true;
  mockCall.mockImplementation(async (data) => {
    if (data.action === 'config') return { enabled: true, repairs: true, role: 'dorm_staff' };
    if (data.action === 'repairStatus') {
      if (reject) throw new Error('連線中斷');
      return { success: true };
    }
    return {
      repairs: [
        { id: 'r1', title: '冷氣無法啟動', dormitory: 'A', room: '302', dormStatus: 'sent', history: [{ status: 'sent', at: 1 }] },
      ],
      leaves: [],
    };
  });
  const view = render(<DormWorkflow schoolId="pu" uid="staff" initialStaff />);
  fireEvent.press(await view.findByText('受理報修工單'));
  expect(view.getByText('狀態變更：已送出 → 輔導員已收到')).toBeTruthy();
  expect(mockCall).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'repairStatus' }));
  fireEvent.press(view.getByText('確認受理'));
  expect(await view.findByText('受理報修工單未完成')).toBeTruthy();
  expect(view.queryByText('報修工單已受理')).toBeNull();
  reject = false;
  fireEvent.press(view.getByText('返回修改'));
  fireEvent.press(view.getByText('確認受理'));
  expect(await view.findByText('報修工單已受理')).toBeTruthy();
});
