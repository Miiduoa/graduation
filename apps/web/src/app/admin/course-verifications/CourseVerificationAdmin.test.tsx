import type { ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { CourseVerificationItem } from '@campus/shared/src/courseVerification';
import { CourseVerificationAdmin } from './CourseVerificationAdmin';
import { listOperatorCourseVerifications } from '@/lib/platformOversightClient';

const env = vi.hoisted(() => ({
  uid: 'admin',
  school: 'pu',
  role: 'admin',
  status: 'ready',
  operator: false,
  call: vi.fn(),
  people: vi.fn(),
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: env.uid ? { uid: env.uid } : null }),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/lib/useSchoolRole', () => ({
  useSchoolRoleState: () => ({ role: env.role, status: env.status, retry: vi.fn() }),
}));
vi.mock('@/features/nuni/Session', () => ({
  useNuniSession: () => ({
    session: env.operator
      ? {
          isPlatformOperator: true,
          platformAccountId: 'pa_1',
          context: 'c'.repeat(43),
        }
      : null,
    loading: false,
    error: '',
    pendingLogout: false,
    refresh: vi.fn(),
    logout: vi.fn(),
  }),
}));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({
    schoolId: env.school,
    schoolName: '測試大學',
    status: 'ready',
    schoolSearch: '?campus=' + env.school,
  }),
}));
vi.mock('@/lib/callableFallback', () => ({ callWithHostedFallback: env.call }));
vi.mock('@/lib/platformOversightClient', () => ({
  listOperatorCourseVerifications: vi.fn(),
  decideOperatorCourseVerification: vi.fn(),
}));
vi.mock('@/lib/community/firestore', () => ({ fetchSchoolDirectoryProfiles: env.people }));

function course(
  id: string,
  status: CourseVerificationItem['verification']['status'] = 'unverified',
  members = 1,
): CourseVerificationItem {
  return {
    id,
    name: '課程 ' + id,
    description: null,
    createdBy: 'owner-' + id,
    createdAt: null,
    memberCount: members,
    verification: {
      status,
      decidedAt: null,
      decidedBy: null,
      note: null,
      rejectionReason: status === 'rejected' ? '待補資料' : null,
    },
  };
}
const read = (courses: CourseVerificationItem[], truncated = false) => ({
  data: { courses, truncated },
});
const receipt = (groupId: string, alreadyDecided = false) => ({
  data: { success: true, groupId, status: 'verified_teacher', alreadyDecided },
});
const decisionCalls = () =>
  env.call.mock.calls.filter((call) => call[0] === 'decideCourseVerification');
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
beforeEach(() => {
  vi.resetAllMocks();
  env.uid = 'admin';
  env.school = 'pu';
  env.role = 'admin';
  env.status = 'ready';
  env.operator = false;
  env.people.mockResolvedValue([{ uid: 'owner-A', displayName: '陳老師', department: '資管系' }]);
});

it('only lists for a confirmed admin in the selected campus, including after a role change', async () => {
  env.status = 'loading';
  const view = render(<CourseVerificationAdmin />);
  expect(env.call).not.toHaveBeenCalled();
  env.status = 'ready';
  env.role = 'editor';
  view.rerender(<CourseVerificationAdmin />);
  expect(screen.getByRole('heading', { name: '沒有課程認證權限' })).toBeTruthy();
  env.call.mockResolvedValueOnce(read([course('A')]));
  env.role = 'admin';
  view.rerender(<CourseVerificationAdmin />);
  expect(await screen.findByRole('button', { name: /課程 A/ })).toBeTruthy();
  expect(env.call.mock.calls[0].slice(0, 3)).toEqual([
    'listCourseVerifications',
    { schoolId: 'pu' },
    'admin',
  ]);
  env.role = 'student';
  view.rerender(<CourseVerificationAdmin />);
  expect(screen.queryByText('課程 A')).toBeNull();
  expect(env.call.mock.calls[0][3].aborted).toBe(true);
});

it('searches the loaded courses and creator names, limits the scope and can re-review a rejected course', async () => {
  const alreadyVerified = Array.from({ length: 198 }, (_, index) =>
    course('verified-' + index, 'verified_teacher'),
  );
  env.call.mockResolvedValueOnce(
    read([course('A'), course('B', 'rejected'), ...alreadyVerified], true),
  );
  env.call.mockResolvedValueOnce(receipt('B', true));
  render(<CourseVerificationAdmin />);
  expect(await screen.findByText('目前顯示 200 門課程')).toBeTruthy();
  const search = screen.getByRole('searchbox');
  fireEvent.change(search, { target: { value: '陳老師' } });
  expect(await screen.findByRole('button', { name: /課程 A/ })).toBeTruthy();
  fireEvent.change(search, { target: { value: 'missing' } });
  expect(screen.getByText('找不到符合的課程')).toBeTruthy();
  click('清除篩選');
  fireEvent.click(screen.getByLabelText('已拒絕'));
  click(/課程 B/);
  expect(screen.getByText('待補資料')).toBeTruthy();
  click('重新認證課程');
  expect(decisionCalls()).toHaveLength(0);
  click('確認認證');
  await screen.findByRole('heading', { name: '這門課先前已處理' });
  expect(decisionCalls()[0][1]).toMatchObject({
    groupId: 'B',
    decision: 'approve',
    expectedStatus: 'rejected',
  });
});

it('refuses an oversized server list instead of offering actions beyond the 200-course limit', async () => {
  env.call.mockResolvedValueOnce(
    read(
      Array.from({ length: 201 }, (_, index) => course(String(index))),
      true,
    ),
  );
  render(<CourseVerificationAdmin />);
  await screen.findByText('無法讀取課程認證');
  expect(screen.queryByRole('button', { name: '批次認證' })).toBeNull();
  expect(decisionCalls()).toHaveLength(0);
});

it('confirms the exact optional reason before rejecting, and forbids both actions on the reviewer’s own course', async () => {
  env.call.mockResolvedValueOnce(
    read([{ ...course('Self'), createdBy: 'admin' }, course('B', 'unverified', 4)]),
  );
  env.call.mockResolvedValueOnce({
    data: { groupId: 'B', status: 'rejected', success: true, alreadyDecided: false },
  });
  render(<CourseVerificationAdmin />);
  fireEvent.click(await screen.findByRole('button', { name: /課程 Self/ }));
  expect(screen.getByText('無法認證自己建立的課程')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '拒絕認證' })).toBeNull();
  click('返回清單');
  click(/課程 B/);
  expect(screen.queryByRole('button', { name: '認證為老師課程' })).toBeNull();
  click('拒絕認證');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '  來源待核對  ' } });
  click('核對拒絕內容');
  expect(screen.getByText('來源待核對')).toBeTruthy();
  click('確認拒絕');
  await screen.findByText('已拒絕課程認證');
  expect(decisionCalls()[0][1]).toEqual({
    schoolId: 'pu',
    groupId: 'B',
    decision: 'reject',
    expectedStatus: 'unverified',
    reason: '來源待核對',
  });
});

it('verifies selected courses one at a time and keeps confirmed successes when another course changes', async () => {
  let finish!: (value: ReturnType<typeof receipt>) => void;
  env.call.mockResolvedValueOnce(read([course('A'), course('B'), course('C', 'unverified', 3)]));
  env.call.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  env.call.mockRejectedValueOnce({
    code: 'functions/failed-precondition',
    details: { reason: 'course-owner-changed' },
  });
  render(<CourseVerificationAdmin />);
  fireEvent.click(await screen.findByRole('button', { name: '批次認證' }));
  expect(screen.getAllByRole('checkbox')).toHaveLength(2);
  screen.getAllByRole('checkbox').forEach((box) => fireEvent.click(box));
  click('核對 2 門課程');
  click('確認認證');
  await screen.findByText('正在逐筆認證');
  expect(decisionCalls()).toHaveLength(1);
  await act(async () => finish(receipt('A')));
  await screen.findByText('部分課程尚未認證');
  expect(decisionCalls().map((row) => row[1].groupId)).toEqual(['A', 'B']);
  expect(within(screen.getByText('課程 A').parentElement!).getByText('已認證')).toBeTruthy();
  expect(
    within(screen.getByText('課程 B').parentElement!).getByText(/已不是這門課的擁有者/),
  ).toBeTruthy();
});

it('reads back an uncertain result without replaying the mutation or claiming a successful write', async () => {
  env.call.mockResolvedValueOnce(read([course('A')]));
  env.call.mockResolvedValueOnce(receipt('different-course'));
  env.call.mockResolvedValueOnce(read([course('A', 'verified_teacher')]));
  render(<CourseVerificationAdmin />);
  fireEvent.click(await screen.findByRole('button', { name: /課程 A/ }));
  click('認證為老師課程');
  click('確認認證');
  await screen.findByText('認證結果待確認');
  click('重新讀取目前認證');
  await screen.findByText('老師認證');
  expect(decisionCalls()).toHaveLength(1);
  expect(screen.queryByRole('button', { name: '認證為老師課程' })).toBeNull();
});

it('read failures can be retried and a role withdrawn by the server immediately closes the queue', async () => {
  env.call.mockRejectedValueOnce(new DOMException('time limit', 'TimeoutError'));
  env.call.mockResolvedValueOnce(read([course('A')]));
  env.call.mockRejectedValueOnce({
    code: 'functions/permission-denied',
    details: { reason: 'not-school-admin' },
  });
  render(<CourseVerificationAdmin />);
  await screen.findByText('無法讀取課程認證');
  click('重新讀取');
  fireEvent.click(await screen.findByRole('button', { name: /課程 A/ }));
  click('認證為老師課程');
  click('確認認證');
  await screen.findByText('沒有課程認證權限');
  expect(screen.queryByText('課程 A')).toBeNull();
  expect(screen.queryByRole('button', { name: '確認認證' })).toBeNull();
});

it('stops a prior campus batch when the account or school changes', async () => {
  let finish!: (value: ReturnType<typeof receipt>) => void;
  env.call.mockResolvedValueOnce(read([course('A'), course('B')]));
  env.call.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  env.call.mockResolvedValueOnce(read([]));
  const view = render(<CourseVerificationAdmin />);
  fireEvent.click(await screen.findByRole('button', { name: '批次認證' }));
  screen.getAllByRole('checkbox').forEach((box) => fireEvent.click(box));
  click('核對 2 門課程');
  click('確認認證');
  env.school = 'ntu';
  view.rerender(<CourseVerificationAdmin />);
  await waitFor(() => expect(env.call.mock.lastCall?.[1]).toEqual({ schoolId: 'ntu' }));
  await act(async () => finish(receipt('A')));
  expect(decisionCalls()).toHaveLength(1);
  expect(screen.queryByText('課程 A')).toBeNull();
});

it('lets a platform operator list course verifications without a school-admin role', async () => {
  env.operator = true;
  env.uid = '';
  env.role = 'student';
  vi.mocked(listOperatorCourseVerifications).mockResolvedValue({
    courses: [course('A')],
    truncated: false,
  });
  render(<CourseVerificationAdmin />);
  expect(await screen.findByRole('button', { name: /課程 A/ })).toBeTruthy();
  expect(env.call).not.toHaveBeenCalled();
  expect(screen.queryByRole('heading', { name: '沒有課程認證權限' })).toBeNull();
});

it('blocks a platform operator from certifying a course they created under the same uid', async () => {
  env.operator = true;
  env.uid = 'owner-A';
  env.role = 'student';
  vi.mocked(listOperatorCourseVerifications).mockResolvedValue({
    courses: [course('A')],
    truncated: false,
  });
  render(<CourseVerificationAdmin />);
  fireEvent.click(await screen.findByRole('button', { name: /課程 A/ }));
  expect(await screen.findByText('無法認證自己建立的課程')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '認證為老師課程' })).toBeNull();
});
