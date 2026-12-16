import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DormWorkflow } from './DormWorkflow';
import {
  dormTicketOverdue,
  parseDormResidentsCsv,
  dormWorkflowSummary,
} from '@campus/shared/src/dormWorkflow';
const api = vi.hoisted(() => ({
  call: vi.fn(),
  uid: 'fixture',
  config: { enabled: true, repairs: false, packages: false, admin: false },
  rows: {
    repairs: [] as unknown[],
    leaves: [] as unknown[],
    packages: [],
    residents: [] as {
      id: string;
      studentId: string;
      name: string;
      building: string;
      room: string;
    }[],
  },
}));
vi.mock('@/lib/firebase', () => ({
  getAuth: () => ({ currentUser: { uid: api.uid, getIdToken: async () => 'fixture-id-token' } }),
  getCloudFunctionUrl: () => '/api/fn/dormWorkflow',
}));
function signInAs(uid: string) {
  api.uid = uid;
  return uid;
}
const dialogs = ['showModal', 'close'].map((name) =>
  [name, Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name)] as const);
beforeEach(() => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
  });
  api.uid = 'fixture';
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    expect(url).toBe('/api/fn/dormWorkflow');
    expect(init.headers.Authorization).toBe('Bearer fixture-id-token');
    return { ok: true, json: async () => ({ result: await api.call(JSON.parse(init.body).data) }) };
  }));
  api.config = { enabled: true, repairs: false, packages: false, admin: false };
  api.rows = { repairs: [], leaves: [], packages: [], residents: [] };
  api.call.mockImplementation(async (data) =>
    data.action === 'config'
      ? api.config
      : ['mine', 'workspace'].includes(data.action)
        ? api.rows
        : { success: true, id: 'new-record' },
  );
});
afterEach(() => {
  cleanup();
  for (const [key, descriptor] of dialogs) {
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, key, descriptor);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, key);
  }
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
it('disabled school and guests have no submission or staff controls', async () => {
  api.config.enabled = false;
  const view = render(<DormWorkflow schoolId="pu" uid={signInAs('alice')} />);
  await waitFor(() => expect(api.call).toHaveBeenCalled());
  expect(screen.queryByText('外宿卡')).toBeNull();
  view.rerender(<DormWorkflow schoolId="pu" />);
  expect(screen.queryByText('開啟輔導員工作台')).toBeNull();
});
it('sends the actual draft to the canonical school and submits leave with date/reason', async () => {
  render(
    <DormWorkflow
      schoolId="tw-pu"
      uid={signInAs('alice')}
      building="A"
      room="101"
      draft={{ title: '燈不亮', category: 'electric', description: '無法開啟', location: '浴室' }}
    />,
  );
  fireEvent.click(await screen.findByText('送給宿舍輔導員'));
  expect(screen.getByRole('dialog', { name: '確認送給輔導員' }).textContent).toContain('燈不亮');
  expect(api.call.mock.calls.some(([row]) => row.action === 'submitRepair')).toBe(false);
  fireEvent.click(screen.getByText('確認送出報修'));
  await waitFor(() =>
    expect(api.call).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'submitRepair',
        schoolId: 'pu',
        title: '燈不亮',
        description: '浴室\n無法開啟',
        building: 'A',
        room: '101',
      }),
    ),
  );
  await waitFor(() =>
    expect((screen.getByText('送給輔導員核可') as HTMLButtonElement).disabled).toBe(false),
  );
  fireEvent.change(screen.getByLabelText('外宿日期 YYYY-MM-DD'), {
    target: { value: '2099-01-01' },
  });
  fireEvent.change(screen.getByLabelText('外宿原因'), { target: { value: '返家' } });
  fireEvent.click(screen.getByText('送給輔導員核可'));
  expect(screen.getByRole('dialog', { name: '確認外宿申請' }).textContent).toContain('返家');
  fireEvent.click(screen.getByText('確認送出申請'));
  await waitFor(() =>
    expect(api.call).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'requestLeave', date: '2099-01-01', reason: '返家' }),
    ),
  );
});
it('shows formal timeline, school reference and reopens the same ticket', async () => {
  api.rows.repairs = [
    {
      id: 'r1',
      title: '燈不亮',
      dormitory: 'A',
      room: '101',
      dormStatus: 'fixed',
      schoolReference: 'A123',
      history: [
        { status: 'sent', at: 1 },
        { status: 'fixed', at: 2 },
      ],
    },
  ];
  render(<DormWorkflow schoolId="pu" uid={signInAs('alice')} />);
  expect(await screen.findByText('學校單號 A123')).toBeTruthy();
  expect(screen.queryByText(/（輔導員填）/)).toBeNull();
  fireEvent.click(screen.getByText('還沒修好'));
  await waitFor(() =>
    expect(api.call).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'repairStatus', id: 'r1', status: 'sent' }),
    ),
  );
});
it('staff sees grouped tickets and stores receipt plus repair metadata', async () => {
  api.config.repairs = true;
  api.rows.repairs = [
    {
      id: 'r1',
      title: '燈不亮',
      dormitory: 'A',
      room: '101',
      dormStatus: 'sent',
      history: [{ status: 'sent', at: 1 }],
    },
  ];
  render(<DormWorkflow schoolId="pu" uid={signInAs('staff')} />);
  fireEvent.click(await screen.findByText('開啟輔導員工作台'));
  await screen.findByText('學校單號（選填）');
  fireEvent.change(screen.getByLabelText('學校單號（選填）'), { target: { value: 'A123' } });
  fireEvent.click(screen.getByText('輔導員已收到', { selector: 'button' }));
  await waitFor(() =>
    expect(api.call).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'repairStatus',
        id: 'r1',
        status: 'received',
        schoolReference: 'A123',
      }),
    ),
  );
});
it('marks a ticket the resident reopened after a fix (R478D)', async () => {
  api.config.repairs = true;
  api.rows.repairs = [
    {
      id: 'r1', title: '燈不亮', dormitory: 'A', room: '101', dormStatus: 'sent',
      history: [{ status: 'sent', at: 1 }, { status: 'fixed', at: 2 }, { status: 'sent', at: 3 }],
    },
  ];
  render(<DormWorkflow schoolId="pu" uid={signInAs('staff')} />);
  fireEvent.click(await screen.findByText('開啟輔導員工作台'));
  expect(await screen.findByText('住戶回報仍未修好')).toBeTruthy();
});
it('parses CSV strictly, counts workdays after reopen and exports counts without personal data', () => {
  expect(parseDormResidentsCsv('學號,棟,房,床\n123,A,101,1')).toEqual([
    { studentId: '123', building: 'A', room: '101', bed: '1' },
  ]);
  expect(() => parseDormResidentsCsv('123,A,101,1\n123,A,101,2')).toThrow();
  expect(
    dormTicketOverdue(
      {
        id: '1',
        title: '燈',
        description: '',
        dormitory: 'A',
        room: '101',
        dormStatus: 'sent',
        history: [
          { status: 'sent', at: Date.parse('2026-11-02T00:00:00+08:00') },
          { status: 'sent', at: Date.parse('2026-11-13T00:00:00+08:00') },
        ],
      },
      Date.parse('2026-11-16T00:00:00+08:00'),
    ),
  ).toBe(false);
  expect(
    dormWorkflowSummary({ repairs: [], leaves: [], residents: [], packages: [] }),
  ).not.toContain('學號');
});

it('keeps history read-only after school disables the workflow', async () => {
  api.config.enabled = false;
  api.rows.repairs = [
    {
      id: 'r',
      title: '歷史報修',
      dormitory: 'A',
      room: '101',
      dormStatus: 'fixed',
      history: [{ status: 'fixed', at: 1 }],
    },
  ];
  const onRepairs = vi.fn();
  render(<DormWorkflow schoolId="pu" uid={signInAs('alice')} onOwnRepairsChange={onRepairs} />);
  await waitFor(() =>
    expect(onRepairs).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'r', official: true, status: 'fixed' }),
    ]),
  );
  expect(await screen.findByText('歷史報修 · A 101')).toBeTruthy();
  expect(screen.queryByText('還沒修好')).toBeNull();
  expect(screen.queryByText('送給輔導員核可')).toBeNull();
  expect(screen.queryByText('開啟輔導員工作台')).toBeNull();
});
it('requires a fresh resident selection after changing parcel search', async () => {
  api.config.packages = true;
  api.rows.residents = [
    { id: 'dw_roster', studentId: '***123', name: '小明', building: 'A', room: '101' },
  ];
  render(<DormWorkflow schoolId="pu" uid={signInAs('staff')} initialStaff />);
  const search = await screen.findByLabelText('學號末三碼或姓名（本棟住宿生）');
  fireEvent.change(search, { target: { value: '123' } });
  fireEvent.click(await screen.findByText('***123 小明 A 101'));
  expect((screen.getByText('登錄包裹') as HTMLButtonElement).disabled).toBe(false);
  fireEvent.change(search, { target: { value: '456' } });
  expect((screen.getByText('登錄包裹') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByText('登錄包裹'));
  expect(api.call.mock.calls.some(([d]) => d.action === 'registerPackage')).toBe(false);
});

it('re-evaluates capabilities on account and school changes and ignores old responses', async () => {
  let resolveOld!: (value: unknown) => void;
  const view = render(<DormWorkflow schoolId="pu" uid={signInAs('alice')} />);
  await screen.findByText('宿舍輔導員服務');
  api.call.mockImplementation(async (data) => {
    if (data.action !== 'config') return api.rows;
    if (data.schoolId === 'pu')
      return new Promise((resolve) => {
        resolveOld = resolve;
      });
    return api.config;
  });
  view.rerender(<DormWorkflow schoolId="pu" uid={signInAs('bob')} />);
  expect(screen.queryByText('送給輔導員核可')).toBeNull();
  await waitFor(() => expect(resolveOld).toBeTypeOf('function'));
  view.rerender(<DormWorkflow schoolId="ntnu" uid={signInAs('bob')} />);
  await waitFor(() => expect(api.call).toHaveBeenCalledWith({ action: 'mine', schoolId: 'ntnu' }));
  resolveOld({ enabled: false });
  await waitFor(() => expect(screen.getByText('宿舍輔導員服務')).toBeTruthy());
  view.rerender(<DormWorkflow schoolId="ntnu" uid={signInAs('carol')} />);
  await waitFor(() =>
    expect(api.call.mock.calls.filter(([d]) => d.action === 'config')).toHaveLength(4),
  );
  expect(screen.getByText('宿舍輔導員服務')).toBeTruthy();
});

it.each([false, true])(
  'tonight summary uses own leaves across staff switches (own approved=%s)',
  async (approved) => {
    const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    const own = {
      repairs: [],
      leaves: approved
        ? [{ id: 'own', date: today, status: 'approved', history: [], reason: '本人返家' }]
        : [],
    };
    api.call.mockImplementation(async (data) =>
      data.action === 'config'
        ? { enabled: true, repairs: true }
        : data.action === 'mine'
          ? own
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
    const onTonight = vi.fn();
    render(<DormWorkflow schoolId="pu" uid={signInAs('staff')} onTonightLeaveChange={onTonight} />);
    await waitFor(() => expect(onTonight).toHaveBeenLastCalledWith(approved));
    fireEvent.click(await screen.findByText('開啟輔導員工作台'));
    await waitFor(() =>
      expect(api.call).toHaveBeenCalledWith({ action: 'workspace', schoolId: 'pu' }),
    );
    fireEvent.click(screen.getByRole('button', { name: '外宿申請' }));
    expect(await screen.findByText('其他住宿生返家')).toBeTruthy();
    expect(onTonight).toHaveBeenLastCalledWith(approved);
    fireEvent.click(screen.getByText('回學生服務'));
    await waitFor(() => expect(screen.getByText('開啟輔導員工作台')).toBeTruthy());
    expect(onTonight).toHaveBeenLastCalledWith(approved);
  },
);

it.each([true, false])('resident withdrawal reads the final decision when the reviewer acts first=%s', async (reviewed) => {
  let status = 'pending';
  api.call.mockImplementation(async (data) => {
    if (data.action === 'config') return { enabled: true, repairs: false, packages: false };
    if (data.action === 'withdrawLeave') {
      expect(data.id).toBe('my-leave');
      status = reviewed ? 'approved' : 'withdrawn';
      if (reviewed) throw new Error('這筆申請已審核，無法撤回。');
      return { success: true };
    }
    return { leaves: [{ id: 'my-leave', date: '2099-03-08', building: 'A', room: '101', status, reason: '返家', history: [] }] };
  });
  render(<DormWorkflow schoolId="pu" uid={signInAs('student')} />);
  fireEvent.click(await screen.findByRole('button', { name: '撤回外宿申請' }));
  expect(await screen.findByText(`2099-03-08 · A 101 · ${reviewed ? '已核可' : '已撤回'}`)).toBeTruthy();
  expect(screen.queryByRole('button', { name: '撤回外宿申請' })).toBeNull();
  expect(api.call.mock.calls.filter(([input]) => input.action === 'withdrawLeave')).toHaveLength(1);
});

it('authorized leave reviewers see applicant name and only masked student ID', async () => {
  api.config.repairs = true;
  api.rows.leaves = [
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
  ];
  render(<DormWorkflow schoolId="pu" uid={signInAs('staff')} initialStaff />);
  fireEvent.click(await screen.findByRole('button', { name: '外宿申請' }));
  expect(await screen.findByText('申請人：王同學 · 學號 ***456')).toBeTruthy();
  expect(screen.queryByText('撤回外宿申請')).toBeNull();
  fireEvent.click(screen.getByText('核可外宿'));
  expect(screen.getByRole('dialog', { name: '確認核可外宿申請' }).textContent).toContain('***456');
  expect(api.call.mock.calls.some(([row]) => row.action === 'decideLeave')).toBe(false);
  fireEvent.click(screen.getByText('確認核可'));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith(
    expect.objectContaining({ action: 'decideLeave', id: 'leave', status: 'approved' }),
  ));
  expect(screen.queryByText('123456')).toBeNull();
});
it('loads the next workspace page with server cursors', async () => {
  api.config.repairs = true;
  const cursors = { leaves: 'last-row' };
  api.call.mockImplementation(async (data) =>
    data.action === 'config'
      ? api.config
      : {
          ...api.rows,
          nextCursors: data.cursors ? { leaves: null } : cursors,
        },
  );
  render(<DormWorkflow schoolId="pu" uid={signInAs('staff')} initialStaff />);
  fireEvent.click(await screen.findByText('載入更多紀錄'));
  await waitFor(() =>
    expect(api.call).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'workspace', cursors }),
    ),
  );
  await waitFor(() => expect(screen.queryByText('載入更多紀錄')).toBeNull());
  fireEvent.click(screen.getByText('包含已結案及已處理紀錄'));
  await waitFor(() =>
    expect(api.call).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'workspace', includeHistory: true }),
    ),
  );
});

it('blocks partial statistics until all 51 records have loaded', async () => {
  const polling = vi.spyOn(globalThis, 'setInterval');
  const parcel = (i: number) => ({
    id: String(i),
    building: 'A',
    status: 'waiting',
    description: '包裹',
    location: '管理室',
  });
  api.call.mockImplementation(async (data) =>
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
  render(<DormWorkflow schoolId="pu" uid={signInAs('admin')} initialStaff />);
  const button = await screen.findByRole('button', { name: '匯出宿舍統計' });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByText('輔導員帳號 UID')).toBeNull();
  expect(screen.queryByText('值班棟別（授權時必填，多棟以逗號分隔）')).toBeNull();
  expect(screen.queryByText('授予包裹及報修權限')).toBeNull();
  expect(screen.queryByText('移除宿舍服務權限')).toBeNull();
  expect(screen.getByText('請先載入全部紀錄，再查看或匯出完整統計。')).toBeTruthy();
  expect(screen.getByText('尚未載入完整宿舍統計')).toBeTruthy();
  expect(await screen.findByRole('button', { name: '載入剩餘紀錄' })).toBeTruthy();
  fireEvent.click(await screen.findByText('載入更多紀錄'));
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  expect(screen.getByText(/"A","51","0","0"/)).toBeTruthy();
  expect(screen.getByText('完整宿舍統計')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '載入剩餘紀錄' })).toBeNull();
  const createObjectURL = vi.fn(() => 'blob:summary');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }));
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  fireEvent.click(button);
  expect(await screen.findByText('宿舍統計已準備完成。')).toBeTruthy();
  expect(createObjectURL).toHaveBeenCalledOnce();
  click.mockRestore();
  const count = api.call.mock.calls.length;
  await act(async () => {
    for (const [tick, ms] of polling.mock.calls) {
      if (ms === 60000 && typeof tick === 'function') tick();
    }
  });
  expect(api.call.mock.calls.length).toBe(count);
  expect(screen.getByText(/"A","51","0","0"/)).toBeTruthy();
  polling.mockRestore();
});

it.each([
  ['宿舍管理室', '已登錄，學生開啟 nuni 宿舍頁即可看到。'],
  ['校內郵局', '已登錄。此類郵件請學生依領取地點通知領取，不會顯示在學生的宿舍包裹清單。'],
  ['掛號領取處', '已登錄。此類郵件請學生依領取地點通知領取，不會顯示在學生的宿舍包裹清單。'],
  ['第一宿舍收發室', '已登錄。此類郵件請學生依領取地點通知領取，不會顯示在學生的宿舍包裹清單。'],
  ['Post Office', '已登錄。此類郵件請學生依領取地點通知領取，不會顯示在學生的宿舍包裹清單。'],
])('registers the selected masked resident and reports parcel visibility at %s', async (location, notice) => {
  api.config.packages = true;
  api.rows.residents = [
    {
      id: 'dw_synthetic_resident',
      studentId: '***456',
      name: '合成同學',
      building: 'A',
      room: '101',
    },
  ];
  render(<DormWorkflow schoolId="pu" uid={signInAs('staff')} initialStaff />);
  fireEvent.change(await screen.findByLabelText('學號末三碼或姓名（本棟住宿生）'), {
    target: { value: '456' },
  });
  fireEvent.click(await screen.findByText('***456 合成同學 A 101'));
  fireEvent.change(screen.getByLabelText('領取地點'), { target: { value: location } });
  fireEvent.click(screen.getByText('登錄包裹'));
  await waitFor(() =>
    expect(api.call).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'registerPackage', studentId: 'dw_synthetic_resident', location }),
    ),
  );
  expect(await screen.findByText(notice)).toBeTruthy();
});

it('resolves ticket photos through the authorized backend only on request', async () => {
  api.rows.repairs = [
    {
      id: 'dw_photo',
      title: '合成報修',
      dormitory: 'A',
      room: '101',
      dormStatus: 'sent',
      history: [],
      images: ['0'],
    },
  ];
  const original = api.call.getMockImplementation()!;
  api.call.mockImplementation(async (data) =>
    data.action === 'repairPhoto' ? { url: 'https://signed.invalid/random' } : original(data),
  );
  render(<DormWorkflow schoolId="pu" uid={signInAs('student')} />);
  const button = await screen.findByText('查看報修照片 1');
  expect(screen.queryByRole('img')).toBeNull();
  fireEvent.click(button);
  await waitFor(() =>
    expect(api.call).toHaveBeenCalledWith({
      schoolId: 'pu',
      action: 'repairPhoto',
      id: 'dw_photo',
      index: 0,
    }),
  );
  expect((await screen.findByRole('img')).getAttribute('src')).toBe(
    'https://signed.invalid/random',
  );
});

it('完整學號查詢可選取遮罩住宿生，並顯示零筆核銷結果', async () => {
  api.config.packages = true;
  api.call.mockImplementation(async (data) =>
    data.action === 'config'
      ? api.config
      : data.action === 'findResident'
        ? {
            residents: [
              { id: 'dw_found', studentId: '***456', name: '查詢同學', building: 'A', room: '101' },
            ],
          }
        : data.action === 'collectPackages'
          ? { success: false, updated: 0, skipped: 1 }
          : ['mine', 'workspace'].includes(data.action)
            ? api.rows
            : { success: true, id: 'new-record' },
  );
  render(<DormWorkflow schoolId="pu" uid={signInAs('staff')} initialStaff />);
  fireEvent.change(await screen.findByLabelText('學號末三碼或姓名（本棟住宿生）'), {
    target: { value: 'SYNTHETIC123456' },
  });
  const lookup = screen.getByRole('button', { name: '以完整學號查詢' }) as HTMLButtonElement;
  await waitFor(() => expect(lookup.disabled).toBe(false));
  fireEvent.click(lookup);
  fireEvent.click(await screen.findByText('***456 查詢同學 A 101'));
  fireEvent.click(screen.getByText('登錄包裹'));
  await waitFor(() =>
    expect(api.call).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'registerPackage', studentId: 'dw_found' }),
    ),
  );
  await waitFor(() =>
    expect(screen.getByText('已核對姓名與學號・全部核銷').closest('button')?.disabled).toBe(false),
  );
  fireEvent.change(screen.getByLabelText('核對學生領取碼上的學號'), { target: { value: 'wrong' } });
  fireEvent.click(screen.getByText('已核對姓名與學號・全部核銷'));
  fireEvent.click(screen.getByText('確認核銷'));
  expect(await screen.findByText('未核銷任何包裹，跳過 1 件。')).toBeTruthy();
});

it('updates the overdue parcel list when a waiting parcel reaches three days', async () => {
  const arrivedAt = Date.UTC(2026, 10, 12);
  let now = arrivedAt + 3 * 86400000 - 30000;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  const polling = vi.spyOn(globalThis, 'setInterval');
  api.config.packages = true;
  api.call.mockImplementation(async (data) =>
    data.action === 'config'
      ? api.config
      : {
          ...api.rows,
          packages: [
            {
              id: 'p1',
              studentId: 's1',
              status: 'waiting',
              arrivedAt,
              description: '門檻測試包裹',
              location: '管理室',
            },
          ],
        },
  );
  try {
    const view = render(<DormWorkflow schoolId="pu" uid={signInAs('staff')} initialStaff />);
    await screen.findByText('逾期清單');
    expect(screen.queryByText(/每日 21:00 值班檢查/)).toBeNull();
    expect(screen.queryByText(/以下僅列末三碼相符的包裹/)).toBeNull();
    expect(screen.queryByRole('button', { name: '標記退件' })).toBeNull();
    now += 60000;
    await act(async () => {
      for (const [tick, ms] of polling.mock.calls) {
        if (ms === 60000 && typeof tick === 'function') tick();
      }
    });
    expect(screen.getByRole('button', { name: '標記退件' })).toBeTruthy();
    view.unmount();
  } finally {
    clock.mockRestore();
    polling.mockRestore();
  }
});

it.each([false, true])('failed config hides all official forms (submitOnly=%s)', async (submitOnly) => {
  api.call.mockRejectedValue(new Error('unavailable'));
  render(<DormWorkflow schoolId="pu" uid={signInAs('alice')} submitOnly={submitOnly} />);
  expect(await screen.findByText('宿舍服務暫時無法使用，請稍後再試。')).toBeTruthy();
  expect(screen.queryByText('送給宿舍輔導員')).toBeNull();
  expect(screen.queryByText('送給輔導員核可')).toBeNull();
  expect(screen.queryByLabelText('外宿原因')).toBeNull();
});

it.each([undefined, 0, 1])('reports only confirmed provider acceptance (%s accepted)', async (acceptedRecipients) => {
    let pending = acceptedRecipients === 1;
  api.config.packages = true;
  api.call.mockImplementation(async (data) =>
    data.action === 'config'
      ? api.config
      : ['mine', 'workspace'].includes(data.action)
        ? api.rows
        : pending ? { success: true, id: 'announcement', acceptedRecipients: 0, recipients: 1, pendingRecipients: 1 }
          : { success: true, id: 'announcement', delivered: 1, acceptedRecipients, recipients: 1 },
  );
  render(<DormWorkflow schoolId="pu" uid={signInAs('staff')} />);
  fireEvent.click(await screen.findByText('開啟輔導員工作台'));
  fireEvent.click(await screen.findByText('住戶名冊'));
  fireEvent.click(await screen.findByRole('button', { name: '確認內容' }));
  expect(screen.getByRole('alert').textContent).toBe('請填寫要發布公告的棟別。');
  expect(screen.queryByText('確認發布本棟公告')).toBeNull();
  fireEvent.change(screen.getByLabelText('公告棟別'), { target: { value: 'A' } });
  fireEvent.change(screen.getByLabelText('公告標題'), { target: { value: '停水' } });
  fireEvent.change(screen.getByLabelText('公告內容'), { target: { value: '週三上午施工' } });
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '確認發布本棟公告' }));
  if (pending) {
    await screen.findByText('公告已發布。名冊共 1 人，推播服務已受理 0 人。還有 1 人待處理。');
    await waitFor(() => expect((screen.getByText('繼續傳送待處理的推播') as HTMLButtonElement).disabled).toBe(false));
    pending = false;
    fireEvent.click(screen.getByText('繼續傳送待處理的推播'));
    await waitFor(() => expect(api.call.mock.calls.filter(([row]) => row.action === 'announce')).toHaveLength(3));
    const [first, continued, retry] = api.call.mock.calls.filter(([row]) => row.action === 'announce');
    expect(continued[0].key).toBe(first[0].key);
      expect(retry[0].key).toBe(first[0].key);
  }
  expect(
    await screen.findByText(acceptedRecipients === undefined ? '公告已發布，可在宿舍頁查看。推播結果尚未確認。'
        : acceptedRecipients ? '公告已發布。名冊共 1 人，推播服務已受理其中 1 人的通知。' : '公告已發布，目前沒有推播受理紀錄。'),
  ).toBeTruthy();
});

it.each([false, true])('設定查詢失敗可重試並重新開啟服務（submitOnly=%s）', async (submitOnly) => {
  api.call.mockRejectedValueOnce(new Error('offline'));
  render(<DormWorkflow schoolId="pu" uid={signInAs('student')} submitOnly={submitOnly} draft={{ title: '燈壞了', description: '不亮', category: 'electric', location: '浴室' }} />);
  await screen.findByText('宿舍服務暫時無法使用，請稍後再試。');
  fireEvent.click(screen.getByText('重試'));
  expect(await screen.findByText('送給宿舍輔導員')).toBeTruthy();
  expect(api.call.mock.calls.filter(([data]) => data.action === 'config')).toHaveLength(2);
});

it('工單區分載入、失敗、重試與空白結果', async () => {
  let rejectRows!: (reason: Error) => void;
  api.call.mockImplementation(async (data) => data.action === 'config'
    ? { enabled: true, repairs: false, packages: false }
    : new Promise((_, reject) => { rejectRows = reject; }));
  render(<DormWorkflow schoolId="pu" uid={signInAs('student')} />);
  expect(await screen.findByText('正在讀取工單…')).toBeTruthy();
  expect(screen.queryByText('目前沒有送給輔導員的工單。')).toBeNull();
  await waitFor(() =>
    expect(api.call).toHaveBeenCalledWith(expect.objectContaining({ action: 'mine', schoolId: 'pu' })),
  );
  await act(async () => rejectRows(new Error('offline')));
  expect(await screen.findByText('工單讀取失敗，請重試。')).toBeTruthy();
  expect(screen.queryByText('目前沒有送給輔導員的工單。')).toBeNull();
  api.call.mockResolvedValue({ repairs: [], leaves: [] });
  fireEvent.click(screen.getByText('重試'));
  expect(await screen.findByText('目前沒有送給輔導員的工單。')).toBeTruthy();
  expect(screen.queryByText('工單讀取失敗，請重試。')).toBeNull();
  expect(screen.queryByText('讀取失敗，請重試。')).toBeNull();
});

it('外宿卡說明使用校方名冊且不送出本機棟別與房間', async () => {
  render(<DormWorkflow schoolId="pu" uid={signInAs('student')} building="本機棟別" room="999" />);
  expect(await screen.findByText('外宿卡')).toBeTruthy();
  expect(screen.queryByText('棟別與寢室依校方住宿名冊帶入')).toBeNull();
  expect(screen.queryByText('外宿棟別')).toBeNull();
  expect(screen.queryByText('外宿房間')).toBeNull();
  fireEvent.change(screen.getByLabelText('外宿日期 YYYY-MM-DD'), { target: { value: '2099-01-01' } });
  fireEvent.change(screen.getByLabelText('外宿原因'), { target: { value: '返家' } });
  fireEvent.click(screen.getByText('送給輔導員核可'));
  expect(screen.getByRole('dialog', { name: '確認外宿申請' }).textContent).toContain('返家');
  fireEvent.click(screen.getByText('確認送出申請'));
  await waitFor(() => expect(api.call).toHaveBeenCalledWith(expect.objectContaining({ action: 'requestLeave', date: '2099-01-01', reason: '返家' })));
  const payload = api.call.mock.calls.find(([data]) => data.action === 'requestLeave')![0];
  expect(payload).not.toHaveProperty('building');
  expect(payload).not.toHaveProperty('room');
});

it.each([false, true])('非輔導員開啟工作台顯示權限或未開通狀態（enabled=%s）', async (enabled) => {
  api.config.enabled = enabled;
  render(<DormWorkflow schoolId="pu" uid={signInAs('student')} initialStaff residentHref="/dormitory?schoolId=pu" />);
  expect(
    await screen.findByText(enabled ? '沒有此棟工作權限' : '本校宿舍服務尚未開通'),
  ).toBeTruthy();
  expect(
    screen.getByText(
      enabled ? '存取狀態：此帳號尚未取得此棟宿舍輔導員授權。' : '服務狀態：校方尚未啟用此項宿舍工作流程。',
    ),
  ).toBeTruthy();
  expect(screen.getByRole('link', { name: '宿舍服務' }).getAttribute('href')).toBe('/dormitory?schoolId=pu');
  expect(screen.queryByText(/此頁供宿舍輔導員使用/)).toBeNull();
  expect(screen.queryByText('開啟輔導員工作台')).toBeNull();
});

it.each([
  ['manual', true, true],
  ['manual', false, true],
  ['manual', true, false],
  ['timer', true, true],
  ['timer', false, true],
  ['timer', true, false],
] as const)(
  'only the latest row read updates the UI (%s, olderFails=%s, latestFirst=%s)',
  async (source, olderFails, latestFirst) => {
    const polling = vi.spyOn(globalThis, 'setInterval');
    const pending: { resolve: (value: unknown) => void; reject: (reason: Error) => void }[] = [];
    const repair = (title: string) => ({
      repairs: [{ id: title, title, dormitory: 'A', room: '101', dormStatus: 'sent', history: [] }],
      leaves: [],
    });
    try {
      render(<DormWorkflow schoolId="pu" uid={signInAs('student')} />);
      await screen.findByText('目前沒有送給輔導員的工單。');
      api.call.mockImplementation(() => new Promise((resolve, reject) => {
        pending.push({ resolve, reject });
      }));
      fireEvent.click(screen.getByText('重新整理'));
      await waitFor(() => expect(pending).toHaveLength(1));
      if (source === 'timer') {
        await act(async () => {
          for (const [tick, ms] of polling.mock.calls) {
            if (ms === 60000 && typeof tick === 'function') tick();
          }
        });
      } else {
        fireEvent.click(screen.getByText('重新整理'));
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
        expect(screen.getByText('正在讀取工單…')).toBeTruthy();
        expect(screen.queryByText('工單讀取失敗，請重試。')).toBeNull();
        expect(screen.queryByText('讀取失敗，請重試。')).toBeNull();
      }
      await act(async () => { (latestFirst ? settleOlder : settleLatest)(); });
      expect(screen.queryByText('舊工單 · A 101')).toBeNull();
      expect(screen.queryByText('正在讀取工單…')).toBeNull();
      if (olderFails) {
        expect(screen.getByText('新工單 · A 101')).toBeTruthy();
        expect(screen.queryByText('工單讀取失敗，請重試。')).toBeNull();
        expect(screen.queryByText('讀取失敗，請重試。')).toBeNull();
      } else {
        expect(screen.getByText('工單讀取失敗，請重試。')).toBeTruthy();
        expect(screen.queryByText('目前沒有送給輔導員的工單。')).toBeNull();
      }
    } finally {
      polling.mockRestore();
    }
  },
);

it.each([
  ['2026-11-17T15:04:05+08:00', '2026/11/17 15:04:05'],
  ['2026-11-17T17:04:05Z', '2026/11/18 01:04:05'],
])('工單與外宿歷程以台灣時間顯示（%s）', async (instant, expected) => {
  const at = Date.parse(instant);
  api.rows.repairs = [{
    id: 'r-time', title: '歷程時間測試', dormitory: 'A', room: '101',
    dormStatus: 'fixed', expectedDate: '2026-11-19',
    history: [{ status: 'fixed', at }],
  }];
  api.rows.leaves = [{
    id: 'l-time', building: 'A', room: '101', date: '2026-11-18',
    reason: '外宿歷程時間測試', status: 'approved', history: [{ status: 'approved', at }],
  }];
  render(<DormWorkflow schoolId="pu" uid={signInAs('alice')} />);
  expect(await screen.findByText(`已修好，請確認 · ${expected}`)).toBeTruthy();
  expect(screen.getByText(`已核可 · ${expected}`)).toBeTruthy();
  expect(screen.getByText('2026-11-18 · A 101 · 已核可')).toBeTruthy();
  expect(screen.getByText('預計日期：2026-11-19')).toBeTruthy();
});

it('keeps staff tools closed until the Firebase account matches the screen', async () => {
  api.config.repairs = true;
  api.uid = 'other-user';
  render(<DormWorkflow schoolId="pu" uid="staff" initialStaff />);
  expect(screen.getByText('登入帳號已變更，請重新確認宿舍服務。')).toBeTruthy();
  expect(screen.queryByText('宿舍服務台')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  api.uid = 'staff';
  fireEvent.click(screen.getByRole('button', { name: '重試' }));
  expect(await screen.findByText('宿舍服務台')).toBeTruthy();
});

it('does not submit a displayed resident’s leave under a different Firebase account', async () => {
  render(<DormWorkflow schoolId="pu" uid={signInAs('alice')} />);
  fireEvent.change(await screen.findByLabelText('外宿日期 YYYY-MM-DD'), { target: { value: '2099-01-01' } });
  fireEvent.change(screen.getByLabelText('外宿原因'), { target: { value: '返家' } });
  const submit = screen.getByText('送給輔導員核可');
  api.uid = 'bob';
  fireEvent.click(submit);
  expect(await screen.findByText('登入帳號已變更，請重新確認宿舍服務。')).toBeTruthy();
  expect(api.call.mock.calls.some(([data]) => data.action === 'requestLeave')).toBe(false);
});

it('discards a repair photo URL when Firebase changes while reading the photo', async () => {
  api.rows.repairs = [{ id: 'photo', title: '照片工單', dormitory: 'A', room: '101', dormStatus: 'sent', history: [], images: ['0'] }];
  let finish!: (value: unknown) => void;
  const original = api.call.getMockImplementation()!;
  api.call.mockImplementation((data) => data.action === 'repairPhoto'
    ? new Promise((resolve) => { finish = resolve; }) : original(data));
  render(<DormWorkflow schoolId="pu" uid={signInAs('alice')} />);
  fireEvent.click(await screen.findByRole('button', { name: '查看報修照片 1' }));
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  api.uid = 'bob';
  await act(async () => finish({ url: 'https://signed.invalid/private' }));
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.getByText('無法讀取照片，請重新整理確認權限')).toBeTruthy();
});

it.each(['account', 'school'])('drops a selection made after the file picker’s %s changed', async (scope) => {
  const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
  const read = vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function (this: FileReader) {
    Object.defineProperty(this, 'result', { value: 'data:image/jpeg;base64,dGVzdA==' });
    this.dispatchEvent(new Event('load'));
  });
  try {
    const draft = { title: '維修', description: '門鎖損壞', category: '其他', location: '宿舍' };
    const view = render(<DormWorkflow schoolId="pu" uid={signInAs('alice')} draft={draft} />);
    fireEvent.click(await screen.findByRole('button', { name: '新增照片（0/3）' }));
    expect(click).toHaveBeenCalledOnce();
    const picker = click.mock.contexts[0];
    if (!(picker instanceof HTMLInputElement)) throw new Error('Expected the photo picker to be an input');
    expect(picker.type).toBe('file');
    if (scope === 'account') api.uid = 'bob';
    else view.rerender(<DormWorkflow schoolId="ntnu" uid="alice" draft={draft} />);
    Object.defineProperty(picker, 'files', { value: [new File(['test'], 'door.jpg', { type: 'image/jpeg' })] });
    await act(async () => { fireEvent.change(picker); });
    expect(read).toHaveBeenCalledOnce();
    if (scope === 'account') await screen.findByText('登入帳號已變更，請重新確認宿舍服務。');
    else await screen.findByRole('button', { name: '新增照片（0/3）' });
    expect(api.call.mock.calls.some(([data]) => data.action === 'uploadPhoto')).toBe(false);
    expect(screen.queryByText('照片 1 已上傳')).toBeNull();
  } finally {
    read.mockRestore();
    click.mockRestore();
  }
});

it('drops late staff publication receipts and stops the remaining sends after an account change', async () => {
  api.config.packages = true;
  let finish!: (value: unknown) => void;
  const original = api.call.getMockImplementation()!;
  api.call.mockImplementation((data) => data.action === 'announce'
    ? new Promise((resolve) => { finish = resolve; }) : original(data));
  render(<DormWorkflow schoolId="pu" uid={signInAs('staff')} initialStaff />);
  fireEvent.click(await screen.findByRole('button', { name: '住戶名冊' }));
  fireEvent.change(screen.getByLabelText('公告棟別'), { target: { value: 'A' } });
  fireEvent.change(screen.getByLabelText('公告標題'), { target: { value: '供水' } });
  fireEvent.change(screen.getByLabelText('公告內容'), { target: { value: '住宿公告' } });
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '確認發布本棟公告' }));
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  api.uid = 'bob';
  await act(async () => finish({ recipients: 2, acceptedRecipients: 1, pendingRecipients: 1 }));
  expect(screen.getByText('登入帳號已變更，請重新確認宿舍服務。')).toBeTruthy();
  expect(screen.queryByText(/公告已發布/)).toBeNull();
  expect(api.call.mock.calls.filter(([row]) => row.action === 'announce')).toHaveLength(1);
});

function respondWith(failure: (data: { action: string }) => { status: number; code: string; message: string } | null) {
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    const data = JSON.parse(init.body).data;
    const error = failure(data);
    if (error)
      return { ok: false, status: error.status, json: async () => ({ error: { status: error.code, message: error.message } }) };
    return { ok: true, json: async () => ({ result: await api.call(data) }) };
  }));
}

it('a school membership refusal explains the missing eligibility instead of a service outage', async () => {
  respondWith((data) => data.action === 'config'
    ? { status: 403, code: 'PERMISSION_DENIED', message: 'User is not an active member of this school' }
    : null);
  render(<DormWorkflow schoolId="pu" uid={signInAs('alice')} />);
  expect(await screen.findByText('這個帳號沒有這所學校的宿舍服務資格')).toBeTruthy();
  expect(screen.getByText(/請確認目前選擇的學校，並用該校的 TronClass 帳號重新登入/)).toBeTruthy();
  expect(screen.queryByText('宿舍服務暫時無法使用，請稍後再試。')).toBeNull();
  // 校方調整資格後可以重新確認，不必重新整理整頁。
  respondWith(() => null);
  fireEvent.click(screen.getByRole('button', { name: '資格更新後重新確認' }));
  expect(await screen.findByText('宿舍輔導員服務')).toBeTruthy();
  expect(screen.queryByText('這個帳號沒有這所學校的宿舍服務資格')).toBeNull();
});

it('a server or network failure still reads as a temporary outage with retry', async () => {
  respondWith((data) => data.action === 'config'
    ? { status: 503, code: 'UNAVAILABLE', message: 'unavailable' }
    : null);
  render(<DormWorkflow schoolId="pu" uid={signInAs('alice')} />);
  expect(await screen.findByText('宿舍服務暫時無法使用，請稍後再試。')).toBeTruthy();
  expect(screen.queryByText('這個帳號沒有這所學校的宿舍服務資格')).toBeNull();
  expect(screen.getByRole('button', { name: '重試' })).toBeTruthy();
});

it('a staff workspace refusal explains the missing counselor assignment instead of a read failure', async () => {
  api.config.repairs = true;
  respondWith((data) => data.action === 'workspace'
    ? { status: 403, code: 'PERMISSION_DENIED', message: '需要宿舍服務權限' }
    : null);
  render(<DormWorkflow schoolId="pu" uid={signInAs('staff')} initialStaff />);
  expect(await screen.findByText('沒有此棟工作權限')).toBeTruthy();
  expect(screen.getByText('存取狀態：此帳號尚未取得此棟宿舍輔導員授權。')).toBeTruthy();
  expect(screen.queryByText('讀取失敗，請重試。')).toBeNull();
});

it('a staff workspace network failure is still a read failure', async () => {
  api.config.repairs = true;
  respondWith((data) => data.action === 'workspace'
    ? { status: 500, code: 'INTERNAL', message: 'internal' }
    : null);
  render(<DormWorkflow schoolId="pu" uid={signInAs('staff')} initialStaff />);
  expect(await screen.findByText('讀取失敗，請重試。')).toBeTruthy();
  expect(screen.queryByText('沒有此棟工作權限')).toBeNull();
});

it('reports a confirmed withdrawal separately when the subsequent read fails, then recovers without resubmission', async () => {
  let withdrawn = false;
  let readsAfterWrite = 0;
  api.call.mockImplementation(async (data) => {
    if (data.action === 'config') return api.config;
    if (data.action === 'withdrawLeave') { withdrawn = true; return { success: true }; }
    if (withdrawn && readsAfterWrite++ === 0) throw new Error('connection interrupted');
    return { ...api.rows, leaves: [{ id: 'my-leave', date: '2099-03-08', building: 'A', room: '101', status: withdrawn ? 'withdrawn' : 'pending', reason: '返家', history: [] }] };
  });
  render(<DormWorkflow schoolId="pu" uid={signInAs('student')} />);
  fireEvent.click(await screen.findByRole('button', { name: '撤回外宿申請' }));
  expect(await screen.findByText('外宿紀錄已更新，請重新整理以讀取最新狀態。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重新整理' }));
  expect(await screen.findByText('2099-03-08 · A 101 · 已撤回')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '撤回外宿申請' })).toBeNull();
  expect(api.call.mock.calls.filter(([data]) => data.action === 'withdrawLeave')).toHaveLength(1);
});

it('filters the staff leave table, allows backing out and blocks review after revocation', async () => {
  api.config.repairs = true;
  api.rows.leaves = [
    { id: 'one', building: 'A', room: '306', date: '2099-11-22', status: 'pending',
      applicantName: '林同學', maskedStudentId: '***234', reason: '返家', history: [] },
    { id: 'two', building: 'B', room: '401', date: '2099-11-23', status: 'pending',
      applicantName: '江同學', maskedStudentId: '***321', reason: '比賽', history: [] },
  ];
  render(<DormWorkflow schoolId="pu" uid={signInAs('staff')} initialStaff />);
  fireEvent.click(await screen.findByRole('button', { name: '外宿申請' }));
  expect((await screen.findByRole('table', { name: '本棟外宿申請' })).textContent).toContain('江同學');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '306' } });
  expect(screen.queryByText('比賽')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '不核可' }));
  expect(screen.getByRole('dialog', { name: '確認不核可外宿申請' }).textContent).toContain('林同學');
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  respondWith(({ action }) => action === 'workspace'
    ? { status: 403, code: 'PERMISSION_DENIED', message: 'Denied' } : null);
  fireEvent.click(screen.getByRole('button', { name: '重新整理' }));
  await screen.findByText('沒有此棟工作權限');
  expect(screen.queryByText(/林同學/)).toBeNull();
  expect(screen.queryByRole('button', { name: '核可外宿' })).toBeNull();
  expect(api.call.mock.calls.some(([row]) => row.action === 'decideLeave')).toBe(false);
});

it('keeps a stale staff review from crossing account boundaries', async () => {
  api.config.packages = true;
  api.rows.residents = [{ id: 's', name: '林同學', studentId: '***234', building: 'A', room: '306' }];
  const view = render(<DormWorkflow schoolId="pu" uid={signInAs('staff')} initialStaff />);
  fireEvent.click(await screen.findByRole('button', { name: '住戶名冊' }));
  fireEvent.click(await screen.findByText('移出住宿名冊'));
  expect(screen.getByRole('dialog').textContent).toContain('林同學');
  api.rows.residents = [];
  view.rerender(<DormWorkflow schoolId="pu" uid={signInAs('someone-else')} initialStaff />);
  await screen.findByText('宿舍服務台');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(api.call.mock.calls.some(([row]) => row.action === 'deactivateResident')).toBe(false);
});

it('validates the resident import locally and sends only the reviewed rows', async () => {
  api.config.packages = true;
  render(<DormWorkflow schoolId="pu" uid={signInAs('staff')} initialStaff />);
  fireEvent.click(await screen.findByRole('button', { name: '住戶名冊' }));
  const csv = screen.getByLabelText('貼上住宿生 CSV');
  fireEvent.change(csv, { target: { value: '學號,棟,房,床' } });
  fireEvent.click(screen.getByText('驗證並匯入住宿生'));
  expect(screen.getByText('每批請提供 1 至 400 筆住宿名冊。')).toBeTruthy();
  fireEvent.change(csv, { target: { value: '學號,棟,房,床\n123,A,101,1' } });
  fireEvent.click(screen.getByText('驗證並匯入住宿生'));
  expect(screen.getByRole('dialog', { name: '確認匯入住宿名冊' }).textContent).not.toContain('123');
  expect(api.call.mock.calls.some(([row]) => row.action === 'importResidents')).toBe(false);
  fireEvent.click(screen.getByText('確認匯入'));
  await screen.findByText('住宿名冊已匯入。');
  expect(api.call).toHaveBeenCalledWith({
    schoolId: 'pu', action: 'importResidents', rows: [{ studentId: '123', building: 'A', room: '101', bed: '1' }],
  });
});

it('checks the Taipei date and reason before asking to submit a leave', async () => {
  render(<DormWorkflow schoolId="pu" uid={signInAs('student')} />);
  const date = await screen.findByLabelText('外宿日期 YYYY-MM-DD');
  expect(date.getAttribute('type')).toBe('date');
  fireEvent.change(date, { target: { value: '2001-12-01' } });
  fireEvent.click(screen.getByText('送給輔導員核可'));
  expect(screen.getByText('請選擇今天或之後的有效日期。')).toBeTruthy();
  fireEvent.change(date, { target: { value: '2099-12-01' } });
  fireEvent.click(screen.getByText('送給輔導員核可'));
  expect(screen.getByText('請填寫 500 字以內的外宿原因。')).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(api.call.mock.calls.some(([row]) => row.action === 'requestLeave')).toBe(false);
});

it.each([undefined, {}, { success: false }, { success: true }, { success: true, id: '  ' }])(
  'keeps a student leave draft and avoids a false receipt for %j', async (response) => {
  api.call.mockImplementation(async ({ action }) => action === 'config' ? api.config
    : action === 'requestLeave' ? response : api.rows);
  render(<DormWorkflow schoolId="pu" uid={signInAs('student')} />);
  fireEvent.change(await screen.findByLabelText('外宿日期 YYYY-MM-DD'), { target: { value: '2099-01-01' } });
  fireEvent.change(screen.getByLabelText('外宿原因'), { target: { value: '返家' } });
  fireEvent.click(screen.getByText('送給輔導員核可'));
  fireEvent.click(screen.getByText('確認送出申請'));
  expect(await screen.findByText('尚未確認操作結果，請重新整理紀錄後再試。')).toBeTruthy();
  expect(screen.queryByText('外宿申請已送出，待核可。')).toBeNull();
  expect((screen.getByLabelText('外宿原因') as HTMLTextAreaElement).value).toBe('返家');
});

it.each(['withdrawLeave', 'decideLeave'])('does not claim an update when %s has no receipt', async (action) => {
  const reviewer = action === 'decideLeave';
  api.config.repairs = reviewer;
  api.rows.leaves = [{ id: 'item', status: 'pending', building: 'A', room: '306',
    applicantName: '林同學', date: '2099-01-01', reason: '返家', history: [] }];
  const original = api.call.getMockImplementation()!;
  api.call.mockImplementation((data) => data.action === action ? undefined : original(data));
  render(<DormWorkflow schoolId="pu" uid={signInAs('member')} initialStaff={reviewer} />);
  if (reviewer) {
    fireEvent.click(await screen.findByText('外宿申請'));
    fireEvent.click(await screen.findByText('核可外宿'));
    fireEvent.click(screen.getByText('確認核可'));
  } else {
    fireEvent.click(await screen.findByText('撤回外宿申請'));
  }
  await screen.findByText('尚未確認操作結果，請重新整理紀錄後再試。');
  expect(screen.queryByText(/外宿紀錄已更新|外宿申請已核可|外宿申請已撤回/)).toBeNull();
  expect(api.call.mock.calls.filter(([row]) => row.action === action)).toHaveLength(1);
});

it('retries the same leave with one key and changes it for edited dates or reasons', async () => {
  const original = api.call.getMockImplementation()!;
  api.call.mockImplementation(async (data) => {
    if (data.action === 'requestLeave') throw new Error('連線逾時');
    return original(data);
  });
  render(<DormWorkflow schoolId="pu" uid={signInAs('resident')} />);
  const date = await screen.findByLabelText('外宿日期 YYYY-MM-DD');
  const reason = screen.getByLabelText('外宿原因');
  async function submit(day: string, text: string) {
    fireEvent.change(date, { target: { value: day } });
    fireEvent.change(reason, { target: { value: text } });
    fireEvent.click(screen.getByText('送給輔導員核可'));
    fireEvent.click(screen.getByText('確認送出申請'));
    await screen.findByText('連線逾時');
  }
  await submit('2099-12-10', '返家');
  await submit('2099-12-10', '返家');
  await submit('2099-12-11', '返家');
  await submit('2099-12-11', '比賽');
  await submit('2099-12-10', '返家');
  const keys = api.call.mock.calls.filter(([row]) => row.action === 'requestLeave').map(([row]) => row.key);
  expect(keys).toHaveLength(5);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  expect(keys[4]).toBe(keys[0]);
  expect(new Set(keys).size).toBe(3);
});

it('binds unresolved package requests to the selected recipient and content', async () => {
  api.config.packages = true;
  api.rows.residents = [
    { id: 'row-A', studentId: '***123', name: '王同學', building: 'A', room: '101' },
    { id: 'row-B', studentId: '***456', name: '林同學', building: 'B', room: '102' },
  ];
  const original = api.call.getMockImplementation()!;
  api.call.mockImplementation((data) => data.action === 'registerPackage' ? { success: true }
    : data.action === 'workspace' ? new Promise((resolve) => setTimeout(() => resolve(original(data)), 50))
      : original(data));
  render(<DormWorkflow schoolId="pu" uid={signInAs('staff')} initialStaff />);
  const search = await screen.findByLabelText('學號末三碼或姓名（本棟住宿生）');
  const item = screen.getByLabelText('品名（可使用鍵盤語音輸入）');
  fireEvent.change(screen.getByLabelText('領取地點'), { target: { value: '宿舍大廳' } });
  async function send(name: string, text: string) {
    fireEvent.change(search, { target: { value: name } });
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(name) }));
    fireEvent.change(item, { target: { value: text } });
    fireEvent.click(screen.getByText('登錄包裹'));
    await screen.findByText('尚未確認操作結果，請重新整理紀錄後再試。');
    expect((item as HTMLInputElement).value).toBe(text);
    expect(screen.queryByText(/已登錄，學生/)).toBeNull();
  }
  await send('王同學', '書籍');
  await send('王同學', '書籍');
  await send('林同學', '書籍');
  await send('林同學', '包裹');
  const keys = api.call.mock.calls.filter(([row]) => row.action === 'registerPackage').map(([row]) => row.key);
  expect(keys).toHaveLength(4);
  expect(keys[0]).toBeTruthy();
  expect(keys[0]).toBe(keys[1]);
  expect(new Set(keys).size).toBe(3);
});

it('keeps the repair draft on a missing ID, retries unchanged work, then retires the confirmed key', async () => {
  const original = api.call.getMockImplementation()!;
  let confirmed = false;
  api.call.mockImplementation((data) => data.action === 'submitRepair'
    ? { success: true, id: confirmed ? 'record' : undefined } : original(data));
  render(<DormWorkflow schoolId="pu" uid={signInAs('student')} submitOnly building="A" room="305"
    draft={{ title: '冷氣異音', category: 'other', description: '運轉時出現噪音', location: '房間' }} />);
  const submit = await screen.findByText('送給宿舍輔導員');
  async function send() {
    fireEvent.click(submit);
    fireEvent.click(screen.getByText('確認送出報修'));
    await screen.findByText(confirmed ? '報修已送給輔導員。' : '尚未確認操作結果，請重新整理紀錄後再試。');
  }
  await send();
  await send();
  fireEvent.change(screen.getByLabelText('房間'), { target: { value: '306' } });
  confirmed = true;
  await send();
  await send();
  const keys = api.call.mock.calls.filter(([row]) => row.action === 'submitRepair').map(([row]) => row.key);
  expect(keys).toHaveLength(4);
  expect(keys[0]).toBeTruthy();
  expect(keys[0]).toBe(keys[1]);
  expect(new Set(keys).size).toBe(3);
});

it('revokes cached and paginated resident data on a denied full-ID lookup even if a refresh arrives late', async () => {
  api.config.packages = true;
  api.config.repairs = true;
  const roster = { id: 'roster', studentId: '***123', name: '名冊學生', building: 'A', room: '102' };
  const matched = { id: 'match', studentId: '***456', name: '查詢學生', building: 'A', room: '304' };
  let delayed = false;
  let releaseWorkspace!: (value: unknown) => void;
  api.call.mockImplementation((data) => {
    if (data.action === 'config') return api.config;
    if (data.action === 'findResident') return { residents: [matched] };
    if (data.action === 'workspace') {
      if (delayed) return new Promise((resolve) => { releaseWorkspace = resolve; });
      if (!api.config.packages) return api.rows;
      return data.cursors ? { ...api.rows, residents: [roster] }
        : { ...api.rows, nextCursors: { residents: 'second-page' } };
    }
    return api.rows;
  });
  render(<DormWorkflow schoolId="pu" uid={signInAs('staff')} initialStaff />);
  fireEvent.click(await screen.findByRole('button', { name: '載入更多紀錄' }));
  await waitFor(() => expect(screen.queryByText('載入更多紀錄')).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: '住戶名冊' }));
  expect(screen.getByText(/名冊學生/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '包裹' }));
  const search = screen.getByLabelText('學號末三碼或姓名（本棟住宿生）');
  fireEvent.change(search, { target: { value: 'student456' } });
  fireEvent.click(screen.getByText('以完整學號查詢'));
  fireEvent.click(await screen.findByText('***456 查詢學生 A 304'));
  expect((screen.getByText('登錄包裹') as HTMLButtonElement).disabled).toBe(false);
  delayed = true;
  fireEvent.click(screen.getByText('重新整理'));
  await waitFor(() => expect(releaseWorkspace).toBeTypeOf('function'));
  respondWith(({ action }) => action === 'findResident'
    ? { status: 403, code: 'PERMISSION_DENIED', message: '需要包裹權限' } : null);
  fireEvent.click(screen.getByText('以完整學號查詢'));
  await screen.findByText('沒有此棟工作權限');
  expect(screen.queryByText(/名冊學生|查詢學生|已選住宿生/)).toBeNull();
  expect(screen.queryByText('登錄包裹')).toBeNull();
  api.config = { ...api.config, packages: false };
  delayed = false;
  fireEvent.click(screen.getByText('資格更新後重新確認'));
  await screen.findByText('目前沒有報修工單。');
  await act(async () => releaseWorkspace({ ...api.rows, residents: [matched, roster] }));
  expect(screen.queryByRole('button', { name: '包裹' })).toBeNull();
  expect(screen.queryByRole('button', { name: '住戶名冊' })).toBeNull();
  expect(screen.queryByText(/名冊學生|查詢學生|已選住宿生/)).toBeNull();
  expect(screen.getByRole('button', { name: '外宿申請' })).toBeTruthy();
  expect(api.call.mock.calls.some(([row]) => row.action === 'registerPackage')).toBe(false);
});

it('ignores an old resident result after a concurrent workspace denial and fresh authorization', async () => {
  api.config.packages = true;
  const polling = vi.spyOn(globalThis, 'setInterval');
  let releaseLookup!: (value: unknown) => void;
  const original = api.call.getMockImplementation()!;
  api.call.mockImplementation((data) => data.action === 'findResident'
    ? new Promise((resolve) => { releaseLookup = resolve; }) : original(data));
  try {
    render(<DormWorkflow schoolId="pu" uid={signInAs('staff')} initialStaff />);
    const label = '學號末三碼或姓名（本棟住宿生）';
    fireEvent.change(await screen.findByLabelText(label), { target: { value: 'student123' } });
    const lookup = screen.getByRole('button', { name: '以完整學號查詢' }) as HTMLButtonElement;
    await waitFor(() => expect(lookup.disabled).toBe(false));
    fireEvent.click(lookup);
    await waitFor(() => expect(releaseLookup).toBeTypeOf('function'));
    respondWith(({ action }) => action === 'workspace'
      ? { status: 403, code: 'PERMISSION_DENIED', message: '權限已撤銷' } : null);
    await act(async () => {
      for (const [tick, ms] of polling.mock.calls) {
        if (ms === 60000 && typeof tick === 'function') tick();
      }
    });
    expect(screen.getByText('沒有此棟工作權限')).toBeTruthy();
    respondWith(() => null);
    fireEvent.click(screen.getByText('資格更新後重新確認'));
    const input = await screen.findByLabelText(label);
    expect((input as HTMLInputElement).value).toBe('');
    fireEvent.change(input, { target: { value: 'student123' } });
    await act(async () => releaseLookup({ residents: [
      { id: 'old', studentId: '***123', name: '過期結果', building: 'A', room: '203' },
    ] }));
    expect(screen.queryByText(/過期結果/)).toBeNull();
    expect((screen.getByText('登錄包裹') as HTMLButtonElement).disabled).toBe(true);
  } finally {
    polling.mockRestore();
  }
});

it('waits for the initial staff roster before sending a full-ID lookup', async () => {
  api.config.packages = true;
  let releaseWorkspace!: (value: unknown) => void;
  const matched = { id: 'match', studentId: '***456', name: '查詢學生', building: 'A', room: '304' };
  api.call.mockImplementation((data) => {
    if (data.action === 'config') return api.config;
    if (data.action === 'workspace') return new Promise((resolve) => { releaseWorkspace = resolve; });
    if (data.action === 'findResident') return { residents: [matched] };
    return api.rows;
  });
  render(<DormWorkflow schoolId="pu" uid={signInAs('staff')} initialStaff />);
  fireEvent.change(await screen.findByLabelText('學號末三碼或姓名（本棟住宿生）'), {
    target: { value: 'student456' },
  });
  await waitFor(() => expect(releaseWorkspace).toBeTypeOf('function'));
  const lookup = screen.getByRole('button', { name: '以完整學號查詢' }) as HTMLButtonElement;
  expect(lookup.disabled).toBe(true);
  fireEvent.click(lookup);
  expect(api.call.mock.calls.some(([row]) => row.action === 'findResident')).toBe(false);
  await act(async () => releaseWorkspace(api.rows));
  await waitFor(() => expect(lookup.disabled).toBe(false));
  fireEvent.click(lookup);
  expect(await screen.findByText('***456 查詢學生 A 304')).toBeTruthy();
});

it.each([true, false])('invalidates a full-ID lookup across roster refresh (lookup first: %s)', async (lookupFirst) => {
  api.config.packages = true;
  let delayed = false;
  let releaseWorkspace!: (value: unknown) => void;
  let releaseLookup!: (value: unknown) => void;
  const matched = { id: 'match', studentId: '***456', name: '查詢學生', building: 'A', room: '304' };
  api.call.mockImplementation((data) => {
    if (data.action === 'config') return api.config;
    if (data.action === 'workspace' && delayed) return new Promise((resolve) => { releaseWorkspace = resolve; });
    if (data.action === 'findResident') return new Promise((resolve) => { releaseLookup = resolve; });
    return api.rows;
  });
  render(<DormWorkflow schoolId="pu" uid={signInAs('staff')} initialStaff />);
  fireEvent.change(await screen.findByLabelText('學號末三碼或姓名（本棟住宿生）'), {
    target: { value: 'student456' },
  });
  const lookup = screen.getByRole('button', { name: '以完整學號查詢' }) as HTMLButtonElement;
  await waitFor(() => expect(lookup.disabled).toBe(false));
  delayed = true;
  fireEvent.click(screen.getByText('重新整理'));
  await waitFor(() => expect(releaseWorkspace).toBeTypeOf('function'));
  expect(lookup.disabled).toBe(false);
  fireEvent.click(lookup);
  await waitFor(() => expect(releaseLookup).toBeTypeOf('function'));
  if (lookupFirst) {
    await act(async () => releaseLookup({ residents: [matched] }));
    fireEvent.click(await screen.findByText('***456 查詢學生 A 304'));
    expect((screen.getByText('登錄包裹') as HTMLButtonElement).disabled).toBe(false);
    await act(async () => releaseWorkspace(api.rows));
  } else {
    await act(async () => releaseWorkspace(api.rows));
    await act(async () => releaseLookup({ residents: [matched] }));
  }
  expect(screen.queryByText('***456 查詢學生 A 304')).toBeNull();
  expect((screen.getByText('登錄包裹') as HTMLButtonElement).disabled).toBe(true);
});

it('distinguishes student announcement loading, failed read, empty state and published updates', async () => {
  let finishInitial!: (value: unknown) => void;
  let nextRead: 'initial' | 'empty' | 'published' = 'initial';
  api.call.mockImplementation((data) => {
    if (data.action === 'config') return api.config;
    if (data.action !== 'mine') throw new Error('unexpected action');
    if (nextRead === 'initial') return new Promise((resolve) => { finishInitial = resolve; });
    return {
      ...api.rows,
      announcements: nextRead === 'published'
        ? [{ id: 'notice', building: 'A', title: '水塔清洗', body: '週六早上暫停供水', publishedAt: 1786000000000 }]
        : [],
    };
  });
  render(<DormWorkflow schoolId="pu" uid={signInAs('alice')} />);
  expect(await screen.findByText('正在讀取宿舍公告…')).toBeTruthy();
  expect(screen.queryByText('目前沒有可顯示的宿舍公告。')).toBeNull();
  await waitFor(() => expect(finishInitial).toBeTypeOf('function'));
  await act(async () => finishInitial(Promise.reject(new Error('temporary network error'))));
  expect(await screen.findByText('宿舍公告讀取失敗。請用上方「重新整理」再試。')).toBeTruthy();
  expect(screen.queryByText('目前沒有可顯示的宿舍公告。')).toBeNull();
  nextRead = 'empty';
  fireEvent.click(screen.getByRole('button', { name: '重新整理' }));
  expect(await screen.findByText('目前沒有可顯示的宿舍公告。')).toBeTruthy();
  nextRead = 'published';
  fireEvent.click(screen.getByRole('button', { name: '重新整理' }));
  expect(await screen.findByText('水塔清洗 · A')).toBeTruthy();
  expect(screen.queryByText('目前沒有可顯示的宿舍公告。')).toBeNull();
});
