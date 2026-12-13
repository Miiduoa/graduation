import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { RoleMatrixWorkspace } from './RoleMatrixWorkspace';

const rpc = vi.fn();
let selectResult: { data: unknown; error: unknown } = { data: [], error: null };
vi.mock('@/lib/supabase-browser', () => ({
  getBrowserSupabase: () => ({
    from: () => {
      const chain = {
        select: () => chain,
        order: () => chain,
        then: (resolve: (value: unknown) => void) => resolve(selectResult),
      };
      return chain;
    },
    rpc: (...args: unknown[]) => rpc(...args),
  }),
}));

const rows = [
  { role_key: 'teacher', capability_slug: 'reports.view', allowed: true },
  { role_key: 'assistant', capability_slug: 'reports.view', allowed: true },
  { role_key: 'moderator', capability_slug: 'reports.view', allowed: false },
  { role_key: 'student', capability_slug: 'reports.view', allowed: false },
];

beforeEach(() => {
  rpc.mockReset();
  selectResult = { data: rows, error: null };
});

test('權限表顯示允許／不允許，修改前需核對內容，伺服器確認後才顯示已更新', async () => {
  render(<RoleMatrixWorkspace />);
  const table = await screen.findByRole('table');
  expect(within(table).getAllByText('允許')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: '修改角色權限' }));
  expect(screen.getByRole('heading', { name: '修改課程角色權限' })).toBeTruthy();
  const review = screen.getByRole('button', { name: '確認內容' });
  expect(review).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByRole('checkbox', { name: '允許此權限' }));
  fireEvent.click(review);
  expect(screen.getByRole('heading', { name: '確認修改課程角色權限' })).toBeTruthy();
  expect(rpc).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox', { name: '我已核對內容' }));
  rpc.mockResolvedValueOnce({ error: null });
  fireEvent.click(screen.getByRole('button', { name: '確認修改權限' }));
  expect(await screen.findByRole('heading', { name: '課程角色權限已更新' })).toBeTruthy();
  expect(rpc).toHaveBeenCalledWith('admin_set_course_role_capability', {
    p_role_key: 'assistant',
    p_capability_slug: 'reports.view',
    p_allowed: false,
  });
});

test('修改失敗時保留內容並顯示未完成，不顯示成功', async () => {
  render(<RoleMatrixWorkspace />);
  await screen.findByRole('table');
  fireEvent.click(screen.getByRole('button', { name: '修改角色權限' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '允許此權限' }));
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '我已核對內容' }));
  rpc.mockResolvedValueOnce({ error: { message: 'timeout' } });
  fireEvent.click(screen.getByRole('button', { name: '確認修改權限' }));
  expect(await screen.findAllByRole('heading', { name: '修改課程角色權限未完成' })).not.toHaveLength(0);
  expect(screen.getByText('資料未確認儲存，已保留本次填寫內容。')).toBeTruthy();
  expect(screen.queryByText('課程角色權限已更新')).toBeNull();
  expect(screen.getByRole('checkbox', { name: '允許此權限' })).toHaveProperty('checked', false);
});

test('新增權限項目：成功、失敗與沒有權限是不同狀態', async () => {
  render(<RoleMatrixWorkspace />);
  await screen.findByRole('table');
  fireEvent.click(screen.getByRole('button', { name: '新增權限項目' }));
  fireEvent.change(screen.getByLabelText('權限識別名稱 *'), { target: { value: 'reports.bi_export' } });
  rpc.mockResolvedValueOnce({ error: { message: 'x' } });
  fireEvent.click(screen.getByRole('button', { name: '新增權限項目' }));
  expect(await screen.findAllByRole('heading', { name: '新增權限項目未完成' })).not.toHaveLength(0);
  expect(screen.getByLabelText('權限識別名稱 *')).toHaveProperty('value', 'reports.bi_export');
  rpc.mockResolvedValueOnce({ error: { code: '42501', message: 'denied' } });
  fireEvent.click(screen.getByRole('button', { name: '返回修改' }));
  fireEvent.click(screen.getByRole('button', { name: '新增權限項目' }));
  expect(await screen.findByRole('heading', { name: '沒有新增權限項目的權限' })).toBeTruthy();
});

test('讀取失敗與尚無資料分開顯示', async () => {
  selectResult = { data: null, error: { message: 'down' } };
  const { unmount } = render(<RoleMatrixWorkspace />);
  expect(await screen.findByText('無法讀取課程角色權限')).toBeTruthy();
  unmount();
  selectResult = { data: [], error: null };
  render(<RoleMatrixWorkspace />);
  expect(await screen.findByText('尚無權限項目')).toBeTruthy();
});
