import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ClubExportPanel } from './ClubExportPanel';

afterEach(() => vi.restoreAllMocks());

const view = {
  members: [{ id: 'a', name: '甲', role: 'member' }],
  events: [{ id: 'e', title: '迎新', startsAt: 0, location: '活動中心', registered: 1, checkedIn: 0 }],
} as never;

it('lists what the CSV contains and only reports a browser hand-off (R944D)', () => {
  const create = vi.fn(() => 'blob:x');
  const revoke = vi.fn();
  Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  const onBack = vi.fn();
  render(<ClubExportPanel view={view} clubName="吉他社" onBack={onBack} />);
  expect(screen.getByRole('heading', { name: '分享社團名冊與活動' })).toBeTruthy();
  expect(screen.getByText('社員 1 人・活動 1 場')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '下載 CSV' }));
  expect(click).toHaveBeenCalled();
  expect(screen.getByText('已交給瀏覽器下載')).toBeTruthy();
  expect(screen.queryByText(/^已儲存/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '返回社團管理' }));
  expect(onBack).toHaveBeenCalled();
});
