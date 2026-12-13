import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadgesPanel, parseThreshold } from './BadgesPanel';

const db = vi.hoisted(() => ({
  rows: [] as unknown[],
  listError: null as null | { message: string },
  insertError: null as null | { message: string; code?: string },
  rpcResult: { data: 3 as unknown, error: null as null | { message: string; code?: string } },
  insert: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('@/lib/supabase-browser', () => ({
  getBrowserSupabase: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          order: async () => ({ data: db.listError ? null : db.rows, error: db.listError }),
        }),
      }),
      insert: async (row: unknown) => {
        db.insert(row);
        return { error: db.insertError };
      },
    }),
    rpc: async (...args: unknown[]) => {
      db.rpc(...args);
      return db.rpcResult;
    },
  }),
}));

describe('BadgesPanel', () => {
  beforeEach(() => {
    db.rows = [{ id: 'b1', name: '學習達標', description: '', criteria: { min_weighted_percent: 80 } }];
    db.listError = null;
    db.insertError = null;
    db.rpcResult = { data: 3, error: null };
    db.insert.mockClear();
    db.rpc.mockClear();
  });

  it('parses the optional threshold', () => {
    expect(parseThreshold('')).toEqual({ ok: true, value: null });
    expect(parseThreshold('80')).toEqual({ ok: true, value: 80 });
    expect(parseThreshold('120')).toEqual({ ok: false });
  });

  it('lists badges and shows a read failure separately from empty', async () => {
    const { unmount } = render(<BadgesPanel courseId="c1" courseTitle="資料庫系統" />);
    expect(await screen.findByText('學習達標')).toBeTruthy();
    expect(screen.getByText('自動授予 · 加權成績至少 80')).toBeTruthy();
    unmount();
    db.listError = { message: 'boom' };
    render(<BadgesPanel courseId="c1" courseTitle="資料庫系統" />);
    expect(await screen.findByText('課程徽章讀取失敗')).toBeTruthy();
  });

  it('creates a badge and only shows 已建立 after the insert answers', async () => {
    render(<BadgesPanel courseId="c1" courseTitle="資料庫系統" />);
    await screen.findByText('學習達標');
    fireEvent.click(screen.getByRole('button', { name: '新增徽章' }));
    fireEvent.change(screen.getByLabelText(/徽章名稱/), { target: { value: '全勤' } });
    fireEvent.change(screen.getByLabelText(/自動授予成績門檻/), { target: { value: '90' } });
    fireEvent.click(screen.getByRole('button', { name: '建立徽章' }));
    expect(await screen.findByText('課程徽章已建立', { selector: 'h2' })).toBeTruthy();
    expect(db.insert).toHaveBeenCalledWith({
      course_id: 'c1',
      name: '全勤',
      description: '',
      criteria: { min_weighted_percent: 90 },
    });
  });

  it('keeps the draft when the insert fails, and separates a permission refusal', async () => {
    db.insertError = { message: 'network' };
    render(<BadgesPanel courseId="c1" courseTitle="資料庫系統" />);
    await screen.findByText('學習達標');
    fireEvent.click(screen.getByRole('button', { name: '新增徽章' }));
    fireEvent.change(screen.getByLabelText(/徽章名稱/), { target: { value: '全勤' } });
    fireEvent.click(screen.getByRole('button', { name: '建立徽章' }));
    expect(await screen.findByText('新增課程徽章未完成')).toBeTruthy();
    expect(screen.getByText('資料未確認儲存，已保留本次填寫內容。')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '返回修改' }));
    expect((screen.getByLabelText(/徽章名稱/) as HTMLInputElement).value).toBe('全勤');

    db.insertError = { message: 'denied', code: '42501' };
    fireEvent.click(screen.getByRole('button', { name: '建立徽章' }));
    expect(await screen.findByTestId('write-denied')).toBeTruthy();
    expect(screen.queryByText('課程徽章已建立')).toBeNull();
  });

  it('runs auto award only after review and the 我已核對內容 check', async () => {
    render(<BadgesPanel courseId="c1" courseTitle="資料庫系統" />);
    await screen.findByText('學習達標');
    fireEvent.click(screen.getByRole('button', { name: '執行自動授予' }));
    expect(screen.getByText('已取得者略過')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
    const confirm = screen.getByRole('button', { name: '確認授予' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: '我已核對內容' }));
    fireEvent.click(confirm);
    expect(await screen.findByText('自動授予已完成', { selector: 'h2' })).toBeTruthy();
    expect(screen.getByText('3 筆')).toBeTruthy();
    expect(db.rpc).toHaveBeenCalledWith('maybe_auto_award_badges', { p_course_id: 'c1' });
  });

  it('reports a failed auto award as not done', async () => {
    db.rpcResult = { data: null, error: { message: 'timeout' } };
    render(<BadgesPanel courseId="c1" courseTitle="資料庫系統" />);
    await screen.findByText('學習達標');
    fireEvent.click(screen.getByRole('button', { name: '執行自動授予' }));
    fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '我已核對內容' }));
    fireEvent.click(screen.getByRole('button', { name: '確認授予' }));
    await waitFor(() => expect(screen.getByText('執行自動授予徽章未完成')).toBeTruthy());
    expect(screen.queryByText('自動授予已完成')).toBeNull();
  });
});
