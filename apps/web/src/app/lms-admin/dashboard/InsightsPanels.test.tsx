import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AtRiskPanel, CourseSearchResults, type AtRiskStudent } from './InsightsPanels';

const student: AtRiskStudent = {
  studentId: 'uuid-secret-1',
  name: '陳同學',
  missingAssignments: 4,
  quizzesNotAttempted: 2,
  peerReviewsPending: 1,
  weightedPercent: 48,
  riskLevel: 'critical',
};

it('lists flagged students by name, opens their course status, and returns', () => {
  render(<AtRiskPanel courseTitle="資料庫系統" state={{ kind: 'ready', rows: [student] }} onRetry={() => {}} />);
  expect(screen.getByText('陳同學')).toBeTruthy();
  expect(screen.queryByText('uuid-secret-1')).toBeNull();
  expect(screen.getByText('優先關注')).toBeTruthy();
  fireEvent.click(screen.getByText('陳同學'));
  expect(screen.getByRole('heading', { name: '學生課程學習狀態' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '查看課程報表' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回預警名單' }));
  expect(screen.queryByRole('heading', { name: '學生課程學習狀態' })).toBeNull();
});

it('keeps loading, failure and an empty list distinct', () => {
  const retry = vi.fn();
  const view = render(<AtRiskPanel courseTitle="資料庫系統" state={{ kind: 'error', message: 'x' }} onRetry={retry} />);
  expect(screen.getByText('預警名單讀取失敗')).toBeTruthy();
  view.rerender(<AtRiskPanel courseTitle="資料庫系統" state={{ kind: 'ready', rows: [] }} onRetry={retry} />);
  expect(screen.getByText('目前沒有需要關注的學生')).toBeTruthy();
  expect(screen.queryByText('預警名單讀取失敗')).toBeNull();
});

it('shows matching content and a clearable empty search', () => {
  const clear = vi.fn();
  const view = render(
    <CourseSearchResults
      courseTitle="資料庫系統"
      query="關聯資料"
      state={{ kind: 'ready', rows: [{ kind: 'material', recordId: '1', title: '第 6 週教材：關聯資料模型' }] }}
      onClear={clear}
      onRetry={() => {}}
    />,
  );
  expect(screen.getByText('第 6 週教材：關聯資料模型')).toBeTruthy();
  expect(screen.getByText('教材')).toBeTruthy();
  expect(screen.queryByText('符合關鍵字')).toBeNull();
  view.rerender(
    <CourseSearchResults courseTitle="資料庫系統" query="不存在" state={{ kind: 'ready', rows: [] }} onClear={clear} onRetry={() => {}} />,
  );
  expect(screen.getByRole('heading', { name: '找不到符合內容' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '清除篩選' }));
  expect(clear).toHaveBeenCalled();
});
