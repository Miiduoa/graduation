import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { TeacherAssignments } from './TeacherAssignments';
import {
  loadTeacherSubmissions,
  loadGradeRevisions,
  loadEditableTeacherAssignment,
  updateTeacherAssignment,
  reviseSubmissionGrade,
  newTeacherAssignmentId,
  publishSubmissionGrade,
  publishTeacherAssignment,
} from '@/lib/teacherAssignments';

const navigation = vi.hoisted(() => ({ search: '' }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/teacher/course/course',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(navigation.search),
  useParams: () => ({ courseId: 'course' }),
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: { uid: 'teacher' } }),
}));
vi.mock('@/lib/teacherAssignments', () => ({
  loadTeacherSubmissions: vi.fn(),
  loadGradeRevisions: vi.fn(),
  loadEditableTeacherAssignment: vi.fn(),
  updateTeacherAssignment: vi.fn(),
  toTaipeiDateTimeInput: vi.fn((iso: string) =>
    new Date(new Date(iso).getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 16)),
  newGradeRevisionId: vi.fn(() => 'revision-1234567890'),
  reviseSubmissionGrade: vi.fn(),
  newTeacherAssignmentId: vi.fn(() => 'reserved-work'),
  publishSubmissionGrade: vi.fn(),
  publishTeacherAssignment: vi.fn(),
}));

const props = {
  schoolId: 'pu',
  courseId: 'course',
  assignments: [{ id: 'work', title: '練習一' }],
  refresh: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
  navigation.search = '';
  vi.mocked(loadTeacherSubmissions).mockResolvedValue({
    title: '練習一',
    points: 100,
    submissions: [{
      uid: 'student',
      content: '樹的遍歷',
      submittedAt: '2026-10-08T00:00:00Z',
      score: null,
      feedback: '',
      gradedAt: null,
      revisionCount: 0,
    }],
  });
});

it('publishes once with a reserved assignment id and confirms success', async () => {
  render(<TeacherAssignments {...props} />);
  fireEvent.click(screen.getByText('新增文字作業'));
  fireEvent.change(screen.getByPlaceholderText('例如：資料結構分析報告'), {
    target: { value: '樹狀結構作業' },
  });
  expect((screen.getByRole('button', { name: '發布作業' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox', { name: '我已核對內容' }));
  fireEvent.click(screen.getByRole('button', { name: '發布作業' }));
  await waitFor(() => expect(publishTeacherAssignment).toHaveBeenCalledTimes(1));
  expect(newTeacherAssignmentId).toHaveBeenCalledWith('course');
  expect(publishTeacherAssignment).toHaveBeenCalledWith(
    { uid: 'teacher', schoolId: 'pu', courseId: 'course' },
    'reserved-work',
    expect.objectContaining({ title: '樹狀結構作業', points: 100 }),
  );
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('作業已發布'));
  expect(props.refresh).toHaveBeenCalledOnce();
});

it('defaults the review queue to ungraded work and keeps graded rows behind the graded filter', async () => {
  vi.mocked(loadTeacherSubmissions).mockResolvedValue({
    title: '練習一',
    points: 100,
    submissions: [
      {
        uid: 'done',
        content: '已評內容',
        submittedAt: '2026-10-07T00:00:00Z',
        score: 90,
        feedback: '很好',
        gradedAt: '2026-10-07T01:00:00Z',
        revisionCount: 0,
      },
      {
        uid: 'pending',
        content: '待評內容',
        submittedAt: '2026-10-08T00:00:00Z',
        score: null,
        feedback: '',
        gradedAt: null,
        revisionCount: 0,
      },
    ],
  });
  render(<TeacherAssignments {...props} />);
  fireEvent.click(screen.getByRole('button', { name: '查看繳交' }));
  await waitFor(() => expect(screen.getByText('待評內容')).toBeTruthy());
  expect(screen.queryByText('已評內容')).toBeNull();
  expect(screen.getByRole('button', { name: '尚未評分' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
  fireEvent.click(screen.getByRole('button', { name: '已評分' }));
  expect(screen.getByText('已評內容')).toBeTruthy();
  expect(screen.queryByText('待評內容')).toBeNull();
});

it('loads real submissions and publishes grading without changing course totals', async () => {
  vi.mocked(loadTeacherSubmissions)
    .mockResolvedValueOnce({
      title: '練習一', points: 100,
      submissions: [{
        uid: 'student', content: '樹的遍歷', submittedAt: '2026-10-08T00:00:00Z',
        score: null, feedback: '', gradedAt: null,
      revisionCount: 0,
      }],
    })
    .mockResolvedValueOnce({
      title: '練習一', points: 100,
      submissions: [{
        uid: 'student', content: '樹的遍歷', submittedAt: '2026-10-08T00:00:00Z',
        score: 0, feedback: '需訂正', gradedAt: '2026-10-08T01:00:00Z', revisionCount: 0,
      }],
    });
  render(<TeacherAssignments {...props} />);
  fireEvent.click(screen.getByRole('button', { name: '查看繳交' }));
  await waitFor(() => expect(screen.getByText('樹的遍歷')).toBeTruthy());
  fireEvent.change(screen.getByRole('spinbutton', { name: /分數/ }), { target: { value: '0' } });
  fireEvent.change(screen.getByRole('textbox', { name: /評語/ }), { target: { value: '需訂正' } });
  fireEvent.click(screen.getByRole('button', { name: '發布此筆評分' }));
  await waitFor(() => expect(publishSubmissionGrade).toHaveBeenCalledWith(
    { uid: 'teacher', schoolId: 'pu', courseId: 'course' },
    'work', 'student', 0, '需訂正', expect.objectContaining({ uid: 'student', content: '樹的遍歷' }),
  ));
  // After publish, the row leaves the default「尚未評分」queue.
  await waitFor(() => expect(screen.getByRole('button', { name: '已評分' })).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: '已評分' }));
  await waitFor(() => expect(screen.getByText('已發布：0 / 100 分')).toBeTruthy());
});


it('requires a reason for grade correction and shows the immutable revision history', async () => {
  vi.mocked(loadTeacherSubmissions)
    .mockResolvedValueOnce({
      title: '練習一', points: 100,
      submissions: [{
        uid: 'student', content: '樹的遍歷',
        submittedAt: '2026-10-08T00:00:00Z',
        score: 60, feedback: '初次評分', gradedAt: '2026-10-08T01:00:00Z',
        revisionCount: 0,
      }],
    })
    .mockResolvedValueOnce({
      title: '練習一', points: 100,
      submissions: [{
        uid: 'student', content: '樹的遍歷',
        submittedAt: '2026-10-08T00:00:00Z',
        score: 80, feedback: '依評分規準調整', gradedAt: '2026-10-08T02:00:00Z',
        revisionCount: 1,
      }],
    });
  vi.mocked(loadGradeRevisions).mockResolvedValue([{
    id: 'revision-1234567890', beforeScore: 60, afterScore: 80,
    beforeFeedback: '初次評分', afterFeedback: '依評分規準調整',
    reason: '核對配分後修正', changedBy: 'teacher',
    changedAt: '2026-10-08T02:00:00Z',
  }]);
  render(<TeacherAssignments {...props} />);
  fireEvent.click(screen.getByRole('button', { name: '查看繳交' }));
  await waitFor(() => expect(screen.getByText('已發布：60 / 100 分')).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: '更正成績' }));
  fireEvent.change(screen.getByRole('spinbutton', { name: /更正後分數/ }), {
    target: { value: '80' },
  });
  fireEvent.change(screen.getByRole('textbox', { name: /更正後評語/ }), {
    target: { value: '依評分規準調整' },
  });
  fireEvent.change(screen.getByRole('textbox', { name: /更正原因/ }), {
    target: { value: '核對配分後修正' },
  });
  fireEvent.click(screen.getByRole('button', { name: '確認更正並保留紀錄' }));
  await waitFor(() => expect(reviseSubmissionGrade).toHaveBeenCalledWith(
    { uid: 'teacher', schoolId: 'pu', courseId: 'course' },
    'work', 'student', 'revision-1234567890',
    { score: 60, feedback: '初次評分', gradedAt: '2026-10-08T01:00:00Z' },
    80, '依評分規準調整', '核對配分後修正',
  ));
  await waitFor(() => expect(screen.getByText('已發布：80 / 100 分')).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: '查看更正紀錄' }));
  await waitFor(() => expect(screen.getByText('原因：核對配分後修正')).toBeTruthy());
  expect(screen.getByText('60 → 80 分')).toBeTruthy();
});


it('edits a published assignment without changing points or existing grades', async () => {
  vi.mocked(loadEditableTeacherAssignment).mockResolvedValue({
    title: '練習一', description: '原始說明', dueAt: '',
    allowLateSubmission: false, updatedAt: '2026-10-08T01:00:00Z',
  });
  render(<TeacherAssignments {...props} />);
  fireEvent.click(screen.getByRole('button', { name: '編輯作業' }));
  await waitFor(() => expect(screen.getByDisplayValue('原始說明')).toBeTruthy());
  fireEvent.change(screen.getByRole('textbox', { name: '標題' }), {
    target: { value: '修訂後練習' },
  });
  fireEvent.click(screen.getByRole('button', { name: '儲存作業修改' }));
  await waitFor(() => expect(updateTeacherAssignment).toHaveBeenCalledWith(
    { uid: 'teacher', schoolId: 'pu', courseId: 'course' },
    'work', '2026-10-08T01:00:00Z',
    { title: '修訂後練習', description: '原始說明', dueAt: '', allowLateSubmission: false },
  ));
  expect(props.refresh).toHaveBeenCalledOnce();
});

it('keeps assignment edit values available after a failed save', async () => {
  vi.mocked(loadEditableTeacherAssignment).mockResolvedValue({
    title: '練習一', description: '原始說明', dueAt: '',
    allowLateSubmission: false, updatedAt: '2026-10-08T01:00:00Z',
  });
  vi.mocked(updateTeacherAssignment).mockRejectedValue(new Error('作業已由其他操作更新'));
  render(<TeacherAssignments {...props} />);
  fireEvent.click(screen.getByRole('button', { name: '編輯作業' }));
  await waitFor(() => expect(screen.getByDisplayValue('原始說明')).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: '儲存作業修改' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('其他操作更新'));
  expect(screen.getByDisplayValue('原始說明')).toBeTruthy();
  expect(props.refresh).not.toHaveBeenCalled();
});

it('preserves the original Taipei deadline when a teacher edits only the title', async () => {
  vi.mocked(loadEditableTeacherAssignment).mockResolvedValue({
    title: '練習一', description: '原始說明', dueAt: '2026-10-08T01:30:00.000Z',
    allowLateSubmission: false, updatedAt: '2026-10-08T01:00:00.000Z',
  });
  render(<TeacherAssignments {...props} />);
  fireEvent.click(screen.getByRole('button', { name: '編輯作業' }));
  const deadline = await screen.findByDisplayValue('2026-10-08T09:30');
  expect(deadline).toBeTruthy();
  fireEvent.change(screen.getByRole('textbox', { name: '標題' }), {
    target: { value: '練習一（補充）' },
  });
  fireEvent.click(screen.getByRole('button', { name: '儲存作業修改' }));
  await waitFor(() => expect(updateTeacherAssignment).toHaveBeenCalledWith(
    { uid: 'teacher', schoolId: 'pu', courseId: 'course' },
    'work', '2026-10-08T01:00:00.000Z',
    {
      title: '練習一（補充）', description: '原始說明',
      dueAt: '2026-10-08T09:30', allowLateSubmission: false,
    },
  ));
});

it('老師入口提供開啟繳交列表連結，且 assignmentId 深連會打開該份繳交', async () => {
  navigation.search = 'assignmentId=work';
  render(<TeacherAssignments {...props} />);
  const link = screen.getByRole('link', { name: '開啟繳交列表' });
  expect(link.getAttribute('href')).toBe('/teacher/course/course?assignmentId=work');
  await waitFor(() => expect(loadTeacherSubmissions).toHaveBeenCalledWith(
    { uid: 'teacher', schoolId: 'pu', courseId: 'course' },
    'work',
  ));
  expect(await screen.findByText('樹的遍歷')).toBeTruthy();
  expect(document.getElementById('teacher-assignment-work')?.getAttribute('data-assignment-focused')).toBe(
    'true',
  );
});

it('assignmentId 無效時給友善提示且不壞頁', () => {
  navigation.search = 'assignmentId=missing-work';
  render(<TeacherAssignments {...props} />);
  expect(screen.getByText(/找不到這份作業的繳交列表/)).toBeTruthy();
  expect(screen.getByText('練習一')).toBeTruthy();
  expect(loadTeacherSubmissions).not.toHaveBeenCalled();
});

it('keeps the draft and offers a status check when publishing is not confirmed', async () => {
  vi.mocked(publishTeacherAssignment).mockRejectedValueOnce(new Error('連線中斷'));
  render(<TeacherAssignments {...props} />);
  fireEvent.click(screen.getByText('新增文字作業'));
  fireEvent.change(screen.getByPlaceholderText('例如：資料結構分析報告'), {
    target: { value: '樹狀結構作業' },
  });
  fireEvent.click(screen.getByRole('checkbox', { name: '我已核對內容' }));
  fireEvent.click(screen.getByRole('button', { name: '發布作業' }));
  expect(await screen.findByRole('heading', { name: '發布文字作業未完成' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '作業已發布' })).toBeNull();
  expect((screen.getByPlaceholderText('例如：資料結構分析報告') as HTMLInputElement).value).toBe('樹狀結構作業');
  fireEvent.click(screen.getByRole('button', { name: '查詢目前狀態' }));
  expect(props.refresh).toHaveBeenCalled();
});

it('confirms an assignment edit only after the server saves it', async () => {
  vi.mocked(loadEditableTeacherAssignment).mockResolvedValueOnce({
    title: '練習一', description: '說明', dueAt: null, allowLateSubmission: false, updatedAt: 'v1',
  } as never);
  vi.mocked(updateTeacherAssignment).mockRejectedValueOnce(new Error('資料已變更'));
  render(<TeacherAssignments {...props} />);
  fireEvent.click(screen.getAllByRole('button', { name: '編輯作業' })[0]);
  await screen.findByRole('button', { name: '儲存作業修改' });
  fireEvent.click(screen.getByRole('button', { name: '儲存作業修改' }));
  expect(await screen.findByRole('heading', { name: '修改已發布作業未完成' })).toBeTruthy();
  expect(screen.queryByText(/作業修改已儲存/)).toBeNull();
  vi.mocked(updateTeacherAssignment).mockResolvedValueOnce(undefined as never);
  fireEvent.click(screen.getByRole('button', { name: '儲存作業修改' }));
  expect(await screen.findByText('作業修改已儲存：練習一')).toBeTruthy();
});

it('a failed read of the assignment settings is not reported as a failed edit', async () => {
  vi.mocked(loadEditableTeacherAssignment).mockRejectedValueOnce(new Error('連線中斷'));
  render(<TeacherAssignments {...props} />);
  fireEvent.click(screen.getAllByRole('button', { name: '編輯作業' })[0]);
  expect(await screen.findByRole('heading', { name: '作業設定讀取失敗' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '修改已發布作業未完成' })).toBeNull();
});
