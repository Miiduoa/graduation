import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FocusTimerPage from './page';

const navigation = { query: '', push: vi.fn() };
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(navigation.query),
  useRouter: () => ({ push: navigation.push, replace: vi.fn() }),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children, title }: { children: React.ReactNode; title?: string }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

describe('FocusTimerPage', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    navigation.query = '';
  });
  afterEach(() => vi.useRealTimers());

  it('runs through focus, pause and end confirmation without claiming a saved record', () => {
    navigation.query = 'course=資料庫系統';
    render(<FocusTimerPage />);
    expect(screen.getByRole('heading', { level: 1, name: '專注計時' })).toBeTruthy();
    expect(screen.getByTestId('focus-clock').textContent).toBe('25:00');
    fireEvent.click(screen.getByRole('button', { name: '開始 25 分鐘' }));
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByRole('heading', { level: 1, name: '專注中' })).toBeTruthy();
    expect(screen.getByTestId('focus-clock').textContent).toBe('24:58');
    fireEvent.click(screen.getByRole('button', { name: '暫停' }));
    expect(screen.getByRole('heading', { level: 1, name: '計時已暫停' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '結束本次計時' }));
    expect(screen.getByRole('heading', { level: 1, name: '結束本次計時？' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '結束' }));
    expect(screen.getAllByText('本次計時已結束').length).toBeGreaterThan(0);
    expect(screen.queryByText(/已儲存|已同步/)).toBeNull();
  });

  it('shows the short break after skipping a focus round, and no sample course', () => {
    render(<FocusTimerPage />);
    expect(screen.queryByText('資料庫系統')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '開始 25 分鐘' }));
    fireEvent.click(screen.getByRole('button', { name: '跳過' }));
    expect(screen.getByRole('heading', { level: 1, name: '短休息' })).toBeTruthy();
    expect(screen.getByTestId('focus-clock').textContent).toBe('05:00');
    expect(screen.getByRole('button', { name: '跳過休息' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '開始休息' }));
    expect(screen.getByRole('heading', { level: 1, name: '休息中' })).toBeTruthy();
  });
});
