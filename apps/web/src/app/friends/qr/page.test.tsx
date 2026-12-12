import type { ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GroupJoinRejectedError, joinByCode } from '@/app/groups/groupService';
import QrPage from './page';

const state = vi.hoisted(() => ({
  uid: null as string | null,
  school: 'pu' as string | null,
  encode: vi.fn(),
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: state.uid ? { uid: state.uid } : null, loading: false }),
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useSelectedSchool: () => ({ catalogStatus: 'ready', selectedSchoolId: state.school }),
  useOptionalSelectedSchool: () => ({
    catalogStatus: 'ready',
    selectedSchool: state.school ? { id: state.school } : null,
  }),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ title, children }: { title: string; children: ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));
vi.mock('qrcode', () => ({ default: { toDataURL: state.encode } }));
vi.mock('@/app/groups/groupService', () => ({
  joinByCode: vi.fn(),
  GroupJoinRejectedError: class GroupJoinRejectedError extends Error {},
}));
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const edit = (name: string, value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });
function scan(value: string) {
  click('掃描或貼上內容');
  edit('QR 碼內容', value);
  click('查看內容');
}
beforeEach(() => {
  state.uid = null;
  state.school = 'pu';
  vi.clearAllMocks();
  state.encode.mockResolvedValue('data:image/png;base64,iVBORw0KGgo=');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('shows all entry choices and preserves the selected school on return', () => {
  render(<QrPage />);
  expect(screen.getByRole('link', { name: '返回我的' }).getAttribute('href')).toContain(
    'schoolId=pu',
  );
  click('我的加好友連結');
  expect(screen.getByRole('heading', { name: '請先登入' })).toBeTruthy();
  expect(state.encode).not.toHaveBeenCalled();
});
it('validates the 500-character limit, encodes locally and can regenerate an unchanged value', async () => {
  render(<QrPage />);
  click('分享文字或網址');
  edit('文字或網址', '字'.repeat(501));
  click('產生 QR 碼');
  expect(screen.getByRole('alert').textContent).toContain('500');
  click('返回編輯');
  edit('文字或網址', '好'.repeat(500));
  click('產生 QR 碼');
  await screen.findByRole('img', { name: '分享 QR 碼' });
  expect(state.encode.mock.calls[0][0]).toBe('好'.repeat(500));
  click('編輯內容');
  click('產生 QR 碼');
  await screen.findByRole('img', { name: '分享 QR 碼' });
  expect(state.encode).toHaveBeenCalledTimes(2);
});
it('uses the initiating member ID, reports clipboard denial and waits for a successful copy', async () => {
  state.uid = 'my-real-id';
  const copy = vi.fn().mockRejectedValueOnce(new Error('denied')).mockResolvedValue(undefined);
  vi.stubGlobal(
    'navigator',
    Object.assign(Object.create(navigator), { clipboard: { writeText: copy } }),
  );
  render(<QrPage />);
  click('我的加好友連結');
  await screen.findByRole('img', { name: '我的好友 QR 碼' });
  expect(state.encode.mock.calls[0][0]).toBe('campus://add-friend?uid=my-real-id');
  click('分享加好友連結');
  click('複製連結');
  await screen.findByRole('alert');
  click('複製連結');
  await screen.findByRole('heading', { name: '已複製連結' });
  expect(copy).toHaveBeenCalledWith('campus://add-friend?uid=my-real-id');
});
it('offers retry after system share fails and sends the displayed content on retry', async () => {
  const share = vi.fn().mockRejectedValueOnce(new Error('failed')).mockResolvedValue(undefined);
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share }));
  render(<QrPage />);
  click('分享文字或網址');
  edit('文字或網址', '讀書會');
  click('產生 QR 碼');
  click('分享');
  click('系統分享');
  await screen.findByRole('heading', { name: '分享未完成' });
  click('重試分享');
  await screen.findByRole('heading', { name: '分享 QR 碼' });
  expect(share).toHaveBeenCalledWith({ text: '讀書會' });
});
it.each([
  ['一般文字', 'QR 碼文字內容'],
  ['a'.repeat(4097), '掃描內容過長'],
  ['javascript:alert(1)', '這個連結無法開啟'],
  ['campus://group/join/NO', '未辨識到有效邀請'],
  ['campus://group/other/../join/ABCD1234', '未辨識到有效邀請'],
  ['https:///school.example/path', '這個連結無法開啟'],
  ['campus://add-friend?uid=other', '請先登入'],
])('routes pasted input to its review without side effects (%#)', (value, title) => {
  render(<QrPage />);
  scan(value);
  expect(screen.getByRole('heading', { name: title })).toBeTruthy();
  expect(joinByCode).not.toHaveBeenCalled();
});
it.each([
  'campusone://classroom/join?sessionId=X&qrToken=private-candidate',
  '{"sessionId":"X","qrToken":"private-candidate"}',
])('discards attendance tokens before offering the course screen', (value) => {
  render(<QrPage />);
  scan(value);
  expect(document.body.textContent).not.toContain('private-candidate');
  const href = screen.getByRole('link', { name: '查看課程點名' }).getAttribute('href');
  expect(href).toContain('/classroom?');
  expect(href).not.toContain('private-candidate');
});
it('opens an external URL only after confirmation and allows retry for a blocked window', () => {
  const replace = vi.fn(),
    opened = { closed: false, opener: {}, location: { replace }, close: vi.fn() };
  const open = vi
    .spyOn(window, 'open')
    .mockReturnValueOnce(null)
    .mockReturnValue(opened as unknown as Window);
  render(<QrPage />);
  scan('https://example.org/qr');
  expect(open).not.toHaveBeenCalled();
  click('開啟網址');
  expect(screen.getByRole('heading', { name: '無法開啟網址' })).toBeTruthy();
  click('重新開啟');
  expect(opened.opener).toBe(null);
  expect(replace).toHaveBeenCalledWith('https://example.org/qr');
});
it('offers member profile review in the current school and never writes friendship', () => {
  state.uid = 'me';
  render(<QrPage />);
  scan('campus://add-friend?uid=other');
  const link = screen.getByRole('link', { name: '查看對方資料' }).getAttribute('href');
  expect(link).toContain('/community/member/other?schoolId=pu');
  expect(joinByCode).not.toHaveBeenCalled();
});
it('requires a selected school before accepting invitations', () => {
  state.uid = 'me';
  state.school = null;
  render(<QrPage />);
  scan('campus://group/join/ABCD1234');
  expect(screen.getByRole('heading', { name: '請選擇學校' })).toBeTruthy();
  expect(joinByCode).not.toHaveBeenCalled();
});
it('sends one explicit group join and shows only the confirmed group', async () => {
  state.uid = 'me';
  let finish!: () => void;
  vi.mocked(joinByCode).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ id: 'group-1', name: '真實社團' } as never);
      }),
  );
  render(<QrPage />);
  scan('campus://group/join/abcd1234');
  expect(joinByCode).not.toHaveBeenCalled();
  click('加入這個群組');
  expect(screen.getByRole('heading', { name: '正在加入群組' })).toBeTruthy();
  expect(joinByCode).toHaveBeenCalledExactlyOnceWith('me', 'pu', 'ABCD1234', expect.any(Function));
  await act(async () => finish());
  expect(screen.getByRole('link', { name: '查看群組' }).getAttribute('href')).toContain(
    '/groups/group-1?schoolId=pu',
  );
});
it('distinguishes an unconfirmed join from a rejected invitation and needs confirmation before retry', async () => {
  state.uid = 'me';
  vi.mocked(joinByCode)
    .mockRejectedValueOnce(new Error('network'))
    .mockRejectedValueOnce(new GroupJoinRejectedError());
  render(<QrPage />);
  scan('campus://group/join/ABCD1234');
  click('加入這個群組');
  await screen.findByRole('heading', { name: '加入結果尚待確認' });
  click('返回掃描結果');
  expect(joinByCode).toHaveBeenCalledTimes(1);
  click('加入這個群組');
  await screen.findByRole('heading', { name: '無法加入群組' });
  expect(screen.getByRole('button', { name: '重新掃描' })).toBeTruthy();
});
it.each(['account', 'school'])(
  'clears the scan and discards a late response after %s changes',
  async (changed) => {
    state.uid = 'me';
    let finish!: () => void;
    vi.mocked(joinByCode).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ id: 'old', name: 'private-group' } as never);
        }),
    );
    const view = render(<QrPage />);
    scan('campus://group/join/ABCD1234');
    click('加入這個群組');
    if (changed === 'account') state.uid = 'other';
    else state.school = 'another';
    view.rerender(<QrPage />);
    await act(async () => finish());
    expect(document.body.textContent).not.toContain('private-group');
    expect(screen.getByRole('heading', { name: '掃描資料已清除' })).toBeTruthy();
    expect(vi.mocked(joinByCode).mock.calls[0][3]()).toBe(false);
    click('重新掃描');
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
  },
);
it('keeps manual input usable after camera rejection and supports a second request', async () => {
  const getUserMedia = vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
  vi.stubGlobal(
    'navigator',
    Object.assign(Object.create(navigator), { mediaDevices: { getUserMedia } }),
  );
  render(<QrPage />);
  click('掃描或貼上內容');
  click('開啟相機掃描');
  expect(getUserMedia).not.toHaveBeenCalled();
  click('允許後開始掃描');
  await screen.findByRole('alert');
  click('重新開啟相機');
  await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
  click('貼上 QR 碼內容');
  expect(document.activeElement).toBe(screen.getByRole('textbox'));
  edit('QR 碼內容', 'manual');
  click('查看內容');
  expect(screen.getByText('manual')).toBeTruthy();
});
