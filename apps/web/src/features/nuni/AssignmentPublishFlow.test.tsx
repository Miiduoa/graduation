import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NuniError } from '@campus/shared/src/nuni';
import { AssignmentPublishFlow } from './AssignmentPublishFlow';

function fill() {
  fireEvent.change(screen.getByLabelText(/作業名稱/), { target: { value: '第 6 週實作' } });
  fireEvent.change(screen.getByLabelText(/作業說明/), { target: { value: '上傳資料模型' } });
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '我已核對內容' }));
  fireEvent.click(screen.getByRole('button', { name: '發布作業' }));
}

describe('AssignmentPublishFlow (R028D–R031D)', () => {
  it('confirms before publishing and shows 已發布 only after the server answers', async () => {
    const publish = vi.fn().mockResolvedValue(undefined);
    render(<AssignmentPublishFlow courseTitle="資料庫設計實作" units={[]} publish={publish} />);
    expect(screen.getByText('參考期限不會自動停止收件。需要結束繳交時，請在作業內選擇「停止收件」。')).toBeTruthy();
    expect(screen.getByText('目前沒有章節。可先發布未分類內容，或到「學習路徑」建立章節。')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/作業名稱/), { target: { value: '第 6 週實作' } });
    fireEvent.change(screen.getByLabelText(/作業說明/), { target: { value: '上傳資料模型' } });
    fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
    expect(screen.getByRole('heading', { name: '確認發布課程作業' })).toBeTruthy();
    expect((screen.getByRole('button', { name: '發布作業' }) as HTMLButtonElement).disabled).toBe(true);
    expect(publish).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox', { name: '我已核對內容' }));
    fireEvent.click(screen.getByRole('button', { name: '發布作業' }));
    expect(await screen.findByRole('heading', { name: '課程作業已發布' })).toBeTruthy();
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({ title: '第 6 週實作', instructions: '上傳資料模型' }),
      expect.any(String),
    );
  });

  it('keeps the draft and idempotency key when the server did not answer', async () => {
    const publish = vi.fn().mockRejectedValue(new NuniError(500, 'REQUEST_FAILED'));
    render(<AssignmentPublishFlow courseTitle="資料庫設計實作" units={[]} publish={publish} />);
    fill();
    // No server answer is not the same as a refused write: say it is unconfirmed.
    expect(await screen.findByRole('heading', { name: '尚未確認作業是否已發布' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '發布課程作業未完成' })).toBeNull();
    expect(screen.queryByRole('heading', { name: '課程作業已發布' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '返回修改' }));
    expect((screen.getByLabelText(/作業名稱/) as HTMLInputElement).value).toBe('第 6 週實作');
    fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '我已核對內容' }));
    fireEvent.click(screen.getByRole('button', { name: '發布作業' }));
    await screen.findByRole('heading', { name: '尚未確認作業是否已發布' });
    expect(publish.mock.calls[0][1]).toBe(publish.mock.calls[1][1]);
  });

  it('shows 發布課程作業未完成 when the server refuses the write', async () => {
    const publish = vi.fn().mockRejectedValue(new NuniError(422, 'REQUEST_FAILED'));
    render(<AssignmentPublishFlow courseTitle="資料庫設計實作" units={[]} publish={publish} />);
    fill();
    expect(await screen.findByRole('heading', { name: '發布課程作業未完成' })).toBeTruthy();
    expect(screen.getByText('資料未確認儲存，已保留本次填寫內容。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '查看紀錄' })).toBeNull();
  });
});
