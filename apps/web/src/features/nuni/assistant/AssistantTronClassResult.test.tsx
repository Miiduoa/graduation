import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TronClassCourseRole } from '@campus/shared/src/tronClassCourseRole';
import type { TronClassAgentClient } from '@/lib/tronClassAgentClient';
import type { TronClassAgentReply } from '@/lib/tronClassAgentTypes';
import type { TronClassPreparation } from '@/lib/tronClassIntegrationTypes';
import { AssistantTronClassResult } from './AssistantTronClassResult';

const revision = 'a'.repeat(32);
const course = {
  id: 12, name: '資料管理', code: 'IM101', teachers: ['王老師'], semester: '115-1',
  status: 'ongoing', href: 'https://tronclass.pu.edu.tw/course/12',
};
const homework = {
  id: 51, courseId: 12, courseName: course.name, title: '期末報告',
  deadline: '2026-12-01T00:00:00Z', deadlineLabel: '', submitted: false,
  description: '請繳交資料模型說明。', href: 'https://tronclass.pu.edu.tw/course/12/learning-activity#/51',
};
const preparation: TronClassPreparation = {
  source: 'tronclass', schoolId: 'pu', courseId: 12, homeworkId: 51, revision,
  title: homework.title, description: homework.description, deadline: homework.deadline,
  canSubmit: false, blockedReason: '目前僅開放作業準備。', maxFiles: 4,
  maxFileBytes: 10485760, allowedContentTypes: [], receipt: null,
};
const client: TronClassAgentClient = {
  grant: vi.fn(), setGrant: vi.fn(), ask: vi.fn(), prepare: vi.fn(), downloadMaterial: vi.fn(),
};
const onAsk = vi.fn();
const onGrantRead = vi.fn();
const onAuthorityChanged = vi.fn();

function reply(role: TronClassCourseRole | undefined = 'student', missingCourse = false): TronClassAgentReply {
  return {
    source: 'tronclass', requestId: '11111111-1111-4111-8111-111111111111', intent: 'homework',
    revision, grantVersion: 'b'.repeat(32), fetchedAt: '2026-12-04T05:00:00Z', answer: '已取得課程作業。', selection: null,
    snapshot: { revision, fetchedAt: '2026-12-04T05:00:00Z',
      courses: missingCourse ? [] : [{ ...course, courseRole: role }], homework: [homework],
      announcements: [], materials: [], errors: [], partial: false },
    preparation: null,
    actions: [{ kind: 'prepare_homework', id: 'homework:12:51', courseId: 12,
      homeworkId: 51, title: homework.title, revision }],
    capabilities: { readCourseData: true, downloadMaterials: false, prepareHomework: true,
      submitHomework: false, limitations: [] },
    steps: [],
  };
}

function view(result: TronClassAgentReply) {
  return <AssistantTronClassResult data={{ result }} question="查詢 TronClass 作業" client={client}
    owner="platform:alice" pending={false} onAsk={onAsk} onGrantRead={onGrantRead}
    onAuthorityChanged={onAuthorityChanged} />;
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-04T05:00:00Z'));
  vi.mocked(client.prepare).mockResolvedValue(preparation);
});
afterEach(() => vi.restoreAllMocks());

it('separates teaching assignments from the same account’s student work', () => {
  const result = reply('teacher');
  result.snapshot!.courses.push({ ...course, id: 22, name: '研修課程', courseRole: 'student' });
  result.snapshot!.homework.push({ ...homework, courseId: 22, courseName: '研修課程', title: '研修作業' });
  result.actions.push({ kind: 'prepare_homework', id: 'homework:22:51', courseId: 22,
    homeworkId: 51, title: '研修作業', revision });
  render(view(result));
  const [teaching, studying] = within(screen.getByRole('list', { name: 'TronClass 作業' })).getAllByRole('listitem');
  expect(within(teaching).getByText('授課教師')).toBeTruthy();
  expect(within(teaching).getByText('授課作業')).toBeTruthy();
  expect(within(teaching).queryByText(/尚未繳交|已過截止・未繳交|已繳交/)).toBeNull();
  expect(within(teaching).queryByRole('button', { name: '準備 期末報告' })).toBeNull();
  expect(within(teaching).getByRole('link', { name: /查看授課作業來源/ })).toHaveProperty('href', homework.href);
  expect(within(studying).getByText('修課學生')).toBeTruthy();
  expect(within(studying).getByText('已過截止・未繳交')).toBeTruthy();
  fireEvent.click(within(studying).getByRole('button', { name: '準備 研修作業' }));
  expect(onAsk).toHaveBeenCalledWith({ question: '幫我準備 TronClass 作業', courseId: 22, homeworkId: 51, revision });
  expect(client.prepare).not.toHaveBeenCalled();
});

it.each(['unknown', 'omitted', 'missing-course'] as const)(
  'preserves assignment content without inferring student submission state from %s role data', (role) => {
    const result = reply(role === 'unknown' ? 'unknown' : undefined, role === 'missing-course');
    if (role === 'omitted') delete result.snapshot!.courses[0].courseRole;
    result.snapshot!.homework = [homework, { ...homework, id: 52, title: '另一份作業', submitted: true }];
    render(view(result));
    const rows = within(screen.getByRole('list', { name: 'TronClass 作業' })).getAllByRole('listitem');
    for (const row of rows) {
      expect(within(row).getByText('課程身分待確認')).toBeTruthy();
      expect(within(row).getByText('尚未確認繳交狀態')).toBeTruthy();
      expect(within(row).queryByText(/^(尚未繳交|已繳交|已過截止・未繳交)$/)).toBeNull();
      expect(within(row).getByText(homework.description)).toBeTruthy();
      expect(within(row).getByRole('link', { name: /查看作業來源/ })).toBeTruthy();
      expect(within(row).queryByRole('button')).toBeNull();
    }
    expect(client.prepare).not.toHaveBeenCalled();
  },
);

it('does not label a teacher’s submitted=true field as the teacher’s own submission', () => {
  const result = reply('teacher');
  result.snapshot!.homework = [{ ...homework, submitted: true }];
  render(view(result));
  expect(screen.getByText('授課作業')).toBeTruthy();
  expect(screen.queryByText('已繳交')).toBeNull();
});

it('shows the source course role when selecting a course', () => {
  const result = reply('teacher');
  result.intent = 'courses';
  result.snapshot!.courses.push({ ...course, id: 22, name: '待確認課程' });
  result.snapshot!.homework = [];
  render(view(result));
  const group = screen.getByRole('group', { name: '選擇 TronClass 課程' });
  expect(within(group).getByText('授課教師')).toBeTruthy();
  expect(within(group).getByText('課程身分待確認')).toBeTruthy();
  fireEvent.click(within(group).getByRole('button', { name: /資料管理/ }));
  expect(onAsk).toHaveBeenCalledWith({ question: '查詢 TronClass 作業', courseId: 12, revision });
});

it.each(['teacher', 'unknown', 'omitted', 'missing-course'] as const)(
  'does not automatically open a student editor for a %s preparation reply', (role) => {
    const result = reply(role === 'teacher' || role === 'unknown' ? role : undefined, role === 'missing-course');
    if (role === 'omitted') delete result.snapshot!.courses[0].courseRole;
    result.intent = 'prepare';
    result.preparation = preparation;
    render(view(result));
    expect(screen.queryByLabelText('作業內容')).toBeNull();
    expect(screen.queryByRole('button', { name: '關閉作業準備' })).toBeNull();
    expect(client.prepare).not.toHaveBeenCalled();
    expect(screen.getByText(homework.description)).toBeTruthy();
  },
);

it('requires a server-supplied action even for a confirmed student course', () => {
  const result = reply('student');
  result.actions = [];
  render(view(result));
  expect(screen.getByText('修課學生')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '準備 期末報告' })).toBeNull();
  expect(client.prepare).not.toHaveBeenCalled();
});

it('retires the student editor and its pending read when course-role evidence changes', async () => {
  let finish!: (value: TronClassPreparation) => void;
  vi.mocked(client.prepare).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const result = { ...reply('student'), intent: 'prepare' as const, preparation };
  const { rerender } = render(view(result));
  await waitFor(() => expect(client.prepare).toHaveBeenCalledOnce());
  const signal = vi.mocked(client.prepare).mock.calls[0][3]!;
  expect(signal.aborted).toBe(false);
  rerender(view({ ...result, snapshot: { ...result.snapshot!, courses: [{ ...course, courseRole: 'teacher' }] } }));
  expect(signal.aborted).toBe(true);
  expect(screen.queryByRole('button', { name: '關閉作業準備' })).toBeNull();
  await act(async () => finish(preparation));
  expect(screen.queryByLabelText('作業內容')).toBeNull();
  rerender(view(result));
  expect(screen.queryByRole('button', { name: '關閉作業準備' })).toBeNull();
  expect(client.prepare).toHaveBeenCalledOnce();
});
