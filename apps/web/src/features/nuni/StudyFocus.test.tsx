import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StudyFocus } from './StudyFocus';

beforeEach(() => {
  vi.useFakeTimers();
  render(<StudyFocus courses={['資料庫系統']} />);
  fireEvent.click(screen.getByText('專注計時'));
});
afterEach(() => {
  vi.useRealTimers();
});
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
function wake(seconds: number) {
  act(() => {
    vi.setSystemTime(Date.now() + seconds * 1000);
    window.dispatchEvent(new Event('pageshow'));
  });
}
it('uses one real deadline through backgrounding, pausing, and closing the panel', () => {
  click('開始 25 分鐘');
  wake(45);
  click('暫停');
  wake(1500);
  expect(screen.getByRole('timer').textContent).toBe('24:15');
  click('繼續');
  click('返回學習');
  wake(4800);
  fireEvent.click(screen.getByText('專注計時'));
  expect(screen.getByText('短休息')).toBeTruthy();
  expect(screen.getByText('1')).toBeTruthy();
  click('開始短休息 5 分鐘');
  wake(1);
  click('暫停');
  expect(screen.getByText('短休息已暫停')).toBeTruthy();
  click('繼續');
  wake(299);
  expect(screen.getByRole('timer').textContent).toBe('25:00');
});
it('offers a long break every fourth completed round and never counts an abandoned interval', () => {
  for (let round = 1; round <= 4; round++) {
    click('開始 25 分鐘');
    wake(1500);
    if (round < 4) click('略過休息');
  }
  click('開始長休息 15 分鐘');
  wake(30);
  click('暫停');
  expect(screen.getByText('長休息已暫停')).toBeTruthy();
  click('結束計時');
  click('返回計時');
  click('結束計時');
  click('確認結束');
  expect(screen.getByText('本次計時已結束')).toBeTruthy();
  expect(screen.getByText('4')).toBeTruthy();
  click('重新計時');
  expect(screen.getByText('0')).toBeTruthy();
});
