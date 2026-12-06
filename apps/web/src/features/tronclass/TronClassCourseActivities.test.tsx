import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TronClassCourseActivities } from './TronClassCourseActivities';
import type { TronClassClient } from '@/lib/tronClassIntegrationClient';

const client: Pick<TronClassClient, 'courseGrades'> = {
  courseGrades: vi.fn<TronClassClient['courseGrades']>(async ({ courseId, revision }) => ({
    source: 'tronclass', schoolId: 'pu', courseId, revision,
    fetchedAt: '2026-12-06T00:00:00.000Z',
    totalScore: { state: 'published', score: 0 },
    rawScore: { state: 'unpublished', score: null },
  })),
};
const props = { courseId: 10, courseName: '程式設計', revision: 'a'.repeat(32),
  client, onConnectionChanged: vi.fn() };
const score = () => screen.getByRole('link', { name: '查看 程式設計 的課程成績（校方頁面，另開分頁）' });
const activities = () => screen.getByRole('link', { name: '開啟 程式設計 的課程活動（校方頁面，另開分頁）' });

describe('school course activity handoff', () => {
  it('opens exact current course destinations and announces the school page before leaving', () => {
    render(<TronClassCourseActivities {...props} />);
    expect(score().getAttribute('href')).toBe('https://tronclass.pu.edu.tw/course/10/score#/');
    expect(activities().getAttribute('href')).toBe('https://tronclass.pu.edu.tw/course/10/content');
    for (const link of [score(), activities()]) {
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    }
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('refreshes once after a user-opened school visit returns and does not infer completion', () => {
    const onReturn = vi.fn();
    render(<TronClassCourseActivities {...props} onReturn={onReturn} />);
    fireEvent.blur(window);
    fireEvent.focus(window);
    expect(onReturn).not.toHaveBeenCalled();
    fireEvent.click(activities());
    fireEvent.focus(window);
    expect(onReturn).not.toHaveBeenCalled();
    fireEvent.blur(window);
    fireEvent.focus(window);
    fireEvent(document, new Event('visibilitychange'));
    expect(onReturn).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status').textContent).toBe('已返回課程。');
    expect(screen.queryByText(/已完成|已繳交|已點名|成功/)).toBeNull();
    fireEvent.focus(window);
    expect(onReturn).toHaveBeenCalledTimes(1);
  });

  it('retires an old course or binding visit before its late return can refresh another scope', () => {
    const oldReturn = vi.fn();
    const nextReturn = vi.fn();
    const view = render(<TronClassCourseActivities {...props} onReturn={oldReturn} />);
    fireEvent.click(score());
    fireEvent.blur(window);
    view.rerender(<TronClassCourseActivities {...props} revision={'b'.repeat(32)} courseId={20}
      courseName="研究方法" onReturn={nextReturn} />);
    fireEvent.focus(window);
    expect(oldReturn).not.toHaveBeenCalled();
    expect(nextReturn).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
    const nextScore = screen.getByRole('link', { name: '查看 研究方法 的課程成績（校方頁面，另開分頁）' });
    expect(nextScore.getAttribute('href')).toBe('https://tronclass.pu.edu.tw/course/20/score#/');
    fireEvent.click(nextScore);
    fireEvent.blur(window);
    fireEvent.focus(window);
    expect(nextReturn).toHaveBeenCalledTimes(1);
  });

  it('ends the pending return listener when leaving the workspace', () => {
    const onReturn = vi.fn();
    const view = render(<TronClassCourseActivities {...props} onReturn={onReturn} />);
    fireEvent.click(activities());
    fireEvent.blur(window);
    view.unmount();
    fireEvent.focus(window);
    expect(onReturn).not.toHaveBeenCalled();
  });

  it('retires a pending learner visit when the verified course role changes', () => {
    const onReturn = vi.fn();
    const view = render(<TronClassCourseActivities {...props} courseRole="student" onReturn={onReturn} />);
    fireEvent.click(score());
    fireEvent.blur(window);
    view.rerender(<TronClassCourseActivities {...props} courseRole="teacher" onReturn={onReturn} />);
    fireEvent.focus(window);
    expect(onReturn).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it.each([0, -1, 1.5, NaN, Infinity])('does not offer a school action for invalid course id %s', courseId => {
    render(<TronClassCourseActivities {...props} courseId={courseId} />);
    expect(screen.getByRole('alert').textContent).toContain('無法確認這門課');
    expect(screen.queryByRole('link')).toBeNull();
  });
});
