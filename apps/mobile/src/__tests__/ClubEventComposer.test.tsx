import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ClubEventComposer } from '../components/ClubEventComposer';

const future = (days: number, hour: number) => {
  const d = new Date(Date.now() + days * 86400000 + 8 * 3600000);
  return `${d.toISOString().slice(0, 10)} ${String(hour).padStart(2, '0')}:00`;
};

function fill(view: ReturnType<typeof render>, overrides: Record<string, string> = {}) {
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
    fireEvent.changeText(view.getByLabelText(label), value);
}

it('keeps validation on the fields (R559)', () => {
  const create = jest.fn();
  const view = render(<ClubEventComposer clubName="攝影社" busy={false} create={create} onRefresh={() => {}} />);
  fill(view, { 結束時間: future(5, 13), 名額: '0' });
  fireEvent.press(view.getByText('確認內容'));
  expect(view.getByText('結束須晚於開始')).toBeTruthy();
  expect(view.getByText('名額需大於 0')).toBeTruthy();
  expect(create).not.toHaveBeenCalled();
});

it('requires review and shows the receipt after the server confirms (R556–R557)', async () => {
  const create = jest.fn(async () => 'done' as const);
  const view = render(<ClubEventComposer clubName="攝影社" busy={false} create={create} onRefresh={() => {}} />);
  fill(view);
  fireEvent.press(view.getByText('確認內容'));
  expect(view.getByText('30 人 · 只限社員')).toBeTruthy();
  expect(view.getByRole('button', { name: '建立活動' }).props.accessibilityState.disabled).toBe(true);
  fireEvent.press(view.getByLabelText('我已核對內容'));
  fireEvent.press(view.getByRole('button', { name: '建立活動' }));
  expect(await view.findByRole('header', { name: '社團活動已建立' })).toBeTruthy();
  expect(create).toHaveBeenCalledTimes(1);
});

it('keeps the draft after a failed write (R558)', async () => {
  const view = render(
    <ClubEventComposer clubName="攝影社" busy={false} create={async () => 'failed'} onRefresh={() => {}} />,
  );
  fill(view);
  fireEvent.press(view.getByText('確認內容'));
  fireEvent.press(view.getByLabelText('我已核對內容'));
  fireEvent.press(view.getByRole('button', { name: '建立活動' }));
  expect(await view.findByText('建立社團活動未完成')).toBeTruthy();
  expect(view.getByLabelText('活動名稱').props.value).toBe('校園攝影走讀');
});
