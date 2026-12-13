import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ClubEventComposer } from './ClubEventComposer';

const future = (days: number, hour: number) => {
  const d = new Date(Date.now() + days * 86400000 + 8 * 3600000);
  return `${d.toISOString().slice(0, 10)}T${String(hour).padStart(2, '0')}:00`;
};

function fill(overrides: Record<string, string> = {}) {
  const values: Record<string, string> = {
    活動名稱: '校園攝影走讀',
    地點: '圖書館前',
    開始時間: future(5, 14),
    結束時間: future(5, 16),
    名額: '30',
    報名截止: future(4, 18),
    取消截止: future(4, 20),
    ...overrides,
  };
  for (const [label, value] of Object.entries(values))
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

it('points validation errors at the field and does not submit (R559D)', () => {
  const create = vi.fn();
  render(<ClubEventComposer clubName="攝影社" busy={false} create={create} onRefresh={() => {}} />);
  fill({ 結束時間: future(5, 13), 名額: '0' });
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  expect(screen.getByText('結束須晚於開始')).toBeTruthy();
  expect(screen.getByText('名額需大於 0')).toBeTruthy();
  expect(create).not.toHaveBeenCalled();
});

it('requires review, then shows the receipt only after the server confirms (R556D–R557D)', async () => {
  const create = vi.fn(async () => 'done' as const);
  render(<ClubEventComposer clubName="攝影社" busy={false} create={create} onRefresh={() => {}} />);
  fill();
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  expect(screen.getByRole('heading', { name: '確認建立社團活動' })).toBeTruthy();
  expect(screen.getByText('30 人 · 只限社員')).toBeTruthy();
  const confirm = screen.getByRole('button', { name: '建立活動' }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(confirm);
  expect(await screen.findByRole('heading', { name: '社團活動已建立' })).toBeTruthy();
  expect(create).toHaveBeenCalledTimes(1);
});

it('keeps the draft after a failed write (R558D)', async () => {
  render(
    <ClubEventComposer clubName="攝影社" busy={false} create={async () => 'failed'} onRefresh={() => {}} />,
  );
  fill();
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '建立活動' }));
  expect(await screen.findByRole('heading', { name: '建立社團活動未完成' })).toBeTruthy();
  expect((screen.getByLabelText('活動名稱') as HTMLInputElement).value).toBe('校園攝影走讀');
  expect(screen.queryByText('社團活動已建立')).toBeNull();
});
