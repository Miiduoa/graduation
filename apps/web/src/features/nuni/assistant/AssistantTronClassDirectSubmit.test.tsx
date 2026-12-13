import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TronClassAgentClient } from '@/lib/tronClassAgentClient';
import type { TronClassAgentReply } from '@/lib/tronClassAgentTypes';
import type { TronClassPreparation } from '@/lib/tronClassIntegrationTypes';
import { AssistantTronClassResult, type AssistantTronClassSubmissionClient } from './AssistantTronClassResult';

const session = vi.hoisted(() => ({ browserRequest: vi.fn() }));
vi.mock('@/features/nuni/Session', () => ({ browserRequest: session.browserRequest }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/assistant',
  useSearchParams: () => new URLSearchParams() }));

const owner = 'platform:pa_11111111-1111-4111-8111-111111111111';
const accountId = 'pa_11111111-1111-4111-8111-111111111111';
const context = 'a'.repeat(43);
const revision = 'b'.repeat(32);
const homework = { id: 51, courseId: 12, courseName: '資訊管理', title: '期中報告', deadline: null,
  deadlineLabel: '未提供截止時間', submitted: false, description: '完成指定報告',
  href: 'https://tronclass.pu.edu.tw/course/12/learning-activity#/51' };
const preparation: TronClassPreparation = { source: 'tronclass', schoolId: 'pu', courseId: 12, homeworkId: 51,
  revision, title: homework.title, description: homework.description, deadline: null, canSubmit: true,
  blockedReason: null, maxFiles: 4, maxFileBytes: 10 * 1024 * 1024, allowedContentTypes: ['application/pdf'],
  rules: { status: 'confirmed', allowsText: true, allowsAttachments: true, maxTotalBytes: 20 * 1024 * 1024 },
  receipt: null };
const result: TronClassAgentReply = { source: 'tronclass', requestId: '11111111-1111-4111-8111-111111111111',
  intent: 'prepare', revision, grantVersion: 'c'.repeat(32), fetchedAt: '2026-11-30T02:00:00Z',
  answer: '已開啟作業準備區。', selection: null, preparation,
  snapshot: { revision, fetchedAt: '2026-11-30T02:00:00Z', homework: [homework],
    courses: [{ id: 12, name: '資訊管理', code: '', teachers: [], semester: '', status: 'ongoing', courseRole: 'student',
      href: 'https://tronclass.pu.edu.tw/course/12' }],
    announcements: [], materials: [], errors: [], partial: false },
  actions: [{ kind: 'prepare_homework', id: 'homework:12:51', courseId: 12, homeworkId: 51,
    title: homework.title, revision }],
  capabilities: { readCourseData: true, downloadMaterials: false, prepareHomework: true,
    submitHomework: false, limitations: [] }, steps: [] };

function grant(submitTronClassHomework: boolean) {
  return { scope: 'platform-account', accountId, revision: 3,
    permissions: { createPersonalEvent: false, prepareFoodOrder: false, submitAssignment: submitTronClassHomework,
      submitTronClassHomework } };
}

function fixture(siteWrites = true, receiptHomeworkId = 51) {
  const submissionClient = {
    prepare: vi.fn<AssistantTronClassSubmissionClient['prepare']>(async () => preparation),
    submit: vi.fn<AssistantTronClassSubmissionClient['submit']>(async input => ({ status: 'submitted',
      operationId: input.operationId, receipt: { id: 'receipt-1', source: 'tronclass', courseId: 12, homeworkId: receiptHomeworkId,
        status: 'submitted', submittedAt: '2026-11-30T03:00:00.000Z', content: input.content, attachments: [] } })),
    reconcile: vi.fn<AssistantTronClassSubmissionClient['reconcile']>(),
    recoverOperation: vi.fn<AssistantTronClassSubmissionClient['recoverOperation']>(),
    cancelPreparation: vi.fn<AssistantTronClassSubmissionClient['cancelPreparation']>(),
  };
  const agentPrepare = vi.fn(async () => preparation);
  const element = (reply: TronClassAgentReply) => <AssistantTronClassResult data={{ result: reply }} question="幫我交作業"
    client={{ prepare: agentPrepare } as unknown as TronClassAgentClient} submissionClient={siteWrites ? submissionClient : undefined}
    owner={owner} context={context} pending={false} onAsk={vi.fn()} onGrantRead={vi.fn()} onAuthorityChanged={vi.fn()} />;
  const view = render(element(result));
  return { submissionClient, agentPrepare, rerender: (reply: TronClassAgentReply) => view.rerender(element(reply)) };
}

const list = () => within(screen.getByRole('list', { name: 'TronClass 作業' }));

async function submitText() {
  const answer = await screen.findByRole('textbox', { name: '作業內容' });
  await waitFor(() => expect(screen.queryByText('正在確認繳交條件與既有紀錄…')).toBeNull());
  fireEvent.change(answer, { target: { value: '我的心得' } });
  fireEvent.click(screen.getByRole('button', { name: '預覽繳交內容' }));
  fireEvent.click(screen.getByLabelText('我已確認課程、作業內容與附件正確'));
  fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
}

beforeEach(() => { session.browserRequest.mockReset(); sessionStorage.clear(); });

describe('assistant direct TronClass submission', () => {
  it('keeps the prepare-only handoff and says so while site-wide assistant writes are off', async () => {
    session.browserRequest.mockResolvedValue(grant(true));
    const s = fixture(false);
    expect(await screen.findByRole('button', { name: '帶著草稿繼續處理' })).toBeTruthy();
    expect(screen.getByText(/助理代送作業：尚未開放，目前只會準備草稿/)).toBeTruthy();
    expect(screen.queryByText(/你已開啟「繳交 TronClass 作業」/)).toBeNull();
    expect(session.browserRequest).not.toHaveBeenCalledWith('assistant-permissions/v3', context);
    expect(s.submissionClient.submit).not.toHaveBeenCalled();
  });

  it('keeps the prepare-only handoff while the account grant is off', async () => {
    session.browserRequest.mockResolvedValue(grant(false));
    const s = fixture();
    expect(await screen.findByRole('button', { name: '帶著草稿繼續處理' })).toBeTruthy();
    expect(session.browserRequest).toHaveBeenCalledWith('assistant-permissions/v3', context);
    expect(s.submissionClient.submit).not.toHaveBeenCalled();
  });

  it('falls back to preparation only when the grant cannot be read', async () => {
    session.browserRequest.mockRejectedValue(new Error('offline'));
    fixture();
    expect((await screen.findByRole('alert')).textContent).toBe('目前無法確認助理繳交權限，這次只會幫你準備草稿。');
    expect(await screen.findByRole('button', { name: '帶著草稿繼續處理' })).toBeTruthy();
  });

  it('submits text only, after the student previews and confirms, and marks the request as the assistant path', async () => {
    session.browserRequest.mockResolvedValue(grant(true));
    const s = fixture();
    expect(await screen.findByText(/你已開啟「繳交 TronClass 作業」/)).toBeTruthy();
    const answer = await screen.findByRole('textbox', { name: '作業內容' });
    await waitFor(() => expect(screen.queryByText('正在確認繳交條件與既有紀錄…')).toBeNull());
    expect((screen.getByLabelText('作業附件') as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText('助理只代交文字；需要附件時請到作業頁自己送出。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '帶著草稿繼續處理' })).toBeNull();
    fireEvent.change(answer, { target: { value: '我的心得' } });
    fireEvent.click(screen.getByRole('button', { name: '預覽繳交內容' }));
    expect(s.submissionClient.submit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('我已確認課程、作業內容與附件正確'));
    fireEvent.click(screen.getByRole('button', { name: '確認繳交' }));
    expect(list().getByText('尚未繳交')).toBeTruthy();
    await screen.findByText('TronClass 已確認收到');
    // The list above agrees with the confirmed receipt shown in the editor.
    expect(list().getByText('已繳交')).toBeTruthy();
    expect(list().queryByText('尚未繳交')).toBeNull();
    expect(s.submissionClient.submit).toHaveBeenCalledOnce();
    expect(s.submissionClient.submit.mock.calls[0][0]).toMatchObject({ content: '我的心得', attachments: [], via: 'assistant',
      courseId: 12, homeworkId: 51 });
    expect(s.agentPrepare).not.toHaveBeenCalled();
  });

  it('keeps the list as not submitted when the receipt cannot be matched to this homework', async () => {
    session.browserRequest.mockResolvedValue(grant(true));
    fixture(true, 99);
    await submitText();
    await waitFor(() => expect(screen.queryByRole('button', { name: '確認繳交' })).toBeNull());
    expect(screen.queryByText('TronClass 已確認收到')).toBeNull();
    expect(list().getByText('尚未繳交')).toBeTruthy();
    expect(list().queryByText('已繳交')).toBeNull();
  });

  it('does not carry a confirmed submission over to a newer reply', async () => {
    session.browserRequest.mockResolvedValue(grant(true));
    const s = fixture();
    await submitText();
    await screen.findByText('TronClass 已確認收到');
    expect(list().getByText('已繳交')).toBeTruthy();
    s.rerender({ ...result, requestId: '22222222-2222-4222-8222-222222222222' });
    expect(await screen.findByText('連接或權限已更新，請重新查詢以使用目前的設定。')).toBeTruthy();
    expect(screen.queryByText('已繳交')).toBeNull();
  });
});
