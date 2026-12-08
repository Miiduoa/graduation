import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { operatorInvitesDoor, type SchoolInvitesDoor } from './AdminSchoolInvites';
import { AdminSchoolPeople, operatorPeopleTransport } from './AdminSchoolPeople';
import { parseSchoolInvites, type SchoolInvite } from './operationsApi';
import type { OversightPeople } from './oversightApi';

const context = 'a'.repeat(43);
const fetcher = vi.fn();
const LIST = '/api/platform-admin/school-invites?tenantId=school-a';

function ok(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const roster: OversightPeople = {
  tenantId: 'school-a',
  displayName: '第一大學',
  tenantState: 'provisioned',
  hasRoleAdmin: true,
  roleAdmins: [{ personId: 'admin-a', displayName: '現任管理員' }],
  people: [
    {
      personId: 'admin-a',
      displayName: '現任管理員',
      email: 'admin-a@a.edu.tw',
      role: 'school_admin',
      roleLabel: '學校管理員',
      state: 'active',
      stateLabel: '使用中',
    },
  ],
  honesty: '',
};

function invite(email: string, role: SchoolInvite['role'] = 'school_staff'): SchoolInvite {
  return {
    inviteId: `inv-${email.split('@')[0]}`,
    email,
    role,
    invitedAt: '2026-12-07T02:00:00.000Z',
    expiresAt: '2026-12-21T02:00:00.000Z',
  };
}

function held(...invites: SchoolInvite[]) {
  return { tenantId: 'school-a', invites };
}

/** Answers by address, so each test only states what differs. */
function serve(routes: Record<string, () => Response>) {
  fetcher.mockImplementation(async (url: string, options?: RequestInit) => {
    const route = routes[`${options?.method ?? 'GET'} ${url}`];
    return route ? route() : ok({ error: 'NOT_FOUND' }, 404);
  });
}

function posts() {
  return fetcher.mock.calls.filter(([, options]) => options?.method === 'POST');
}

const operatorDoor = operatorInvitesDoor('school-a');

function Section({
  door = operatorDoor,
  tenantId = 'school-a',
  canEdit = true,
}: {
  /** Null stands for an API that cannot hold a role. */
  door?: SchoolInvitesDoor | null;
  tenantId?: string;
  canEdit?: boolean;
}) {
  return (
    <AdminSchoolPeople
      transport={operatorPeopleTransport(tenantId, context)}
      invitesDoor={door ?? undefined}
      context={context}
      tenantId={tenantId}
      schoolName="第一大學"
      people={{ value: { ...roster, tenantId }, loading: false, reload: () => {} }}
      canEdit={canEdit}
      disabled={false}
      onChanged={() => {}}
    />
  );
}

async function typeAndAdd(address: string) {
  fireEvent.change(screen.getByLabelText('對方的 Google 登入信箱'), {
    target: { value: address },
  });
  fireEvent.click(screen.getByRole('button', { name: '新增人員' }));
}

beforeEach(() => {
  fetcher.mockReset();
  vi.stubGlobal('fetch', fetcher);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('holds a role for an address that has never signed in, after asking', async () => {
  serve({
    [`GET ${LIST}`]: () => ok(held()),
    'POST /api/platform-admin/people/bind': () =>
      ok({ error: 'SCHOOL_FIRST_TEACHER_ACCOUNT_NOT_FOUND' }, 404),
    'POST /api/platform-admin/school-invites': () => ok(held(invite('new-teacher@a.edu.tw'))),
  });
  render(<Section />);
  expect(
    screen.getByText('對方還沒登入過也可以：系統會問你要不要先保留身分，等對方第一次登入後生效。'),
  ).toBeTruthy();
  await typeAndAdd(' New-Teacher@a.edu.tw ');
  const offer = await screen.findByRole('alert');
  expect(offer.textContent).toContain('New-Teacher@a.edu.tw 還沒有登入過 nuni');
  expect(offer.textContent).toContain('可以先保留這個學校職員身分');
  // Nothing is held until the operator says so.
  expect(posts()).toHaveLength(1);
  fireEvent.click(within(offer).getByRole('button', { name: '保留身分，等對方登入' }));
  expect(
    (await screen.findByText(/已保留 New-Teacher@a\.edu\.tw 的學校職員身分。/)).textContent,
  ).toContain('對方在 2026年12月21日 前第一次用這個 Google 帳號登入就會自動生效');
  expect(posts()).toHaveLength(2);
  expect(posts()[1][0]).toBe('/api/platform-admin/school-invites');
  expect(JSON.parse(posts()[1][1].body)).toEqual({
    tenantId: 'school-a',
    email: 'New-Teacher@a.edu.tw',
    role: 'school_staff',
    idempotencyKey: expect.any(String),
  });
  expect(posts()[1][1].headers['X-Campus-Session']).toBe(context);
  // The held role is listed at once, and the form is ready for the next person.
  const waiting = screen.getByRole('group', { name: '等待對方第一次登入' });
  expect(within(waiting).getByText('new-teacher@a.edu.tw')).toBeTruthy();
  expect(within(waiting).getByText('學校職員')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect((screen.getByLabelText('對方的 Google 登入信箱') as HTMLInputElement).value).toBe('');
});

it('drops the offer when the operator declines or changes the address', async () => {
  serve({
    [`GET ${LIST}`]: () => ok(held()),
    'POST /api/platform-admin/people/bind': () =>
      ok({ error: 'SCHOOL_FIRST_TEACHER_ACCOUNT_NOT_FOUND' }, 404),
  });
  render(<Section />);
  await typeAndAdd('new-teacher@a.edu.tw');
  fireEvent.click(within(await screen.findByRole('alert')).getByRole('button', { name: '先不要' }));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('button', { name: '新增人員' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '新增人員' }));
  await screen.findByRole('alert');
  fireEvent.change(screen.getByLabelText('對方的 Google 登入信箱'), {
    target: { value: 'other@a.edu.tw' },
  });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(posts().every(([url]) => url === '/api/platform-admin/people/bind')).toBe(true);
});

it('keeps the plain instruction when the API cannot hold a role', async () => {
  serve({
    'POST /api/platform-admin/people/bind': () =>
      ok({ error: 'SCHOOL_FIRST_TEACHER_ACCOUNT_NOT_FOUND' }, 404),
  });
  render(<Section door={null} />);
  expect(screen.getByText('對方必須先用這個 Google 帳號登入過一次，系統才找得到。')).toBeTruthy();
  await typeAndAdd('new-teacher@a.edu.tw');
  expect((await screen.findByRole('alert')).textContent).toBe(
    '找不到這個信箱的帳號。請對方先到登入頁用這個 Google 帳號登入一次，再回來新增。',
  );
  expect(screen.queryByRole('button', { name: '保留身分，等對方登入' })).toBeNull();
  expect(fetcher.mock.calls.some(([url]) => String(url).includes('school-invites'))).toBe(false);
});

it('lists held roles and cancels one only after confirmation', async () => {
  serve({
    [`GET ${LIST}`]: () =>
      ok(held(invite('dean@a.edu.tw', 'school_admin'), invite('clerk@a.edu.tw'))),
    'POST /api/platform-admin/school-invites/school-a/inv-clerk/revoke': () =>
      ok(held(invite('dean@a.edu.tw', 'school_admin'))),
  });
  render(<Section />);
  const waiting = await screen.findByRole('group', { name: '等待對方第一次登入' });
  expect(within(waiting).getAllByRole('row')).toHaveLength(3);
  expect(within(waiting).getAllByText('2026年12月21日')).toHaveLength(2);
  fireEvent.click(within(waiting).getByRole('button', { name: '取消保留clerk@a.edu.tw' }));
  expect(posts()).toHaveLength(0);
  fireEvent.click(within(waiting).getByRole('button', { name: '先不要' }));
  fireEvent.click(within(waiting).getByRole('button', { name: '取消保留clerk@a.edu.tw' }));
  fireEvent.click(within(waiting).getByRole('button', { name: '確定取消保留' }));
  await screen.findByText('已取消保留 clerk@a.edu.tw 的身分。');
  expect(JSON.parse(posts()[0][1].body)).toEqual({ idempotencyKey: expect.any(String) });
  expect(within(waiting).queryByText('clerk@a.edu.tw')).toBeNull();
  expect(within(waiting).getByText('dean@a.edu.tw')).toBeTruthy();
});

it.each([
  ['SCHOOL_INVITE_ALREADY_PENDING', 409, '這個信箱已經有一筆等待對方登入的身分。'],
  ['SCHOOL_INVITE_ACCOUNT_EXISTS', 409, '這個信箱已經登入過，可以直接新增'],
  ['SCHOOL_OPS_PROXY_REQUIRED', 403, '代操作已到期或尚未開始'],
])('explains a %s refusal and keeps the choice on screen', async (code, status, message) => {
  serve({
    [`GET ${LIST}`]: () => ok(held()),
    'POST /api/platform-admin/people/bind': () =>
      ok({ error: 'SCHOOL_FIRST_TEACHER_ACCOUNT_NOT_FOUND' }, 404),
    'POST /api/platform-admin/school-invites': () => ok({ error: code }, status),
  });
  render(<Section />);
  await typeAndAdd('new-teacher@a.edu.tw');
  fireEvent.click(await screen.findByRole('button', { name: '保留身分，等對方登入' }));
  await waitFor(() =>
    expect(screen.getAllByRole('alert').some((node) => node.textContent?.includes(message))).toBe(
      true,
    ),
  );
  expect(screen.getByRole('button', { name: '保留身分，等對方登入' })).toBeTruthy();
  expect(screen.queryByText(/已保留/)).toBeNull();
});

it('does not claim a role is held when the answer is about another school', async () => {
  let reads = 0;
  serve({
    [`GET ${LIST}`]: () => {
      reads += 1;
      return ok(held());
    },
    'POST /api/platform-admin/people/bind': () =>
      ok({ error: 'SCHOOL_FIRST_TEACHER_ACCOUNT_NOT_FOUND' }, 404),
    'POST /api/platform-admin/school-invites': () =>
      ok({ tenantId: 'school-b', invites: [invite('new-teacher@a.edu.tw')] }),
  });
  render(<Section />);
  await typeAndAdd('new-teacher@a.edu.tw');
  fireEvent.click(await screen.findByRole('button', { name: '保留身分，等對方登入' }));
  await waitFor(() =>
    expect(
      screen
        .getAllByRole('alert')
        .some((node) => node.textContent === '收到的資料不完整，請重新讀取。'),
    ).toBe(true),
  );
  expect(screen.queryByText(/已保留/)).toBeNull();
  expect(screen.queryByRole('group', { name: '等待對方第一次登入' })).toBeNull();
  // The list is read again so the page shows what the server really holds.
  await waitFor(() => expect(reads).toBe(2));
});

it('still adds people when the held-role list cannot be read', async () => {
  let fail = true;
  serve({
    [`GET ${LIST}`]: () => (fail ? ok({ error: 'UPSTREAM' }, 502) : ok(held(invite('x@a.edu.tw')))),
    'POST /api/platform-admin/people/bind': () => ok(roster),
  });
  render(<Section />);
  expect((await screen.findByRole('alert')).textContent).toBe('目前讀不到等待登入的名單。');
  await typeAndAdd('admin-a@a.edu.tw');
  await screen.findByText('已將這個帳號加入第一大學的學校職員。');
  fail = false;
  fireEvent.click(screen.getByRole('button', { name: '重新讀取等待登入的名單' }));
  expect(await screen.findByText('x@a.edu.tw')).toBeTruthy();
});

it('locks cancelling until the school page allows editing', async () => {
  serve({ [`GET ${LIST}`]: () => ok(held(invite('clerk@a.edu.tw'))) });
  render(<Section canEdit={false} />);
  expect(await screen.findByRole('button', { name: '取消保留clerk@a.edu.tw' })).toHaveProperty(
    'disabled',
    true,
  );
});

it('never reads or holds roles for the demonstration school', async () => {
  serve({});
  render(<Section tenantId="campus-demo" door={operatorInvitesDoor('campus-demo')} />);
  expect(screen.getByText('示範學校不開放調整校方人員。')).toBeTruthy();
  await Promise.resolve();
  expect(fetcher).not.toHaveBeenCalled();
});

it('goes through the door the hosting page provides', async () => {
  const request = vi.fn(async (path: string, _context?: string, input?: unknown) =>
    input ? held() : held(invite('clerk@a.edu.tw')),
  );
  const door: SchoolInvitesDoor = {
    request,
    listPath: 'invites?tenantId=school-a',
    invitePath: 'invites',
    revokePath: (inviteId) => `invites/${inviteId}/revoke`,
    revokeInput: { tenantId: 'school-a' },
  };
  render(<Section door={door} />);
  fireEvent.click(await screen.findByRole('button', { name: '取消保留clerk@a.edu.tw' }));
  fireEvent.click(screen.getByRole('button', { name: '確定取消保留' }));
  await screen.findByText('已取消保留 clerk@a.edu.tw 的身分。');
  expect(request).toHaveBeenCalledWith(
    'invites?tenantId=school-a',
    context,
    undefined,
    expect.anything(),
  );
  expect(request).toHaveBeenCalledWith('invites/inv-clerk/revoke', context, {
    tenantId: 'school-a',
    idempotencyKey: expect.any(String),
  });
  expect(fetcher).not.toHaveBeenCalled();
});

it.each([
  ['a list for another school', { tenantId: 'school-b', invites: [] }],
  ['no list', { tenantId: 'school-a' }],
  ['an unusable id', held({ ...invite('a@a.edu.tw'), inviteId: 'a/b' })],
  ['something that is not an address', held({ ...invite('a@a.edu.tw'), email: 'nobody' })],
  ['an unknown role', held({ ...invite('a@a.edu.tw'), role: 'owner' as never })],
  ['an unreadable date', held({ ...invite('a@a.edu.tw'), expiresAt: 'soon' })],
])('rejects %s', (_label, value) => {
  expect(() => parseSchoolInvites(value, 'school-a')).toThrow();
});

it('reads a well-formed held-role list', () => {
  expect(parseSchoolInvites(held(invite('a@a.edu.tw', 'school_admin')), 'school-a')).toEqual(
    held(invite('a@a.edu.tw', 'school_admin')),
  );
});
