import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SchoolSelector } from './SchoolSelector';

const { selection } = vi.hoisted(() => {
  const schools = [
    { id: 'pu', name: '靜宜大學', shortName: '靜宜', code: 'PU', status: 'open' },
    { id: 'ntu', name: '國立臺灣大學', shortName: '臺大', code: 'NTU', status: 'not-open' },
    { id: 'nccu', name: '國立政治大學', shortName: '政大', status: 'not-open' },
  ];
  return {
    selection: {
      schools,
      selectedSchool: schools[0] as (typeof schools)[number] | null,
      selectedSchoolId: 'pu' as string | null,
      selectSchool: vi.fn(),
      loading: false,
      catalogStatus: 'ready',
      selectionError: null,
      requestedUnavailable: false,
    },
  };
});
vi.mock('./SelectedSchoolProvider', () => ({ useSelectedSchool: () => selection }));
beforeEach(() => {
  selection.selectSchool.mockClear();
  selection.selectedSchool = selection.schools[0];
  selection.selectedSchoolId = 'pu';
  selection.loading = false;
  selection.catalogStatus = 'ready';
  selection.requestedUnavailable = false;
});

it.each(['browse', 'name'] as const)('keeps an unconfirmed campus distinct from all-campus browsing (%s)', (variant) => {
  selection.selectedSchool = null;
  selection.selectedSchoolId = null;
  selection.loading = true;
  const { container, rerender } = render(<SchoolSelector compact variant={variant} />);
  const summary = () => container.querySelector('summary')!;
  expect(summary().textContent).toContain('確認校園中…');
  expect(summary().textContent).not.toContain('不限校園');
  expect(summary().getAttribute('aria-busy')).toBe('true');

  selection.loading = false;
  selection.catalogStatus = 'loading';
  rerender(<SchoolSelector compact variant={variant} />);
  expect(summary().textContent).toContain('確認校園中…');

  selection.catalogStatus = 'error';
  rerender(<SchoolSelector compact variant={variant} />);
  expect(summary().textContent).toContain('校園暫時無法讀取');
  expect(summary().textContent).not.toContain('不限校園');

  selection.catalogStatus = 'ready';
  selection.selectedSchool = selection.schools[0];
  selection.selectedSchoolId = 'pu';
  rerender(<SchoolSelector compact variant={variant} />);
  expect(summary().textContent).toContain('靜宜');
  expect(summary().hasAttribute('aria-busy')).toBe(false);
  expect(selection.selectSchool).not.toHaveBeenCalled();
});

it('uses all-campus wording only after a confirmed empty selection', () => {
  selection.selectedSchool = null;
  selection.selectedSchoolId = null;
  const { container } = render(<SchoolSelector compact variant="name" />);
  expect(container.querySelector('summary')?.textContent).toBe('不限校園');
  expect(container.querySelector('summary')?.getAttribute('aria-label')).toBe('切換校園：不限校園');
});

it('keeps an unavailable URL campus visibly unresolved until the visitor makes a choice', () => {
  selection.selectedSchool = null;
  selection.selectedSchoolId = null;
  selection.requestedUnavailable = true;
  const { container } = render(<SchoolSelector compact variant="name" />);
  const details = container.querySelector('details')!;
  expect(details.querySelector('summary')?.textContent).toBe('重新選擇校園');
  details.open = true;
  expect((screen.getByRole('combobox', { name: '瀏覽校園' }) as HTMLSelectElement).value).toBe('__unavailable');
  expect((screen.getByRole('option', { name: '請重新選擇校園' }) as HTMLOptionElement).disabled).toBe(true);
  expect(selection.selectSchool).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('combobox', { name: '瀏覽校園' }), { target: { value: '' } });
  expect(selection.selectSchool).toHaveBeenCalledWith(null);
});

describe('school selector usability', () => {
  it('supports full-width input and reports the number of actual matches', () => {
    render(<SchoolSelector />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ＰＵ' } });
    expect(screen.getByRole('status').textContent).toBe('找到 1 所校園');
    expect(selection.selectSchool).not.toHaveBeenCalled();
  });
  it('finds an unopened school by id while keeping its status label', () => {
    render(<SchoolSelector />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' N c C u ' } });
    expect(screen.getByRole('status').textContent).toBe('找到 1 所校園');
    const match = screen.getByRole('button', { name: /國立政治大學.*校務尚未開通/ });
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByText('目前瀏覽：靜宜大學')).toBeTruthy();
    expect(selection.selectSchool).not.toHaveBeenCalled();
    fireEvent.click(match);
    expect(selection.selectSchool).toHaveBeenCalledOnce();
    expect(selection.selectSchool).toHaveBeenCalledWith('nccu');
  });

  it('lets visitors find a campus by its English name and then choose it explicitly', () => {
    render(<SchoolSelector />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'National Chengchi' } });
    expect(screen.getByRole('status').textContent).toBe('找到 1 所校園');
    expect(selection.selectSchool).not.toHaveBeenCalled();
    const result = screen.getByRole('button', { name: /國立政治大學/ });
    expect(result.textContent).toContain('National Chengchi University');
    fireEvent.click(result);
    expect(selection.selectSchool).toHaveBeenCalledWith('nccu');
  });

  it('distinguishes nearby English matches without adding English labels to Chinese and code searches', () => {
    const existing = selection.schools;
    selection.schools = [
      { id: 'ntust', name: '國立臺灣科技大學', code: 'NTUST', shortName: '臺科大', status: 'not-open' },
      ...existing,
    ];
    try {
      render(<SchoolSelector />);
      const search = screen.getByRole('searchbox');
      fireEvent.change(search, { target: { value: 'National Taiwan University' } });
      const [university, technology] = screen.getAllByRole('button', { name: /國立臺灣/ });
      expect(university.textContent).toContain('National Taiwan University');
      expect(university.textContent).not.toContain('Technology');
      expect(technology.textContent).toContain('National Taiwan University of Science and Technology');
      for (const value of ['台大', 'NTU']) {
        fireEvent.change(search, { target: { value } });
        expect(screen.getByRole('button', { name: /國立臺灣大學/ }).textContent).not.toContain('National');
      }
      expect(selection.selectSchool).not.toHaveBeenCalled();
    } finally {
      selection.schools = existing;
    }
  });

  it('marks the current result and keeps all-campus browsing available during search', () => {
    render(<SchoolSelector />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '大學' } });
    expect(
      screen.getByRole('button', { name: /靜宜大學.*目前選擇/ }).getAttribute('aria-current'),
    ).toBe('true');
    expect(screen.getByRole('button', { name: /國立臺灣大學/ }).hasAttribute('aria-current')).toBe(
      false,
    );
    fireEvent.click(screen.getByRole('button', { name: '不限校園' }));
    expect(selection.selectSchool).toHaveBeenCalledWith(null);
  });

  it('reveals further matches without committing a new school or changing the count', () => {
    const additional = Array.from({ length: 4 }, (_, i) => ({
      ...selection.schools[0],
      name: `大學${i + 4}`,
      id: `id-${i}`,
    }));
    const existing = selection.schools;
    selection.schools = [...existing, ...additional];
    try {
      render(<SchoolSelector />);
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: '大學' } });
      expect(screen.getByRole('status').textContent).toBe('找到 7 所校園');
      const more = screen.getByText('其餘 2 所校園');
      expect(more.closest('details')?.open).toBe(false);
      fireEvent.click(more);
      expect(more.closest('details')?.open).toBe(true);
      expect(selection.selectSchool).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: /大學7/ }));
      expect(selection.selectSchool).toHaveBeenCalledWith('id-3');
    } finally {
      selection.schools = existing;
    }
  });

  it('restores the compact trigger after choosing a search result', () => {
    const { container } = render(<SchoolSelector compact />);
    const details = container.querySelector('details')!;
    details.open = true;
    const search = screen.getByRole('searchbox');
    fireEvent.change(search, { target: { value: ' NTU ' } });
    search.focus();
    fireEvent.keyDown(search, { key: 'ArrowDown', isComposing: true });
    fireEvent.keyDown(search, { key: 'ArrowDown', keyCode: 229 });
    fireEvent.keyDown(search, { key: 'ArrowDown', altKey: true });
    expect(document.activeElement).toBe(search);
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    const match = screen.getByRole('button', { name: /國立臺灣大學/ });
    expect(document.activeElement).toBe(match);
    expect(selection.selectSchool).not.toHaveBeenCalled();
    fireEvent.click(match);
    expect(selection.selectSchool).toHaveBeenCalledWith('ntu');
    expect(details.open).toBe(false);
    expect(document.activeElement).toBe(details.querySelector('summary'));
  });
  it('keeps the current school clearly separate from unmatched results', () => {
    render(<SchoolSelector />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '不存在的學校' } });
    expect(screen.getByRole('status').textContent).toContain('找不到符合的校園');
    expect(screen.getByRole('option', { name: '靜宜大學（目前選擇）' })).toBeTruthy();
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('pu');
    expect(selection.selectSchool).not.toHaveBeenCalled();
  });
  it('clears only the search and returns focus to its field', () => {
    render(<SchoolSelector />);
    const input = screen.getByRole('searchbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '臺灣' } });
    fireEvent.click(screen.getByRole('button', { name: '清除搜尋' }));
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
    expect(selection.selectSchool).not.toHaveBeenCalled();
  });
  it('closes after an explicit choice and returns focus to the school summary', () => {
    const { container } = render(<SchoolSelector compact />);
    const details = container.querySelector('details')!;
    details.open = true;
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'ntu' } });
    expect(selection.selectSchool).toHaveBeenCalledWith('ntu');
    expect(details.open).toBe(false);
    expect(document.activeElement).toBe(details.querySelector('summary'));
  });
  it('closes when keyboard focus leaves without stealing that focus', () => {
    const { container } = render(
      <>
        <SchoolSelector compact />
        <button>下一個操作</button>
      </>,
    );
    const details = container.querySelector('details')!;
    details.open = true;
    const next = screen.getByRole('button', { name: '下一個操作' });
    fireEvent.blur(screen.getByRole('searchbox'), { relatedTarget: next });
    expect(details.open).toBe(false);
    expect(selection.selectSchool).not.toHaveBeenCalled();
  });
  it('ignores Escape during IME composition, otherwise closes and restores focus', () => {
    const { container } = render(<SchoolSelector compact />);
    const details = container.querySelector('details')!;
    details.open = true;
    const input = screen.getByRole('searchbox');
    fireEvent.keyDown(input, { key: 'Escape', isComposing: true });
    expect(details.open).toBe(true);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(details.open).toBe(false);
    expect(document.activeElement).toBe(details.querySelector('summary'));
  });
});

it('closes the school picker without changing the selected school', () => {
  const { container } = render(<SchoolSelector compact />);
  const details = container.querySelector('details')!;
  details.open = true;
  fireEvent.click(screen.getByRole('button', { name: '關閉校園選擇' }));
  expect(details.open).toBe(false);
  expect(selection.selectSchool).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(details.querySelector('summary'));
});

it('offers schools with live services in one tap on the timetable setup, until a search starts', () => {
  selection.selectedSchool = null;
  selection.selectedSchoolId = null;
  const onChoose = vi.fn();
  render(<SchoolSelector variant="timetable" onChoose={onChoose} />);
  const quick = within(screen.getByRole('group', { name: '已開通校務的校園' }));
  expect(quick.getAllByRole('button').map((button) => button.textContent)).toEqual(['靜宜大學']);

  // Typing replaces the shortcut with search results, so a school is never listed twice.
  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋校園' }), { target: { value: '靜宜' } });
  expect(screen.queryByRole('group', { name: '已開通校務的校園' })).toBeNull();
  expect(screen.getAllByRole('button', { name: /靜宜大學/ })).toHaveLength(1);
  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋校園' }), { target: { value: '' } });

  fireEvent.click(screen.getByRole('button', { name: '靜宜大學' }));
  expect(onChoose).toHaveBeenCalledWith('pu');
  expect(selection.selectSchool).toHaveBeenCalledWith('pu');
});

it('keeps the one-tap shortcut out of the header picker and out of a directory where every school is live', () => {
  selection.selectedSchool = null;
  selection.selectedSchoolId = null;
  const { unmount } = render(<SchoolSelector />);
  expect(screen.queryByRole('group', { name: '已開通校務的校園' })).toBeNull();
  unmount();

  const original = selection.schools.slice();
  selection.schools.push(
    ...['a', 'b', 'c', 'd'].map((id) => ({ id, name: `合成校園 ${id}`, shortName: id, status: 'open' })),
  );
  try {
    render(<SchoolSelector variant="timetable" />);
    expect(screen.queryByRole('group', { name: '已開通校務的校園' })).toBeNull();
    expect(screen.getByRole('combobox', { name: '瀏覽校園' })).toBeTruthy();
  } finally {
    selection.schools.splice(0, selection.schools.length, ...original);
  }
});
