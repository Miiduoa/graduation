import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { DormResident } from '@campus/shared/src/dormWorkflow';
import { DormResidentsPanel } from './DormResidentsPanel';

const lin: DormResident = {
  id: 'h1',
  studentId: '***123',
  name: '林同學',
  building: '善牧樓',
  room: 'A302',
  bed: '1',
};

function setup(call = vi.fn(async () => ({ success: true })), residents = [lin]) {
  const refresh = vi.fn(async () => undefined);
  const view = render(
    <DormResidentsPanel residents={residents} call={call as never} refresh={refresh} />,
  );
  return { call, refresh, view };
}

it('removes a resident only after review and a server reply (R513D–R515D)', async () => {
  const { call } = setup();
  fireEvent.click(screen.getByRole('button', { name: '移出住宿生：林同學' }));
  expect(screen.getByRole('heading', { name: '移出住宿名冊' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  const send = screen.getByRole('button', { name: '確認移出名冊' }) as HTMLButtonElement;
  expect(send.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/我已核對內容/));
  fireEvent.click(send);
  expect(await screen.findByRole('heading', { name: '住宿生已移出名冊' })).toBeTruthy();
  expect(call).toHaveBeenCalledWith({ action: 'deactivateResident', studentId: 'h1' });
});

it('keeps the resident after a failed removal and checks the current roster (R516D)', async () => {
  const call = vi.fn(async () => {
    throw new Error('網路中斷');
  });
  const { refresh } = setup(call);
  fireEvent.click(screen.getByRole('button', { name: '移出住宿生：林同學' }));
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  fireEvent.click(screen.getByLabelText(/我已核對內容/));
  fireEvent.click(screen.getByRole('button', { name: '確認移出名冊' }));
  expect(await screen.findByRole('heading', { name: '移出住宿名冊未完成' })).toBeTruthy();
  expect(screen.getByText('網路中斷')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '住宿生已移出名冊' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查詢目前狀態' }));
  expect(await screen.findByText('名冊中仍有這位住宿生')).toBeTruthy();
  expect(refresh).toHaveBeenCalled();
});

it('lists CSV problems per line before sending anything (R512D)', () => {
  const { call } = setup();
  fireEvent.click(screen.getByRole('button', { name: /匯入住宿名冊/ }));
  fireEvent.change(screen.getByLabelText(/住宿生 CSV/), {
    target: { value: '411000123,善牧樓,A302,1\n411000123,善牧樓,A205,2\nbad line' },
  });
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  expect(screen.getByRole('heading', { name: '住宿名冊需要修正' })).toBeTruthy();
  expect(screen.getByText('名冊內學號重複')).toBeTruthy();
  expect(screen.getByText('需要學號、棟、房、床四欄')).toBeTruthy();
  expect(call).not.toHaveBeenCalled();
});

it('imports after confirmation and reports only the server reply (R508D–R510D)', async () => {
  const { call } = setup();
  fireEvent.click(screen.getByRole('button', { name: /匯入住宿名冊/ }));
  fireEvent.change(screen.getByLabelText(/住宿生 CSV/), {
    target: { value: '學號,棟,房,床\n411000123,善牧樓,A302,1' },
  });
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  expect(screen.getByRole('heading', { name: '確認匯入住宿名冊' })).toBeTruthy();
  fireEvent.click(screen.getByLabelText(/我已核對內容/));
  fireEvent.click(screen.getByRole('button', { name: '驗證並匯入' }));
  expect(await screen.findByRole('heading', { name: '住宿名冊已匯入' })).toBeTruthy();
  expect(call).toHaveBeenCalledWith({
    action: 'importResidents',
    rows: [{ studentId: '411000123', building: '善牧樓', room: 'A302', bed: '1' }],
  });
});
