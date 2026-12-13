import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { ClubBoard } from './ClubAdmin';
import { callClub } from './clubService';
vi.mock('./clubService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./clubService')>()),
  callClub: vi.fn(),
  loadClubView: (...args: unknown[]) => callClub(...(args as Parameters<typeof callClub>)),
  clubEnabled: () => true,
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => ({}) }));
vi.mock('@/lib/useBrowsingSchoolPageContext', () => ({ useBrowsingSchoolPageContext: () => ({}) }));
const view = {
  success: true,
  role: 'member',
  members: [{ id: 'one', name: '測試社員', role: '社員' }],
  events: [],
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(callClub).mockResolvedValue(view);
});
test('社員空狀態沒有管理操作及私人欄位', async () => {
  render(<ClubBoard uid="one" schoolId="school" groupId="club" />);
  await screen.findByText('尚無活動');
  expect(screen.queryByText('學號')).toBeNull();
  expect(screen.queryByText('建立活動')).toBeNull();
  expect(screen.queryByText('匯出社員與活動 CSV')).toBeNull();
});
test('幹部看見名單與真實計數，報名後重讀伺服器資料', async () => {
  vi.mocked(callClub).mockResolvedValue({
    ...view,
    role: 'admin',
    events: [
      {
        id: 'event',
        title: '合成活動',
        location: '',
        startsAt: Date.now() + 3600000,
        endsAt: Date.now() + 7200000,
        registered: 2,
        checkedIn: 1,
        mine: false,
        registrations: [],
      },
    ],
  });
  render(<ClubBoard uid="one" schoolId="school" groupId="club" />);
  await screen.findByText('報名 2 人 · 簽到 1 人 · 簽到率 50%');
  expect(screen.getByText('學號')).toBeTruthy();
  // D11 officer workbench: next event from real data, no task invented, no counts line.
  expect(screen.getByRole('heading', { level: 1, name: '社團工作台' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '查看報名名單' }).getAttribute('href')).toBe(
    '#club-event-event',
  );
  expect(screen.getByText('目前沒有待辦工作')).toBeTruthy();
  expect(screen.queryByText(/身分：/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^報名$/ }));
  await waitFor(() =>
    expect(callClub).toHaveBeenCalledWith('one', 'school', 'club', {
      action: 'register',
      eventId: 'event',
    }),
  );
  await screen.findByText('已由伺服器確認');
});
test('撤權後清除舊名單並顯示錯誤', async () => {
  render(<ClubBoard uid="one" schoolId="school" groupId="club" />);
  await screen.findByText('測試社員');
  vi.mocked(callClub).mockRejectedValue(new Error('身分失效'));
  fireEvent.click(screen.getByRole('button', { name: '重新整理' }));
  await screen.findByRole('alert');
  expect(screen.queryByText('測試社員')).toBeNull();
});

test('後端不可用時保留名單並說明活動管理與 CSV 匯出不可用', async () => {
  vi.mocked(callClub).mockResolvedValue({ ...view, rosterOnly: true });
  render(<ClubBoard uid="one" schoolId="school" groupId="club" />);
  await screen.findByText('測試社員');
  expect(screen.getByRole('heading', { name: '活動管理暫時無法使用' })).toBeTruthy();
  expect(screen.queryByText(/活動開始前可報名或取消/)).toBeNull();
  expect(screen.queryByRole('button', { name: '匯出社員與活動 CSV' })).toBeNull();
  expect(screen.queryByText('尚無活動')).toBeNull();
  expect(screen.queryByText('建立活動')).toBeNull();
});

test('備援名單的社長與幹部角色以中文呈現', async () => {
  vi.mocked(callClub).mockResolvedValue({
    ...view,
    rosterOnly: true,
    members: [
      { id: 'one', name: '甲', role: 'owner' },
      { id: 'two', name: '乙', role: 'admin' },
    ],
  });
  render(<ClubBoard uid="one" schoolId="school" groupId="club" />);
  expect(await screen.findByText('社長')).toBeTruthy();
  expect(screen.getByText('幹部')).toBeTruthy();
});

test('既有後端回傳會長或幹部時，社長列不顯示設為幹部，幹部列顯示改為社員', async () => {
  vi.mocked(callClub).mockResolvedValue({
    ...view,
    role: '會長',
    members: [
      { id: 'one', name: '甲', role: '會長' },
      { id: 'two', name: '乙', role: '幹部' },
      { id: 'three', name: '丙', role: '社員' },
    ],
  });
  render(<ClubBoard uid="one" schoolId="school" groupId="club" />);
  await screen.findByText('甲');
  const ownerRow = screen.getByText('甲').closest('tr')!;
  const officerRow = screen.getByText('乙').closest('tr')!;
  const memberRow = screen.getByText('丙').closest('tr')!;
  expect(ownerRow.textContent).toContain('社長');
  expect(ownerRow.querySelector('button')).toBeNull();
  expect(officerRow.querySelector('button')?.textContent).toBe('改為社員');
  expect(memberRow.querySelector('button')?.textContent).toBe('設為幹部');
  fireEvent.click(officerRow.querySelector('button')!);
  expect(screen.getByText('確認調整社團幹部')).toBeTruthy();
  expect(callClub).not.toHaveBeenCalledWith('one', 'school', 'club', expect.objectContaining({ action: 'role' }));
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '確認調整' }));
  await waitFor(() =>
    expect(callClub).toHaveBeenCalledWith('one', 'school', 'club', {
      action: 'role',
      targetUid: 'two',
      role: 'member',
    }),
  );
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const privateView = {
  ...view,
  role: 'admin',
  members: [{ id: 'one', name: '舊社員', role: '社員', phone: '0912345678' }],
};

test('初次載入晚回不可覆蓋較新的刷新結果', async () => {
  const initial = deferred<typeof view>();
  vi.mocked(callClub).mockReturnValueOnce(initial.promise).mockResolvedValueOnce(view);
  render(<ClubBoard uid="one" schoolId="school" groupId="club" />);
  fireEvent.click(screen.getByRole('button', { name: '重新整理' }));
  await screen.findByText('測試社員');
  await act(async () => initial.resolve(privateView));
  expect(screen.queryByText('0912345678')).toBeNull();
  expect(screen.getByText('測試社員')).toBeTruthy();
  expect(screen.getByRole('status').textContent).toBe('已由伺服器確認');
});

test('刷新失權後，初次載入晚回不可恢復私人名單與管理操作', async () => {
  const initial = deferred<typeof view>();
  vi.mocked(callClub)
    .mockReturnValueOnce(initial.promise)
    .mockRejectedValueOnce(new Error('身分失效'));
  render(<ClubBoard uid="one" schoolId="school" groupId="club" />);
  fireEvent.click(screen.getByRole('button', { name: '重新整理' }));
  await screen.findByRole('alert');
  await act(async () => initial.resolve(privateView));
  expect(screen.queryByText('0912345678')).toBeNull();
  expect(screen.queryByText('社員名單')).toBeNull();
  expect(screen.queryByText('匯出社員與活動 CSV')).toBeNull();
  expect(screen.getByRole('alert').textContent).toBe('身分失效');
});

test('匯出使用最新快照，初次載入晚回不可覆蓋匯出結果', async () => {
  const initial = deferred<typeof view>();
  const exported = {
    ...privateView,
    members: [{ ...privateView.members[0], name: '最新社員' }],
    csv: '最新 CSV',
  };
  vi.mocked(callClub)
    .mockReturnValueOnce(initial.promise)
    .mockResolvedValueOnce(privateView)
    .mockResolvedValueOnce(exported);
  const createURL = vi.fn<(blob: Blob) => string>().mockReturnValue('blob:roster');
  vi.stubGlobal('URL', { createObjectURL: createURL, revokeObjectURL: vi.fn() });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    render(<ClubBoard uid="one" schoolId="school" groupId="club" />);
    fireEvent.click(screen.getByRole('button', { name: '重新整理' }));
    await screen.findByText('已由伺服器確認');
    fireEvent.click(screen.getByRole('button', { name: '匯出社員與活動 CSV' }));
    await screen.findByText('最新社員');
    await act(async () => initial.resolve(privateView));
    expect(screen.queryByText('舊社員')).toBeNull();
    expect(screen.getByText('最新社員')).toBeTruthy();
    expect(createURL).toHaveBeenCalledTimes(1);
    const csv = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsText(createURL.mock.calls[0][0]);
    });
    expect(csv).toBe('最新 CSV');
    expect(click).toHaveBeenCalledTimes(1);
  } finally {
    click.mockRestore();
    vi.unstubAllGlobals();
  }
});

test('角色調整失敗時顯示未完成，不顯示已更新', async () => {
  vi.mocked(callClub).mockImplementation(async (...args: unknown[]) => {
    const input = args[3] as { action?: string } | undefined;
    if (input?.action === 'role') throw new Error('offline');
    return { ...view, role: '會長', members: [{ id: 'two', name: '乙', role: '社員' }] };
  });
  render(<ClubBoard uid="one" schoolId="school" groupId="club" />);
  await screen.findByText('乙');
  fireEvent.click(screen.getByRole('button', { name: '設為幹部' }));
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '確認調整' }));
  expect(await screen.findByText('調整社團幹部未完成')).toBeTruthy();
  expect(screen.queryByText('社團角色已更新')).toBeNull();
});

test('幹部看到只有社長能調整幹部', async () => {
  vi.mocked(callClub).mockResolvedValue({ ...view, role: 'admin' });
  render(<ClubBoard uid="one" schoolId="school" groupId="club" />);
  fireEvent.click(await screen.findByRole('button', { name: '調整社團幹部' }));
  expect(screen.getByText('只有社長能調整幹部')).toBeTruthy();
});
