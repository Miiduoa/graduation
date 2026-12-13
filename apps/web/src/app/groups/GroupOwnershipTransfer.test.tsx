import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { GroupOwnershipTransfer } from './GroupOwnershipTransfer';
import {
  loadEligibleOwnershipMembers,
  transferGroupOwnership,
  confirmActorNoLongerOwner,
} from './groupOwnershipService';

vi.mock('./groupOwnershipService', async () => {
  const actual = await vi.importActual<typeof import('./groupOwnershipService')>(
    './groupOwnershipService',
  );
  return {
    ...actual,
    loadEligibleOwnershipMembers: vi.fn(),
    transferGroupOwnership: vi.fn(),
    confirmActorNoLongerOwner: vi.fn(),
  };
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(loadEligibleOwnershipMembers).mockResolvedValue({
    members: [{ uid: 'bob', role: 'member', displayName: '王小明' }],
    cursor: null,
    hasMore: false,
  });
  vi.mocked(transferGroupOwnership).mockResolvedValue({
    success: true,
    reused: false,
    groupId: 'g1',
    schoolId: 'pu',
    fromUid: 'alice',
    toUid: 'bob',
    actorNewRole: 'member',
    operationId: 'op-1',
  });
  vi.mocked(confirmActorNoLongerOwner).mockResolvedValue('member');
});

it('requires confirmation naming the recipient before calling the server', async () => {
  render(
    <GroupOwnershipTransfer uid="alice" schoolId="pu" groupId="g1" groupName="讀書會" />,
  );
  fireEvent.click(screen.getByRole('button', { name: '轉讓擁有權' }));
  await screen.findByRole('button', { name: '王小明' });
  fireEvent.click(screen.getByRole('button', { name: '王小明' }));
  expect(transferGroupOwnership).not.toHaveBeenCalled();
  expect(screen.getByRole('heading', { name: '確認轉讓群組擁有權' })).toBeTruthy();
  expect(screen.getByText('王小明成為唯一擁有者，你改為一般成員')).toBeTruthy();
  expect((screen.getByRole('button', { name: '確認轉讓' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox', { name: '已確認接任人與轉讓結果' }));
  fireEvent.click(screen.getByRole('button', { name: '確認轉讓' }));
  expect(await screen.findByRole('heading', { name: '群組擁有權已轉讓' })).toBeTruthy();
  expect(screen.getByText('一般成員')).toBeTruthy();
  expect(transferGroupOwnership).toHaveBeenCalledTimes(1);
  expect(vi.mocked(transferGroupOwnership).mock.calls[0][1]).toMatchObject({
    groupId: 'g1',
    targetUid: 'bob',
    expectedCurrentOwnerUid: 'alice',
  });
});

it('keeps the same operation id on retry after failure', async () => {
  vi.mocked(transferGroupOwnership)
    .mockRejectedValueOnce(new Error('暫時無法完成轉讓'))
    .mockResolvedValueOnce({
      success: true,
      reused: true,
      groupId: 'g1',
      schoolId: 'pu',
      fromUid: 'alice',
      toUid: 'bob',
      actorNewRole: 'member',
      operationId: 'op-kept',
    });
  render(
    <GroupOwnershipTransfer uid="alice" schoolId="pu" groupId="g1" groupName="讀書會" />,
  );
  fireEvent.click(screen.getByRole('button', { name: '轉讓擁有權' }));
  await screen.findByRole('button', { name: '王小明' });
  fireEvent.click(screen.getByRole('button', { name: '王小明' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '已確認接任人與轉讓結果' }));
  fireEvent.click(screen.getByRole('button', { name: '確認轉讓' }));
  expect(await screen.findByRole('heading', { name: '群組轉讓未完成' })).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain('暫時無法完成轉讓');
  const firstId = vi.mocked(transferGroupOwnership).mock.calls[0][1].operationId;
  fireEvent.click(screen.getByRole('button', { name: '用同一操作重試' }));
  expect(await screen.findByRole('heading', { name: '群組擁有權已轉讓' })).toBeTruthy();
  expect(vi.mocked(transferGroupOwnership).mock.calls[1][1].operationId).toBe(firstId);
});

it('ignores a late transfer result after the account identity changes', async () => {
  const pending = deferred<Awaited<ReturnType<typeof transferGroupOwnership>>>();
  vi.mocked(transferGroupOwnership).mockReturnValueOnce(pending.promise);
  const onTransferred = vi.fn();
  const view = render(
    <GroupOwnershipTransfer
      uid="alice"
      schoolId="pu"
      groupId="g1"
      groupName="讀書會"
      onTransferred={onTransferred}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: '轉讓擁有權' }));
  await screen.findByRole('button', { name: '王小明' });
  fireEvent.click(screen.getByRole('button', { name: '王小明' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '已確認接任人與轉讓結果' }));
  fireEvent.click(screen.getByRole('button', { name: '確認轉讓' }));
  view.rerender(
    <GroupOwnershipTransfer
      uid="carol"
      schoolId="pu"
      groupId="g1"
      groupName="讀書會"
      onTransferred={onTransferred}
    />,
  );
  await act(async () =>
    pending.resolve({
      success: true,
      reused: false,
      groupId: 'g1',
      schoolId: 'pu',
      fromUid: 'alice',
      toUid: 'bob',
      actorNewRole: 'member',
      operationId: 'op-stale',
    }),
  );
  expect(onTransferred).not.toHaveBeenCalled();
  expect(screen.queryByRole('heading', { name: '群組擁有權已轉讓' })).toBeNull();
  // The old scope's reply is announced as stale and never applied (R943D).
  expect(screen.getByRole('heading', { name: '群組操作範圍已變更' })).toBeTruthy();
});

it('shows the pending state while the server has not replied (R939D)', async () => {
  const pending = deferred<Awaited<ReturnType<typeof transferGroupOwnership>>>();
  vi.mocked(transferGroupOwnership).mockReturnValueOnce(pending.promise);
  render(<GroupOwnershipTransfer uid="alice" schoolId="pu" groupId="g1" groupName="讀書會" />);
  fireEvent.click(screen.getByRole('button', { name: '轉讓擁有權' }));
  await screen.findByRole('button', { name: '王小明' });
  fireEvent.click(screen.getByRole('button', { name: '王小明' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '已確認接任人與轉讓結果' }));
  fireEvent.click(screen.getByRole('button', { name: '確認轉讓' }));
  expect(await screen.findByRole('heading', { name: '正在轉讓群組擁有權' })).toBeTruthy();
  expect(screen.getByRole('button', { name: /正在確認/ })).toHaveProperty('disabled', true);
  await act(async () =>
    pending.resolve({
      success: true,
      reused: false,
      groupId: 'g1',
      schoolId: 'pu',
      fromUid: 'alice',
      toUid: 'bob',
      actorNewRole: 'member',
      operationId: 'op-1',
    }),
  );
  await screen.findByRole('heading', { name: '群組擁有權已轉讓' });
});

it('keeps a reply without a confirmed role unconfirmed and never re-sends (R940D)', async () => {
  vi.mocked(confirmActorNoLongerOwner)
    .mockRejectedValueOnce(new Error('轉讓結果尚未反映為一般成員，請更新列表後再試。'))
    .mockResolvedValueOnce('member');
  const onTransferred = vi.fn();
  render(
    <GroupOwnershipTransfer
      uid="alice"
      schoolId="pu"
      groupId="g1"
      groupName="讀書會"
      onTransferred={onTransferred}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: '轉讓擁有權' }));
  await screen.findByRole('button', { name: '王小明' });
  fireEvent.click(screen.getByRole('button', { name: '王小明' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '已確認接任人與轉讓結果' }));
  fireEvent.click(screen.getByRole('button', { name: '確認轉讓' }));
  await screen.findByRole('heading', { name: '轉讓回覆需要再核對' });
  expect(screen.queryByRole('button', { name: '用同一操作重試' })).toBeNull();
  expect(onTransferred).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '更新成員名單' }));
  await screen.findByRole('heading', { name: '群組擁有權已轉讓' });
  expect(transferGroupOwnership).toHaveBeenCalledTimes(1);
  expect(onTransferred).toHaveBeenCalledWith('member');
});

it('disables transfer while the login identity is still loading (R942D)', () => {
  render(
    <GroupOwnershipTransfer
      uid="alice"
      schoolId="pu"
      groupId="g1"
      groupName="讀書會"
      identityPending
    />,
  );
  expect(screen.getByRole('heading', { name: '正在確認登入身分' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '轉讓擁有權' })).toHaveProperty('disabled', true);

});

it('treats an unconfirmed transfer as unknown and re-checks with the same operation', async () => {
  vi.mocked(transferGroupOwnership).mockRejectedValueOnce(
    new Error('未能確認轉讓結果，請更新列表後再決定是否重試。'),
  );
  render(<GroupOwnershipTransfer uid="alice" schoolId="pu" groupId="g1" groupName="讀書會" />);
  fireEvent.click(screen.getByRole('button', { name: '轉讓擁有權' }));
  fireEvent.click(await screen.findByRole('button', { name: '王小明' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '已確認接任人與轉讓結果' }));
  fireEvent.click(screen.getByRole('button', { name: '確認轉讓' }));
  expect(await screen.findByRole('heading', { name: '確認原轉讓結果' })).toBeTruthy();
  expect(screen.getByText('結果尚未確認')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '群組擁有權已轉讓' })).toBeNull();
  const firstId = vi.mocked(transferGroupOwnership).mock.calls[0][1].operationId;
  fireEvent.click(screen.getByRole('button', { name: '確認原操作結果' }));
  expect(await screen.findByRole('heading', { name: '群組擁有權已轉讓' })).toBeTruthy();
  expect(vi.mocked(transferGroupOwnership).mock.calls[1][1].operationId).toBe(firstId);
});

it('asks for a new recipient when the chosen member is no longer eligible', async () => {
  vi.mocked(transferGroupOwnership).mockRejectedValueOnce(
    new Error('接收對象必須是此群組中仍有效的成員。'),
  );
  render(<GroupOwnershipTransfer uid="alice" schoolId="pu" groupId="g1" groupName="讀書會" />);
  fireEvent.click(screen.getByRole('button', { name: '轉讓擁有權' }));
  fireEvent.click(await screen.findByRole('button', { name: '王小明' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '已確認接任人與轉讓結果' }));
  fireEvent.click(screen.getByRole('button', { name: '確認轉讓' }));
  expect(await screen.findByText('接任人已不是有效成員')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重新選擇成員' }));
  expect(await screen.findByRole('heading', { name: '選擇群組接任人' })).toBeTruthy();
  expect(transferGroupOwnership).toHaveBeenCalledTimes(1);
});

it('shows an empty state when no other active member can take over', async () => {
  vi.mocked(loadEligibleOwnershipMembers).mockResolvedValue({ members: [], cursor: null, hasMore: false });
  render(<GroupOwnershipTransfer uid="alice" schoolId="pu" groupId="g1" groupName="讀書會" />);
  fireEvent.click(screen.getByRole('button', { name: '轉讓擁有權' }));
  expect(await screen.findByRole('heading', { name: '沒有可接任的成員' })).toBeTruthy();
  expect(screen.getByText('目前沒有其他有效群組成員可以接任。')).toBeTruthy();
});

it('tells a search with no match apart from a group with no eligible member', async () => {
  vi.mocked(loadEligibleOwnershipMembers).mockResolvedValue({
    members: [{ uid: 'bob', displayName: '王小明' }] as never,
    cursor: null,
    hasMore: false,
  });
  render(<GroupOwnershipTransfer uid="alice" schoolId="pu" groupId="g1" groupName="讀書會" />);
  fireEvent.click(screen.getByRole('button', { name: '轉讓擁有權' }));
  await screen.findByRole('button', { name: '王小明' });
  fireEvent.change(screen.getByLabelText('搜尋成員'), { target: { value: '不存在' } });
  expect(screen.getByRole('heading', { name: '沒有符合搜尋的成員' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '沒有可接任的成員' })).toBeNull();
});
