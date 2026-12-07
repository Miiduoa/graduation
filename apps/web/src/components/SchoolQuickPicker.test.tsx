import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SchoolQuickPicker } from './SchoolQuickPicker';

const state = vi.hoisted(() => ({
  catalogStatus: 'ready' as 'ready' | 'loading' | 'error',
  selectSchool: vi.fn(),
  retry: vi.fn(),
}));
vi.mock('./SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => ({
    schools: [
      { id: 'pu', name: '靜宜大學', shortName: '靜宜', status: 'open' },
      { id: 'thu', name: '東海大學', shortName: '東海', status: 'not-open' },
      { id: 'nchu', name: '國立中興大學', shortName: '興大', status: 'not-open' },
    ],
    selectedSchool: null,
    selectedSchoolId: null,
    selectSchool: state.selectSchool,
    loading: false,
    catalogStatus: state.catalogStatus,
    onRetryCatalog: state.retry,
  }),
}));

beforeEach(() => {
  state.catalogStatus = 'ready';
  state.selectSchool.mockReset();
  state.retry.mockReset();
});
afterEach(cleanup);

it('offers schools with live services in one tap', () => {
  render(<SchoolQuickPicker label="選擇你的學校" />);
  const picker = screen.getByRole('group', { name: '選擇你的學校' });
  // Only the open school is a one-tap choice; the others are found by search.
  expect(within(picker).getAllByRole('button').map((button) => button.textContent)).toEqual(['靜宜大學']);
  fireEvent.click(within(picker).getByRole('button', { name: '靜宜大學' }));
  expect(state.selectSchool).toHaveBeenCalledWith('pu');
});

it('finds any other school by name and says when its services are not open yet', () => {
  render(<SchoolQuickPicker />);
  const field = screen.getByRole('searchbox', { name: '選擇學校：輸入校名搜尋' });
  fireEvent.change(field, { target: { value: '東海' } });
  const results = within(screen.getByRole('list', { name: '符合的學校' }));
  const option = results.getByRole('button', { name: /東海大學/ });
  expect(option.textContent).toContain('校務尚未開通，可先看公開資訊');
  fireEvent.click(option);
  expect(state.selectSchool).toHaveBeenCalledWith('thu');

  fireEvent.change(field, { target: { value: '不存在的學校' } });
  expect(screen.getByText('找不到「不存在的學校」，試試校名的前幾個字。')).toBeTruthy();
  expect(results.queryByRole('button')).toBeNull();
});

it('reports a loading or failed directory instead of an empty list', () => {
  state.catalogStatus = 'loading';
  const view = render(<SchoolQuickPicker />);
  expect(screen.getByRole('status').textContent).toBe('正在讀取學校清單…');
  expect(screen.queryByRole('searchbox')).toBeNull();
  state.catalogStatus = 'error';
  view.rerender(<SchoolQuickPicker />);
  expect(screen.getByRole('alert').textContent).toBe('學校清單暫時讀不到。');
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }));
  expect(state.retry).toHaveBeenCalledOnce();
});
