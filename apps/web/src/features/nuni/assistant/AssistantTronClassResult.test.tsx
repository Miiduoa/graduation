import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TronClassCourseRole } from '@campus/shared/src/tronClassCourseRole';
import type { TronClassAgentClient } from '@/lib/tronClassAgentClient';
import type { TronClassAgentReply } from '@/lib/tronClassAgentTypes';
import type { TronClassPreparation } from '@/lib/tronClassIntegrationTypes';
import { AssistantTronClassResult } from './AssistantTronClassResult';

const navigation = vi.hoisted(() => ({ push: vi.fn(), pathname: '/assistant', search: '' }));
vi.mock('next/navigation', () => ({ useRouter: () => navigation, usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(navigation.search) }));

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
    owner="platform:alice" context={"s".repeat(43)} pending={false} onAsk={onAsk} onGrantRead={onGrantRead}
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

it('offers preparation only for the confirmed student course', () => {
  const result = reply('teacher');
  result.snapshot!.courses.push({ ...course, id: 22, name: '研修課程', courseRole: 'student' });
  result.snapshot!.homework.push({ ...homework, courseId: 22, courseName: '研修課程', title: '研修作業' });
  result.actions.push({ kind: 'prepare_homework', id: 'homework:22:51', courseId: 22,
    homeworkId: 51, title: '研修作業', revision });
  render(view(result));
  const [teaching, studying] = within(screen.getByRole('list', { name: 'TronClass 作業' })).getAllByRole('listitem');
  expect(within(teaching).queryByRole('button', { name: '準備 期末報告' })).toBeNull();
  expect(within(teaching).queryByText('課程身分待確認')).toBeNull();
  fireEvent.click(within(studying).getByRole('button', { name: '準備 研修作業' }));
  expect(onAsk).toHaveBeenCalledWith({ question: '幫我準備 TronClass 作業', courseId: 22, homeworkId: 51, revision });
  expect(client.prepare).not.toHaveBeenCalled();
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
  expect(screen.queryByText('修課學生')).toBeNull();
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
