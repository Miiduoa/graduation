import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import type { DormResident } from '@campus/shared/src/dormWorkflow';
import { DormResidentsPanel } from '../components/dorm/DormResidentsPanel';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

const lin: DormResident = {
  id: 'h1',
  studentId: '***123',
  name: '林同學',
  building: '善牧樓',
  room: 'A302',
  bed: '1',
};

test('removal needs review and a server reply before reading as done (R513–R515)', async () => {
  const call = jest.fn(async () => ({ success: true }));
  const ui = render(
    <DormResidentsPanel residents={[lin]} call={call as never} refresh={async () => undefined} />,
  );
  fireEvent.press(ui.getByLabelText('移出住宿生：林同學'));
  fireEvent.press(ui.getByText('確認內容'));
  fireEvent.press(ui.getByText('確認移出名冊'));
  expect(call).not.toHaveBeenCalled();
  fireEvent.press(ui.getByRole('checkbox', { name: '我已核對內容' }));
  await act(async () => fireEvent.press(ui.getByText('確認移出名冊')));
  await waitFor(() => expect(ui.getByText('住宿生已移出名冊')).toBeTruthy());
  expect(call).toHaveBeenCalledWith({ action: 'deactivateResident', studentId: 'h1' });
});

test('a failed removal stays unconfirmed until the roster no longer lists the resident (R516)', async () => {
  const call = jest.fn(async () => {
    throw new Error('網路中斷');
  });
  const ui = render(
    <DormResidentsPanel
      residents={[lin]}
      rosterComplete
      call={call as never}
      refresh={async () => undefined}
    />,
  );
  fireEvent.press(ui.getByLabelText('移出住宿生：林同學'));
  fireEvent.press(ui.getByText('確認內容'));
  fireEvent.press(ui.getByRole('checkbox', { name: '我已核對內容' }));
  await act(async () => fireEvent.press(ui.getByText('確認移出名冊')));
  await waitFor(() => expect(ui.getByText('移出住宿名冊未完成')).toBeTruthy());
  expect(ui.getByText('網路中斷')).toBeTruthy();
  await act(async () => fireEvent.press(ui.getByText('查詢目前狀態')));
  await waitFor(() => expect(ui.getByText('名冊中仍有這位住宿生')).toBeTruthy());
  // A partly loaded roster that does not list the resident proves nothing.
  ui.rerender(
    <DormResidentsPanel
      residents={[]}
      rosterComplete={false}
      call={call as never}
      refresh={async () => undefined}
    />,
  );
  expect(ui.getByText('名冊尚未全部載入，無法確認')).toBeTruthy();
  expect(ui.queryByText('住宿生已移出名冊')).toBeNull();
  ui.rerender(
    <DormResidentsPanel
      residents={[]}
      rosterComplete
      call={call as never}
      refresh={async () => undefined}
    />,
  );
  expect(ui.getByText('住宿生已移出名冊')).toBeTruthy();
});

test('a bed already held by someone else does not confirm an import', () => {
  const other: DormResident = { ...lin, id: 'h2', studentId: '***999', name: '陳同學' };
  const { dormImportVisible } = jest.requireActual('@campus/shared/src/dormResidentsFlow');
  const rows = [{ studentId: '411000123', building: '善牧樓', room: 'A302', bed: '1' }];
  expect(dormImportVisible(rows, [other])).toBe(false);
  expect(dormImportVisible(rows, [lin])).toBe(true);
});

test('the roster can be searched by name or student id (R507)', () => {
  const chen: DormResident = { ...lin, id: 'h2', studentId: '***145', name: '陳同學', bed: '2' };
  const ui = render(
    <DormResidentsPanel residents={[lin, chen]} call={jest.fn() as never} refresh={async () => undefined} />,
  );
  fireEvent.changeText(ui.getByLabelText('搜尋姓名或學號'), '145');
  expect(ui.queryByLabelText('移出住宿生：林同學')).toBeNull();
  expect(ui.getByLabelText('移出住宿生：陳同學')).toBeTruthy();
});

test('CSV problems are listed per line without sending (R512)', () => {
  const call = jest.fn();
  const ui = render(
    <DormResidentsPanel residents={[]} call={call as never} refresh={async () => undefined} />,
  );
  fireEvent.press(ui.getByLabelText('匯入住宿名冊'));
  fireEvent.changeText(ui.getByLabelText('住宿生 CSV'), '411,善牧樓,A302\n');
  fireEvent.press(ui.getByText('確認內容'));
  expect(ui.getByText('住宿名冊需要修正')).toBeTruthy();
  expect(ui.getByText('需要學號、棟、房、床四欄')).toBeTruthy();
  expect(call).not.toHaveBeenCalled();
});
