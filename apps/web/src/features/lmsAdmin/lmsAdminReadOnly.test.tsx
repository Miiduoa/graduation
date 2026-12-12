import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AuditLogWorkspace } from './AuditLogWorkspace';
import { TeacherWorkloadPanel } from './TeacherWorkloadPanel';
import { auditPayloadRows, summarizeWorkload } from './lmsAuditView';

const auditRow = {
  id: 'a1',
  actor_id: 'u1',
  action: 'UPDATE',
  entity_type: 'grade_scores',
  entity_id: 'g1',
  payload: { score_old: 60, score_new: 72, student_id: 's1' },
  created_at: '2026-12-11T09:40:00+08:00',
};

describe('lmsAuditView', () => {
  it('merges old/new payload pairs into one row', () => {
    expect(auditPayloadRows(auditRow.payload)).toEqual([
      { label: '分數', value: '60 → 72' },
      { label: '學生', value: 's1' },
    ]);
    expect(auditPayloadRows({ allowed_old: true, allowed_new: false })).toEqual([
      { label: '允許', value: '是 → 否' },
    ]);
  });

  it('sums workload per teacher across courses', () => {
    const rows = summarizeWorkload(
      [
        { teacher_id: 't1', course_id: 'c1', announcements_authored: 2, forum_posts_authored: 1, submissions_graded: 3, essay_manual_scored: 0, live_sessions_hosted: 1 },
        { teacher_id: 't1', course_id: 'c2', announcements_authored: 4, forum_posts_authored: 1, submissions_graded: 5, essay_manual_scored: 2, live_sessions_hosted: 0 },
      ],
      new Map([['t1', '王老師']]),
    );
    expect(rows).toEqual([
      { teacherId: 't1', name: '王老師', announcements: 6, forumPosts: 2, graded: 8, essayReviews: 2, liveSessions: 1 },
    ]);
  });
});

describe('AuditLogWorkspace', () => {
  it('shows rows with actor names and opens a read-only detail', async () => {
    render(
      <AuditLogWorkspace
        source={{
          loadRows: async () => [auditRow],
          loadNames: async () => [{ id: 'u1', display_name: '管理員' }],
        }}
      />,
    );
    expect(await screen.findByText('管理員')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /查看稽核詳情/ }));
    expect(screen.getByRole('heading', { name: '教學稽核詳情' })).toBeTruthy();
    expect(screen.getByText('60 → 72')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '返回稽核紀錄' }));
    expect(screen.getByRole('heading', { name: '教學稽核紀錄' })).toBeTruthy();
  });

  it('keeps failed and empty reads distinct', async () => {
    const loadRows = vi.fn().mockRejectedValueOnce(new Error('denied')).mockResolvedValueOnce([]);
    render(<AuditLogWorkspace source={{ loadRows, loadNames: async () => [] }} />);
    expect(await screen.findByText('稽核紀錄讀取失敗')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '再試一次' }));
    expect(await screen.findByText('目前沒有稽核紀錄')).toBeTruthy();
    expect(screen.queryByText(/platform admin/)).toBeNull();
  });
});

describe('TeacherWorkloadPanel', () => {
  it('filters by teacher name and shows no-match separately from empty', async () => {
    render(
      <TeacherWorkloadPanel
        source={{
          loadRows: async () => [
            { teacher_id: 't1', course_id: 'c1', announcements_authored: 6, forum_posts_authored: 12, submissions_graded: 38, essay_manual_scored: 2, live_sessions_hosted: 4 },
            { teacher_id: 't2', course_id: 'c1', announcements_authored: 4, forum_posts_authored: 8, submissions_graded: 32, essay_manual_scored: 1, live_sessions_hosted: 3 },
          ],
          loadNames: async () => [
            { id: 't1', display_name: '王老師' },
            { id: 't2', display_name: '林老師' },
          ],
        }}
      />,
    );
    expect(await screen.findByText('王老師')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('搜尋教師'), { target: { value: '林' } });
    await waitFor(() => expect(screen.queryByText('王老師')).toBeNull());
    expect(screen.getByText('林老師')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('搜尋教師'), { target: { value: '陳' } });
    expect(await screen.findByText('找不到符合的教師')).toBeTruthy();
  });
});
