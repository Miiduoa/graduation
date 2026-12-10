import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { browserRequest } from '@/features/nuni/Session';
import { useAssistantWorkContexts } from './useAssistantWorkContexts';

type SchoolRoleState = { status: 'loading' | 'error' | 'ready'; role: string | null };
const school = vi.hoisted(() => ({
  role: { status: 'ready', role: null } as SchoolRoleState,
  appeals: { assigned: false, pending: false },
  uids: [] as (string | null | undefined)[],
}));
vi.mock('@/features/nuni/Session', () => ({ browserRequest: vi.fn() }));
vi.mock('./useSchoolRole', () => ({
  // 真正的 hook 沒有學校連線時不查詢、也不會有角色；這裡照同樣的規則回應。
  useSchoolRoleState: (uid: string | null | undefined) => {
    school.uids.push(uid);
    return uid ? school.role : { status: 'ready', role: null };
  },
  useAppealReviewAssignmentState: (uid: string | null | undefined) =>
    uid ? school.appeals : { assigned: false, pending: false },
}));

const SESSION = 'a'.repeat(43);
const ALICE = 'pa_00000000-0000-4000-8000-000000000001';
const BOB = 'pa_00000000-0000-4000-8000-000000000002';
const store = {
  tenantId: 'tenant-1', tenantName: '靜宜', merchantName: '阿英餐廳', locationId: 'loc-1',
  locationName: '主館', campusName: '靜宜', merchantStatus: 'active', locationStatus: 'open', publicAccess: true,
};
type Reply = { teaching?: boolean; store?: boolean; fail?: string };
const replies = new Map<string, Reply>();
let gate: Promise<void> | null = null;
let currentAccount = ALICE;

function respond(path: string, reply: Reply) {
  if (reply.fail === path) throw new Error('UPSTREAM_UNAVAILABLE');
  if (path === 'class-workspaces')
    return { workspaces: reply.teaching
      ? [{ id: 'cw_00000000-0000-4000-8000-000000000001', title: '普通物理', state: 'active', memberRole: 'owner-teacher' }]
      : [] };
  if (path === 'merchant-applications') return { applications: [] };
  if (path === 'merchant-workspaces') return { workspaces: reply.store ? [store] : [] };
  throw new Error(`unexpected ${path}`);
}

beforeEach(() => {
  school.role = { status: 'ready', role: null };
  school.appeals = { assigned: false, pending: false };
  school.uids = [];
  replies.clear();
  gate = null;
  vi.mocked(browserRequest).mockReset().mockImplementation(async (path: string, context?: string) => {
    expect(context).toBe(SESSION);
    const reply = replies.get(currentAccount) ?? {};
    if (gate) await gate;
    return respond(path, reply);
  });
});

function render(input: Partial<Parameters<typeof useAssistantWorkContexts>[0]> = {}) {
  const initial = {
    context: SESSION, accountId: ALICE, schoolId: 'pu', schoolUid: null as string | null | undefined,
    platformOperator: false as boolean | undefined, ...input,
  };
  currentAccount = initial.accountId;
  return renderHook(props => useAssistantWorkContexts(props), { initialProps: initial });
}

it('offers only 學生與個人 until the account work is read, then the confirmed teaching work', async () => {
  replies.set(ALICE, { teaching: true });
  const view = render();
  expect(view.result.current).toEqual({ contexts: ['student'], settled: false });
  await waitFor(() => expect(view.result.current).toEqual({ contexts: ['student', 'teacher'], settled: true }));
  expect(vi.mocked(browserRequest).mock.calls.map(call => call[0]).sort())
    .toEqual(['class-workspaces', 'merchant-applications', 'merchant-workspaces']);
});

it('offers store work only from stores the account is authorized for', async () => {
  replies.set(ALICE, { store: true });
  const view = render();
  await waitFor(() => expect(view.result.current).toEqual({ contexts: ['student', 'merchant'], settled: true }));
});

it('keeps confirmed work but stays unsettled when another lookup fails, and never guesses the failed one', async () => {
  replies.set(ALICE, { teaching: true, fail: 'merchant-workspaces' });
  const view = render();
  await waitFor(() => expect(vi.mocked(browserRequest)).toHaveBeenCalledTimes(3));
  await act(async () => {});
  expect(view.result.current).toEqual({ contexts: ['student', 'teacher'], settled: false });
});

it('treats an unreadable account work as 學生與個人 only', async () => {
  vi.mocked(browserRequest).mockRejectedValue(new Error('offline'));
  const view = render();
  await waitFor(() => expect(vi.mocked(browserRequest)).toHaveBeenCalled());
  await act(async () => {});
  expect(view.result.current).toEqual({ contexts: ['student'], settled: false });
});

it('adds school work only for a confirmed school role and platform work only for an operator', async () => {
  school.role = { status: 'ready', role: 'admin' };
  const view = render({ schoolUid: 'school-user', platformOperator: true });
  await waitFor(() => expect(view.result.current.settled).toBe(true));
  expect(view.result.current.contexts).toEqual(['student', 'staff', 'operator']);
  expect(school.uids.at(-1)).toBe('school-user');

  school.role = { status: 'ready', role: 'student' };
  view.rerender({ context: SESSION, accountId: ALICE, schoolId: 'pu', schoolUid: 'school-user', platformOperator: false });
  expect(view.result.current).toEqual({ contexts: ['student'], settled: true });

  school.role = { status: 'ready', role: 'teacher' };
  school.appeals = { assigned: true, pending: false };
  view.rerender({ context: SESSION, accountId: ALICE, schoolId: 'pu', schoolUid: 'school-user', platformOperator: false });
  expect(view.result.current).toEqual({ contexts: ['student', 'staff'], settled: true });
});

it('stays unsettled while the school connection, school role, assignments or platform status are unknown', async () => {
  const view = render({ schoolUid: undefined });
  await waitFor(() => expect(vi.mocked(browserRequest)).toHaveBeenCalledTimes(3));
  await act(async () => {});
  expect(view.result.current).toEqual({ contexts: ['student'], settled: false });

  school.role = { status: 'loading', role: null };
  view.rerender({ context: SESSION, accountId: ALICE, schoolId: 'pu', schoolUid: 'school-user', platformOperator: false });
  expect(view.result.current).toEqual({ contexts: ['student'], settled: false });

  school.role = { status: 'ready', role: 'teacher' };
  school.appeals = { assigned: false, pending: true };
  view.rerender({ context: SESSION, accountId: ALICE, schoolId: 'pu', schoolUid: 'school-user', platformOperator: false });
  expect(view.result.current).toEqual({ contexts: ['student'], settled: false });

  school.role = { status: 'error', role: null };
  school.appeals = { assigned: false, pending: false };
  view.rerender({ context: SESSION, accountId: ALICE, schoolId: 'pu', schoolUid: 'school-user', platformOperator: false });
  expect(view.result.current).toEqual({ contexts: ['student'], settled: false });

  school.role = { status: 'ready', role: null };
  view.rerender({ context: SESSION, accountId: ALICE, schoolId: 'pu', schoolUid: 'school-user', platformOperator: undefined });
  expect(view.result.current).toEqual({ contexts: ['student'], settled: false });

  view.rerender({ context: SESSION, accountId: ALICE, schoolId: 'pu', schoolUid: 'school-user', platformOperator: false });
  expect(view.result.current).toEqual({ contexts: ['student'], settled: true });
});

it('does not carry the previous account work over to a newly signed-in account', async () => {
  replies.set(ALICE, { teaching: true });
  replies.set(BOB, {});
  const view = render();
  await waitFor(() => expect(view.result.current.contexts).toEqual(['student', 'teacher']));

  let release!: () => void;
  gate = new Promise<void>(resolve => { release = resolve; });
  currentAccount = BOB;
  view.rerender({ context: SESSION, accountId: BOB, schoolId: 'pu', schoolUid: null, platformOperator: false });
  expect(view.result.current).toEqual({ contexts: ['student'], settled: false });
  await waitFor(() => expect(vi.mocked(browserRequest)).toHaveBeenCalledTimes(6));
  await act(async () => {});
  expect(view.result.current).toEqual({ contexts: ['student'], settled: false });
  await act(async () => release());
  await waitFor(() => expect(view.result.current).toEqual({ contexts: ['student'], settled: true }));
});
