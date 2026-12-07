import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { SchoolScopePlaceholder } from './SchoolScopePlaceholder';

const state = vi.hoisted(() => ({
  selection: null as null | {
    loading: boolean;
    catalogStatus: 'loading' | 'ready' | 'error';
    selectedSchoolId: string | null;
    selectionError: string | null;
    onRetryCatalog?: () => void;
  },
}));
vi.mock('./SelectedSchoolProvider', () => ({ useOptionalSelectedSchool: () => state.selection }));
vi.mock('./SchoolSelector', () => ({
  SchoolSelector: () => (
    <label>
      瀏覽校園
      <select />
    </label>
  ),
}));

beforeEach(() => {
  state.selection = {
    loading: false,
    catalogStatus: 'ready',
    selectedSchoolId: null,
    selectionError: null,
  };
});

it('pauses the page on a failed directory read and retries the directory in place', () => {
  const retry = vi.fn();
  state.selection = { ...state.selection!, catalogStatus: 'error', onRetryCatalog: retry };
  render(<SchoolScopePlaceholder />);
  const alert = screen.getByRole('alert');
  expect(alert.getAttribute('data-kind')).toBe('error');
  expect(alert.textContent).toContain('校園目錄暫時無法讀取');
  // Never falls back to another school's data, and never offers a selector it cannot fill.
  expect(screen.queryByRole('combobox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新讀取校園' }));
  expect(retry).toHaveBeenCalledOnce();
});

it('names an unknown campus and asks for a new choice', () => {
  state.selection = {
    ...state.selection!,
    selectedSchoolId: 'gone',
    selectionError: '先前選擇的校園不在目前目錄，請重新選擇。',
  };
  render(<SchoolScopePlaceholder />);
  const region = screen.getByRole('region', { name: '重新選擇校園' });
  expect(region.querySelector('[data-kind="unavailable"]')?.textContent).toContain(
    '找不到這所校園',
  );
  expect(screen.getByRole('combobox', { name: '瀏覽校園' })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('asks for a campus before showing campus-bound content', () => {
  render(<SchoolScopePlaceholder />);
  const region = screen.getByRole('region', { name: '選擇校園資料範圍' });
  expect(region.querySelector('[data-kind="empty"]')).toBeTruthy();
  expect(screen.getByRole('heading', { name: '先選擇要瀏覽的校園' })).toBeTruthy();
  expect(screen.getByRole('combobox', { name: '瀏覽校園' })).toBeTruthy();
});

it('announces the directory check while it is still loading', () => {
  state.selection = { ...state.selection!, loading: true, catalogStatus: 'loading' };
  render(<SchoolScopePlaceholder />);
  expect(screen.getByRole('status').textContent).toContain('正在確認校園目錄…');
  expect(screen.queryByRole('combobox')).toBeNull();
});
