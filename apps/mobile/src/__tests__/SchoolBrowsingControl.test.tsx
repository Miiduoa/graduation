import React from 'react';
import { Modal } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { SchoolBrowsingControl } from '../components/SchoolBrowsingControl';
import { fetchSchoolDirectory } from '../services/schoolDirectory';

let mockReducedMotion = false;
jest.mock('../hooks/useReducedMotion', () => ({ useReducedMotion: () => mockReducedMotion }));
const mockSetSelection = jest.fn();
let mockSchool = { id: 'puli', name: '埔里學院' };
jest.mock('../state/school', () => ({
  useSchool: () => ({ school: mockSchool, setSelection: mockSetSelection }),
}));
jest.mock('../services/schoolDirectory', () => ({ fetchSchoolDirectory: jest.fn() }));
const mockHaptics = {
  enabled: true,
  selection: jest.fn(),
  commit: jest.fn(),
  success: jest.fn(),
  warning: jest.fn(),
  destructive: jest.fn(),
};
jest.mock('../ui/haptics', () => ({
  ...jest.requireActual('../ui/haptics'),
  useHaptics: () => mockHaptics,
}));

const directory = [
  { id: 'puli', name: '埔里學院', code: 'PULI' },
  { id: 'pu', name: '靜宜大學', shortName: '靜宜', integrationStatus: { enabled: false } },
  { id: 'other', name: '其他學院', code: 'PU' },
  { id: 'nccu', name: '國立政治大學', shortName: '政大' },
  { id: 'ntu', name: '國立臺灣大學', shortName: '臺大', code: 'NTU' },
];

beforeEach(() => {
  jest.clearAllMocks();
  mockReducedMotion = false;
  mockSchool = { id: 'puli', name: '埔里學院' };
  jest.mocked(fetchSchoolDirectory).mockResolvedValue(directory);
});

test('搜尋正規化代號、中文名與簡稱，完全相符優先且不自動選校', async () => {
  const view = render(<SchoolBrowsingControl />);
  fireEvent.press(view.getByLabelText('目前瀏覽埔里學院，選擇其他學校'));
  await waitFor(() => expect(view.getByText('5 所學校')).toBeTruthy());
  const input = view.getByLabelText('搜尋學校');
  fireEvent.changeText(input, ' Ｐ Ｕ ');
  expect(view.getAllByLabelText(/^選擇.*學/).map(row => row.props.accessibilityLabel))
    .toEqual(['選擇靜宜大學', '選擇其他學院', '選擇埔里學院']);
  expect(mockSetSelection).not.toHaveBeenCalled();
  for (const query of ['Nc Cu', '政 大', '國立政治大學']) {
    fireEvent.changeText(input, query);
    expect(view.getByLabelText('選擇國立政治大學')).toBeTruthy();
    expect(view.getByText('1 所學校')).toBeTruthy();
  }
  fireEvent.changeText(input, '台 大');
  expect(view.getByLabelText('選擇國立臺灣大學')).toBeTruthy();
  fireEvent.changeText(input, 'missing');
  expect(view.getByText('找不到符合的學校，請換個關鍵字。')).toBeTruthy();
  fireEvent.changeText(input, 'Providence');
  expect(view.getByText('Providence University')).toBeTruthy();
  expect(view.getByText('Providence University')).toBeTruthy();
  expect(view.getByLabelText('選擇靜宜大學').props.accessibilityHint).toBe('Providence University');
  expect(view.getByText('1 所學校')).toBeTruthy();
  expect(mockSetSelection).not.toHaveBeenCalled();
  fireEvent.press(view.getByLabelText('選擇靜宜大學'));
  expect(mockSetSelection).toHaveBeenCalledWith(expect.objectContaining({ schoolId: 'pu' }));
  expect(directory[1].integrationStatus?.enabled).toBe(false);
});

test('the masthead pill names the campus, opens the same picker, and ticks only for a real change', async () => {
  const view = render(<SchoolBrowsingControl variant="masthead" />);
  const pill = view.getByTestId('school-picker-open');
  expect(pill.props.accessibilityLabel).toBe('目前瀏覽埔里學院，選擇其他學校');
  expect(view.getByText('埔里學院')).toBeTruthy();
  fireEvent.press(pill);
  await view.findByText('5 所學校');
  // Name-only picker (#1055): the sheet carries no switching note.
  expect(view.queryByText('切換公開校園資訊，已登入的學校帳號與個人資料權限會維持原設定。')).toBeNull();
  fireEvent.press(view.getByTestId('school-picker-option-puli'));
  expect(mockHaptics.selection).not.toHaveBeenCalled();
  fireEvent.press(view.getByTestId('school-picker-open'));
  await view.findByText('5 所學校');
  fireEvent.press(view.getByTestId('school-picker-option-ntu'));
  expect(mockHaptics.selection).toHaveBeenCalledTimes(1);
  expect(mockSetSelection).toHaveBeenLastCalledWith(expect.objectContaining({ schoolId: 'ntu' }));
});

test('the compact header control is the same complete pill, not a partly ruled box', async () => {
  const view = render(<SchoolBrowsingControl compact />);
  const pill = view.getByTestId('school-picker-open');
  expect(pill.props.accessibilityLabel).toBe('目前瀏覽埔里學院，選擇其他學校');
  expect(view.getByText('埔里學院')).toBeTruthy();
  expect(view.queryByText('切換')).toBeNull();
  const flat = (Array.isArray(pill.props.style) ? pill.props.style : [pill.props.style])
    .flat(Infinity)
    .filter(Boolean)
    .reduce((all: Record<string, unknown>, part: Record<string, unknown>) => ({ ...all, ...part }), {});
  // A full hairline outline on every side (no lone bottom rule) and a 44 dp target.
  expect(flat.borderWidth).toBeGreaterThan(0);
  expect(flat.borderBottomWidth).toBeUndefined();
  expect(flat.minHeight).toBe(44);
  fireEvent.press(pill);
  await view.findByText('5 所學校');
});

test('first-time picker does not preselect a campus; tapping a search match is an explicit choice', async () => {
  mockSchool = { id: '', name: '尚未選校' };
  const view = render(<SchoolBrowsingControl />);
  fireEvent.press(view.getByRole('button', { name: '選擇我的學校' }));
  await view.findByText('5 所學校');
  expect(view.queryByText('目前選擇')).toBeNull();
  fireEvent.changeText(view.getByTestId('school-picker-search'), '台大');
  expect(mockSetSelection).not.toHaveBeenCalled();
  fireEvent.press(view.getByTestId('school-picker-option-ntu'));
  expect(mockSetSelection).toHaveBeenCalledWith(expect.objectContaining({ schoolId: 'ntu', code: 'NTU' }));
});

test('the inline service picker searches immediately and cancels without selecting a school', async () => {
  mockSchool = { id: '', name: '尚未選校' };
  const onCancel = jest.fn();
  const view = render(<SchoolBrowsingControl destination={{ title: '圖書館', onChoose: jest.fn(), onCancel }} />);
  expect(await view.findByLabelText('選擇靜宜大學')).toBeTruthy();
  expect(view.queryByTestId('school-picker-open')).toBeNull();
  expect(view.getByText('選擇校園 · 圖書館')).toBeTruthy();
  fireEvent.changeText(view.getByTestId('school-picker-search'), 'missing');
  expect(view.getByText('找不到符合的學校，請換個關鍵字。')).toBeTruthy();
  fireEvent.press(view.getByLabelText('取消開啟圖書館'));
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(mockSetSelection).not.toHaveBeenCalled();
});

test('choosing a campus in a service route commits it without invoking cancellation', async () => {
  mockSchool = { id: '', name: '尚未選校' };
  const onCancel = jest.fn();
  const onChoose = jest.fn();
  const view = render(<SchoolBrowsingControl destination={{ title: '公車查詢', onChoose, onCancel }} />);
  fireEvent.press(await view.findByTestId('school-picker-option-pu'));
  fireEvent.press(view.getByTestId('school-picker-option-ntu'));
  fireEvent.press(view.getByLabelText('取消開啟公車查詢'));
  expect(onChoose.mock.calls).toEqual([['pu']]);
  expect(mockSetSelection).toHaveBeenCalledTimes(1);
  expect(mockSetSelection).toHaveBeenCalledWith(expect.objectContaining({ schoolId: 'pu' }));
  expect(onCancel).not.toHaveBeenCalled();
});

test('the school-switch sheet respects a live change in motion preferences', async () => {
  const view = render(<SchoolBrowsingControl />);
  fireEvent.press(view.getByTestId('school-picker-open'));
  await view.findByTestId('school-picker-option-pu');
  expect(view.UNSAFE_getByType(Modal).props.animationType).toBe('slide');
  mockReducedMotion = true;
  view.rerender(<SchoolBrowsingControl />);
  expect(view.UNSAFE_getByType(Modal).props.animationType).toBe('none');
  expect(view.getByTestId('school-picker-option-pu')).toBeTruthy();
});

test('large text leaves room for a bilingual result and cancel control while typing', async () => {
  const dimensions = jest.spyOn(require('react-native'), 'useWindowDimensions');
  dimensions.mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 2.4 });
  try {
    const onCancel = jest.fn();
    const view = render(<SchoolBrowsingControl destination={{ title: '圖書館', onChoose: jest.fn(), onCancel }} />);
    await view.findByTestId('school-picker-option-pu');
    const search = view.getByTestId('school-picker-search');
    fireEvent(search, 'focus');
    fireEvent.changeText(search, 'Providence');
    expect(view.queryByText('選擇校園 · 圖書館')).toBeNull();
    expect(view.getByText('1 所學校')).toBeTruthy();
    expect(view.getByText('Providence University')).toBeTruthy();
    fireEvent.press(view.getByLabelText('取消開啟圖書館'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  } finally { dimensions.mockRestore(); }
});
