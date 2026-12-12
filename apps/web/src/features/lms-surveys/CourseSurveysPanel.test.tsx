import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { CourseSurveysPanel } from './CourseSurveysPanel';
import { createCourseSurvey, listCourseSurveys } from './courseSurveys';

vi.mock('./courseSurveys', () => ({
  listCourseSurveys: vi.fn(),
  createCourseSurvey: vi.fn(),
}));

const survey = {
  id: 's1',
  title: '期中課程回饋',
  is_anonymous: true,
  open_at: '2020-01-01T01:00:00Z',
  closes_at: null,
};

beforeEach(() => {
  vi.resetAllMocks();
});

it('lists surveys and opens a read-only summary (R407D, R411D)', async () => {
  vi.mocked(listCourseSurveys).mockResolvedValue([survey]);
  render(<CourseSurveysPanel courseId="c1" courseTitle="資料庫系統" />);
  const row = await screen.findByRole('button', { name: /期中課程回饋，開放中/ });
  fireEvent.click(row);
  expect(screen.getByRole('heading', { name: '問卷設定摘要' })).toBeTruthy();
  expect(screen.getByText('未設定')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回問卷' }));
  expect(await screen.findByRole('heading', { name: '課程匿名問卷' })).toBeTruthy();
});

it('shows an empty state and a read failure distinctly', async () => {
  vi.mocked(listCourseSurveys).mockRejectedValueOnce(new Error('permission denied'));
  vi.mocked(listCourseSurveys).mockResolvedValueOnce([]);
  render(<CourseSurveysPanel courseId="c1" courseTitle="資料庫系統" />);
  expect(await screen.findByText('問卷列表讀取失敗')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '再試一次' }));
  expect(await screen.findByText('這門課還沒有問卷')).toBeTruthy();
});

it('reports created only after the server returns the row (R408D, R409D)', async () => {
  vi.mocked(listCourseSurveys).mockResolvedValue([]);
  vi.mocked(createCourseSurvey).mockResolvedValue({ ...survey, id: 's2', title: '期末學習回饋' });
  render(<CourseSurveysPanel courseId="c1" courseTitle="資料庫系統" />);
  await screen.findByText('這門課還沒有問卷');
  fireEvent.click(screen.getAllByRole('button', { name: /建立問卷/ })[0]);
  fireEvent.change(screen.getByLabelText(/問卷標題/), { target: { value: '期末學習回饋' } });
  fireEvent.click(screen.getByRole('button', { name: '建立問卷' }));
  expect(await screen.findByRole('heading', { name: '匿名問卷已建立' })).toBeTruthy();
  expect(createCourseSurvey).toHaveBeenCalledWith({
    courseId: 'c1',
    title: '期末學習回饋',
    isAnonymous: true,
  });
});

it('keeps the draft after a failed write and can check the current state (R410D)', async () => {
  vi.mocked(listCourseSurveys).mockResolvedValue([]);
  vi.mocked(createCourseSurvey).mockRejectedValue(new Error('network down'));
  render(<CourseSurveysPanel courseId="c1" courseTitle="資料庫系統" />);
  await screen.findByText('這門課還沒有問卷');
  fireEvent.click(screen.getAllByRole('button', { name: /建立問卷/ })[0]);
  fireEvent.change(screen.getByLabelText(/問卷標題/), { target: { value: '期末學習回饋' } });
  fireEvent.click(screen.getByRole('button', { name: '建立問卷' }));
  expect(await screen.findByRole('heading', { name: '建立匿名問卷未完成' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '匿名問卷已建立' })).toBeNull();
  expect(screen.getByText('network down')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '查詢目前狀態' }));
  expect(await screen.findByText('目前列表中沒有這份問卷')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回修改' }));
  expect((screen.getByLabelText(/問卷標題/) as HTMLInputElement).value).toBe('期末學習回饋');
});

it('does not treat an older survey with the same title as the created one', async () => {
  const older = { ...survey, id: 'old', title: '期末學習回饋' };
  vi.mocked(listCourseSurveys).mockResolvedValueOnce([older]).mockResolvedValueOnce([older]);
  vi.mocked(createCourseSurvey).mockRejectedValue(new Error('network down'));
  render(<CourseSurveysPanel courseId="c1" courseTitle="資料庫系統" />);
  await screen.findByRole('button', { name: /期末學習回饋/ });
  fireEvent.click(screen.getAllByRole('button', { name: /建立問卷/ })[0]);
  fireEvent.change(screen.getByLabelText(/問卷標題/), { target: { value: '期末學習回饋' } });
  fireEvent.click(screen.getByRole('button', { name: '建立問卷' }));
  expect(await screen.findByRole('heading', { name: '建立匿名問卷未完成' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '查詢目前狀態' }));
  expect(await screen.findByText('目前列表中沒有這份問卷')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '匿名問卷已建立' })).toBeNull();
  vi.mocked(listCourseSurveys).mockResolvedValueOnce([{ ...older, id: 'new' }, older]);
  fireEvent.click(screen.getByRole('button', { name: '查詢目前狀態' }));
  expect(await screen.findByRole('heading', { name: '匿名問卷已建立' })).toBeTruthy();
});
