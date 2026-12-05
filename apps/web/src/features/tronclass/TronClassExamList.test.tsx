import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TronClassExamScore } from '@campus/shared/src/tronClassCourseExams';
import type { TronClassClient } from '@/lib/tronClassIntegrationClient';
import { TronClassExamList } from './TronClassExamList';

const revision = 'a'.repeat(32);
const courseId = 10;
const exam = { id: 42, title: '期末測驗', startsAt: null, endsAt: null };
const record: TronClassExamScore = { courseId, examId: exam.id, revision, state: 'published', score: 0,
  submission: { state: 'submitted', submittedAt: null } };

function clientFixture() {
  const exams = vi.fn().mockResolvedValue({ courseId, revision, exams: [exam] });
  const examScore = vi.fn().mockResolvedValue(record);
  return { exams, examScore, client: { exams, examScore } as unknown as TronClassClient };
}

describe('course role aware exam actions', () => {
  it.each(['student', 'teacher', 'unknown', undefined] as const)(
    'keeps the exact school exam available and automatically checks records only for a verified learner: %s', async courseRole => {
      const { client, examScore } = clientFixture();
      render(<TronClassExamList client={client} courseId={courseId} revision={revision}
        courseRole={courseRole} onConnectionChanged={vi.fn()} />);
      const school = await screen.findByRole('link', { name: '到玩課雲開啟測驗：期末測驗（另開分頁）' });
      expect(school.getAttribute('href')).toBe('https://tronclass.pu.edu.tw/course/10/content#/exam/42');
      expect(!!screen.queryByRole('button', { name: '查交卷紀錄與成績：期末測驗' })).toBe(courseRole === 'student');
      expect(!!screen.queryByRole('button', { name: '確認本人紀錄：期末測驗' })).toBe(courseRole !== 'student' && courseRole !== 'teacher');
      fireEvent.click(school);
      fireEvent.blur(window);
      fireEvent.focus(window);
      if (courseRole === 'student') {
        await screen.findByText('成績 0 分');
        expect(examScore).toHaveBeenCalledTimes(1);
        expect(screen.getByText('校方已記錄本人交卷')).toBeTruthy();
      } else {
        expect(examScore).not.toHaveBeenCalled();
        expect(screen.queryByText(/本人交卷|成績 0/)).toBeNull();
      }
    },
  );

  it.each(['unknown', undefined] as const)('lets legacy identity be verified by the server only after a manual request: %s', async courseRole => {
    const { client, examScore } = clientFixture();
    render(<TronClassExamList client={client} courseId={courseId} revision={revision}
      courseRole={courseRole} onConnectionChanged={vi.fn()} />);
    const confirm = await screen.findByRole('button', { name: '確認本人紀錄：期末測驗' });
    expect(examScore).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    await screen.findByText('成績 0 分');
    expect(examScore).toHaveBeenCalledExactlyOnceWith({ courseId, examId: exam.id, revision }, expect.any(AbortSignal));
    expect(screen.getByText('校方已記錄本人交卷')).toBeTruthy();
  });

  it('does not invent a score or receipt when the server cannot verify an unknown role', async () => {
    const { client, examScore } = clientFixture();
    examScore.mockResolvedValue({ courseId, examId: exam.id, revision, state: 'unavailable', score: null,
      submission: { state: 'unknown', submittedAt: null } });
    render(<TronClassExamList client={client} courseId={courseId} revision={revision}
      courseRole="unknown" onConnectionChanged={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: '確認本人紀錄：期末測驗' }));
    await screen.findByText('目前無法確認這份測驗的成績。');
    expect(screen.getByText('目前無法確認本人交卷紀錄。')).toBeTruthy();
    expect(screen.queryByText(/成績 0 分|校方已記錄本人交卷/)).toBeNull();
  });

  it.each([false, true])('clears an unknown role manual record when opening the school exam (pending: %s)', async pending => {
    const { client, examScore } = clientFixture();
    let resolve: ((value: TronClassExamScore) => void) | undefined;
    if (pending) examScore.mockImplementation(() => new Promise<TronClassExamScore>(done => { resolve = done; }));
    render(<TronClassExamList client={client} courseId={courseId} revision={revision}
      courseRole="unknown" onConnectionChanged={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: '確認本人紀錄：期末測驗' }));
    if (!pending) await screen.findByText('成績 0 分');
    const signal = examScore.mock.calls[0][1] as AbortSignal;
    fireEvent.click(screen.getByRole('link', { name: /開啟測驗/ }));
    expect(signal.aborted).toBe(true);
    fireEvent.blur(window);
    fireEvent.focus(window);
    await act(async () => { resolve?.(record); });
    expect(screen.queryByText(/成績 0 分|校方已記錄本人交卷|正在確認學生身分/)).toBeNull();
    expect(screen.getByRole('button', { name: '確認本人紀錄：期末測驗' })).toBeTruthy();
    expect(examScore).toHaveBeenCalledTimes(1);
  });

  it('cancels a personal result before a changed course role can display it', async () => {
    const { client, examScore } = clientFixture();
    let resolve: (value: TronClassExamScore) => void = () => { throw Error('request not started'); };
    examScore.mockImplementation(() => new Promise<TronClassExamScore>(done => { resolve = done; }));
    const view = render(<TronClassExamList client={client} courseId={courseId} revision={revision}
      courseRole="student" onConnectionChanged={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: '查交卷紀錄與成績：期末測驗' }));
    expect(examScore).toHaveBeenCalledTimes(1);
    const signal = examScore.mock.calls[0][1] as AbortSignal;
    view.rerender(<TronClassExamList client={client} courseId={courseId} revision={revision}
      courseRole="teacher" onConnectionChanged={vi.fn()} />);
    expect(signal.aborted).toBe(true);
    await act(async () => { resolve(record); });
    expect(screen.queryByText(/成績 0 分|校方已記錄本人交卷/)).toBeNull();
    expect(screen.queryByRole('button', { name: /紀錄/ })).toBeNull();
    expect(screen.getByRole('link', { name: /開啟測驗/ })).toBeTruthy();
  });

  it('retires an automatic personal return check when learner identity becomes unknown', async () => {
    const { client, examScore } = clientFixture();
    const view = render(<TronClassExamList client={client} courseId={courseId} revision={revision}
      courseRole="student" onConnectionChanged={vi.fn()} />);
    fireEvent.click(await screen.findByRole('link', { name: /開啟測驗/ }));
    fireEvent.blur(window);
    view.rerender(<TronClassExamList client={client} courseId={courseId} revision={revision}
      courseRole="unknown" onConnectionChanged={vi.fn()} />);
    fireEvent.focus(window);
    await waitFor(() => expect(screen.getByRole('button', { name: '確認本人紀錄：期末測驗' })).toBeTruthy());
    expect(examScore).not.toHaveBeenCalled();
  });
});
