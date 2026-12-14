import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { listSchoolMembersPage, updateSchoolMemberRole } from '@/lib/schoolMembersAdmin';
import { MembersWorkspace } from './SchoolMembersAdmin';

vi.mock('@/lib/schoolMembersAdmin', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/schoolMembersAdmin')>();
  return { ...actual, listSchoolMembersPage: vi.fn(), updateSchoolMemberRole: vi.fn() };
});
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock('@/components/SiteShell', () => ({ SiteShell: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

const rows = [
  { uid: 'teacher-1', role: 'member' as const, displayName: '王老師', department: '資訊管理學系' },
  { uid: 'self', role: 'admin' as const, displayName: '我', department: '教務處' },
];

beforeEach(() => {
  vi.mocked(listSchoolMembersPage).mockReset().mockResolvedValue({ rows, nextCursor: null });
  vi.mocked(updateSchoolMemberRole).mockReset();
});

function renderWorkspace() {
  return render(<MembersWorkspace selfUid="self" schoolId="pu" schoolName="靜宜大學" />);
}

async function chooseEditorFor(name: string) {
  fireEvent.click(await screen.findByText(name));
  expect(screen.getByRole('heading', { name: '變更本校會員權限' })).toBeTruthy();
  fireEvent.click(screen.getByLabelText('內容編輯'));
  fireEvent.click(screen.getByRole('button', { name: '檢查權限變更' }));
  expect(screen.getByText('一般成員 → 內容編輯')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '確認變更' }));
}

it('changes a role only after review and shows the receipt for success: true', async () => {
  vi.mocked(updateSchoolMemberRole).mockResolvedValue(true);
  renderWorkspace();
  await chooseEditorFor('王老師');
  expect(await screen.findByRole('status', { name: '會員權限已更新' })).toBeTruthy();
  expect(updateSchoolMemberRole).toHaveBeenCalledWith({ schoolId: 'pu', targetUid: 'teacher-1', role: 'editor' });
  fireEvent.click(screen.getByRole('button', { name: '返回會員名單' }));
  expect(screen.getByText('內容編輯')).toBeTruthy();
});

it('keeps the current role when the server does not confirm', async () => {
  vi.mocked(updateSchoolMemberRole).mockResolvedValue(false);
  renderWorkspace();
  await chooseEditorFor('王老師');
  const alert = await screen.findByRole('alert', { name: '會員權限尚未確認更新' });
  expect(alert.textContent).toContain('一般成員');
  expect(screen.queryByText('會員權限已更新')).toBeNull();
});

it('reports a member who left the school', async () => {
  vi.mocked(updateSchoolMemberRole).mockRejectedValue(Object.assign(new Error('gone'), { code: 'functions/not-found' }));
  renderWorkspace();
  await chooseEditorFor('王老師');
  expect(await screen.findByRole('alert', { name: '會員已不在本校名單' })).toBeTruthy();
});

it('shows a server refusal as denied, not as an unconfirmed write', async () => {
  vi.mocked(updateSchoolMemberRole).mockRejectedValue(
    Object.assign(new Error('只有學校管理員可以調整成員權限。'), { code: 'functions/permission-denied' }),
  );
  renderWorkspace();
  await chooseEditorFor('王老師');
  const alert = await screen.findByRole('alert', { name: '目前帳號無法變更會員權限' });
  expect(alert.textContent).toContain('只有學校管理員可以調整成員權限。');
  expect(screen.queryByText('會員權限尚未確認更新')).toBeNull();
  expect(screen.queryByText('會員權限已更新')).toBeNull();
});

it('does not offer changing the signed-in account role', async () => {
  renderWorkspace();
  fireEvent.click(await screen.findByText('我'));
  expect(screen.getByRole('heading', { name: '目前帳號的管理權限' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '檢查權限變更' })).toBeNull();
  // The reason is for assistive tech only (DEVELOPMENT.md: no standing explanation on screen).
  expect(screen.getByText(/此處不提供變更自己的角色/).hasAttribute('hidden')).toBe(true);
});

it('separates search misses from a failed list read', async () => {
  const view = renderWorkspace();
  fireEvent.change(await screen.findByLabelText('搜尋已載入的姓名、系所、UID、角色'), { target: { value: '不存在' } });
  expect(screen.getByText('已載入會員中找不到結果')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '清除搜尋' }));
  expect(screen.getByText('王老師')).toBeTruthy();
  view.unmount();
  vi.mocked(listSchoolMembersPage).mockRejectedValueOnce(new Error('offline'));
  renderWorkspace();
  expect(await screen.findByText('會員列表尚未更新')).toBeTruthy();
});
