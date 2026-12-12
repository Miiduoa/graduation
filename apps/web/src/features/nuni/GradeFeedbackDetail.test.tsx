import type { ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { GradeItem } from '@/lib/lmsStudentGrades';
import { GradeFeedbackDetail, gradeFeedbackHref } from './GradeFeedbackDetail';

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

function item(patch: Partial<GradeItem> = {}): GradeItem {
  return {
    source: 'nuni',
    kind: 'assignment',
    id: 'a1',
    courseId: 'c1',
    courseName: '資料庫',
    title: '期中報告',
    status: 'graded',
    score: null,
    points: null,
    feedback: '分析完整',
    publishedAt: '2026-12-11T02:32:00Z',
    submittedAt: '2026-12-10T02:00:00Z',
    submissionPreview: null,
    href: '/classroom/course/c1#assignment-a1',
    closed: false,
    staleFeedback: false,
    hasNumericScore: false,
    ...patch,
  };
}

it('addresses one row by its grade key', () => {
  expect(gradeFeedbackHref(item())).toBe('/grades?tab=feedback&item=nuni%3Ac1%3Aassignment%3Aa1');
});

it('shows a pill instead of a made-up score for feedback-only work', () => {
  render(<GradeFeedbackDetail item={item()} />);
  expect(screen.getByRole('heading', { name: '期中報告' })).toBeTruthy();
  expect(screen.getByText('已評分')).toBeTruthy();
  expect(screen.getByText('12/11 10:32 更新')).toBeTruthy();
  expect(screen.getByText('分析完整')).toBeTruthy();
  expect(screen.queryByText(/／/)).toBeNull();
  expect(screen.getByRole('link', { name: '返回課程' }).getAttribute('href')).toBe(
    '/classroom/course/c1#assignment-a1',
  );
  // Appeals cover school courses only.
  expect(screen.queryByRole('link', { name: '對評分提出申訴' })).toBeNull();
});

it('shows a published score with its maximum, and appeals for school courses', () => {
  render(
    <GradeFeedbackDetail
      item={item({ source: 'school', score: 85, points: 100, hasNumericScore: true, feedback: null })}
    />,
  );
  expect(screen.getByText('85')).toBeTruthy();
  expect(screen.getByText('／100')).toBeTruthy();
  expect(screen.getByText('老師尚未留下回饋')).toBeTruthy();
  expect(screen.getByRole('link', { name: '對評分提出申訴' }).getAttribute('href')).toBe(
    '/appeals?course=' + encodeURIComponent('資料庫'),
  );
});

it('hides feedback while waiting and warns when feedback predates the latest submission', () => {
  const { unmount } = render(<GradeFeedbackDetail item={item({ status: 'waiting', feedback: null })} />);
  expect(screen.getByText('等待公布')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '老師回饋' })).toBeNull();
  unmount();
  render(<GradeFeedbackDetail item={item({ staleFeedback: true })} />);
  expect(screen.getByRole('heading', { name: '回饋早於最新繳交' })).toBeTruthy();
  expect(screen.getByText('最新版本等待老師確認')).toBeTruthy();
});
