import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTronClassAgentClient } from '@/lib/tronClassAgentClient';
import type { TronClassAgentReply } from '@/lib/tronClassAgentTypes';
import type { TronClassPreparation } from '@/lib/tronClassIntegrationTypes';
import { discardTronClassDraftHandoff, readTronClassDraftHandoff } from '@/lib/tronClassDraftHandoff';
import { parseTronClassWorkLanding } from '@/lib/tronClassWorkLanding';
import { AssistantTronClassResult } from './AssistantTronClassResult';

const route = vi.hoisted(() => ({ push: vi.fn(), pathname: '/ai-assistant', search: new URLSearchParams() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: route.push }),
  usePathname: () => route.pathname, useSearchParams: () => route.search }));

const revision = 'a'.repeat(32);
const scope = { owner: 'platform:alice', context: 'c'.repeat(43), campus: 'pu' as const, revision, courseId: 12, homeworkId: 51 };
const course = { id: 12, name: '資料庫管理', code: 'DB101', teachers: [], semester: '115-1', status: 'ongoing', courseRole: 'student' as const, studentAuthorized: true, href: 'https://tronclass.pu.edu.tw/course/12' };
const homework = { id: 51, courseId: 12, courseName: course.name, title: '期末報告', deadline: null,
  deadlineLabel: '', submitted: false, description: '', href: 'https://tronclass.pu.edu.tw/course/12/learning-activity#/51' };
const preparation: TronClassPreparation = { source: 'tronclass', schoolId: 'pu', courseId: 12, homeworkId: 51,
  revision, title: homework.title, description: '', deadline: null, canSubmit: false, blockedReason: null,
  rules: { status: 'confirmed', allowsText: true, allowsAttachments: true, maxTotalBytes: 20 * 1024 * 1024 }, maxFiles: 4, maxFileBytes: 10 * 1024 * 1024, allowedContentTypes: [], receipt: null };
const result: TronClassAgentReply = {
  source: 'tronclass', requestId: '11111111-1111-4111-8111-111111111111', intent: 'prepare', revision,
  grantVersion: 'b'.repeat(32), fetchedAt: '2026-12-12T01:00:00.000Z', answer: '作業準備', selection: null,
  snapshot: { revision, fetchedAt: '2026-12-12T01:00:00.000Z', courses: [course], homework: [homework], announcements: [], materials: [], errors: [], partial: false },
  preparation, actions: [], capabilities: { readCourseData: true, downloadMaterials: false, prepareHomework: true, submitHomework: false, limitations: [] },
  steps: [],
};
function fixture() {
  const calls: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    const input = JSON.parse(String(init?.body)); calls.push(input);
    if (input.action !== 'prepare') throw Error('Unexpected write/action: ' + input.action);
    return Response.json(preparation);
  }));
  const props = { data: { result }, question: '把整理好的報告帶到這份作業。',
    client: createTronClassAgentClient({ kind: 'platform', context: scope.context }), owner: scope.owner,
    context: scope.context, pending: false, onAsk: vi.fn(), onGrantRead: vi.fn(), onAuthorityChanged: vi.fn() };
  return { props, calls, view: render(<AssistantTronClassResult {...props} />) };
}
async function edit() {
  await waitFor(() => expect(screen.queryByText('正在確認繳交條件與既有紀錄…')).toBeNull());
  fireEvent.change(screen.getByLabelText('作業內容'), { target: { value: '已整理的報告文字' } });
  const file = new File(['private report'], 'report.pdf', { type: 'application/pdf' });
  fireEvent.change(screen.getByLabelText('作業附件'), { target: { files: [file] } });
  return file;
}
function handoffFromPush() {
  const href = route.push.mock.calls.at(-1)?.[0] as string;
  return parseTronClassWorkLanding(new URL(href, 'https://nuni.tw').searchParams)!;
}
beforeEach(() => {
  route.push.mockReset(); route.pathname = '/ai-assistant'; route.search = new URLSearchParams();
  localStorage.clear(); sessionStorage.clear();
});
afterEach(() => {
  for (const [href] of route.push.mock.calls) {
    const id = parseTronClassWorkLanding(new URL(href as string, 'https://nuni.tw').searchParams)?.draftHandoff;
    if (id) discardTronClassDraftHandoff(id);
  }
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it.each(['editing', 'preview'])('hands off the same text/File handles from %s without granting or attempting submission', async phase => {
  const api = fixture(), file = await edit();
  expect(screen.getByRole('heading', { name: '助理 · 準備作業' })).toBeTruthy();
  if (phase === 'preview') {
    fireEvent.click(screen.getByRole('button', { name: '預覽繳交內容' }));
    expect(screen.getByRole('heading', { name: '預覽作業草稿' })).toBeTruthy();
    expect(screen.getByText('已整理的報告文字')).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
  }
  fireEvent.click(screen.getByRole('button', { name: '帶著草稿繼續處理' }));
  fireEvent.click(screen.getByRole('button', { name: '帶著草稿繼續處理' }));
  expect(route.push).toHaveBeenCalledOnce();
  const handoff = handoffFromPush();
  expect(readTronClassDraftHandoff(handoff.draftHandoff!, scope)).toEqual({ courseId: 12, homeworkId: 51,
    content: '已整理的報告文字', files: [file] });
  expect(readTronClassDraftHandoff(handoff.draftHandoff!, scope)?.files[0]).toBe(file);
  expect(api.calls).toEqual([{ action: 'prepare', courseId: 12, homeworkId: 51, revision }]);
  expect(screen.queryByRole('button', { name: '確認繳交' })).toBeNull();
  expect(screen.queryByRole('link', { name: '開啟站內作業（另開分頁）' })).toBeNull();
  if (phase === 'editing') {
    expect(screen.getByLabelText('作業內容')).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: '移除 report.pdf' })).toHaveProperty('disabled', true);
  }
});

it('keeps editor and preview on one draft, and removes the real attachment before handoff', async () => {
  fixture(); await edit();
  fireEvent.click(screen.getByRole('button', { name: '預覽繳交內容' }));
  fireEvent.click(screen.getByRole('button', { name: '返回修改草稿' }));
  expect(screen.getByLabelText<HTMLTextAreaElement>('作業內容').value).toBe('已整理的報告文字');
  fireEvent.click(screen.getByRole('button', { name: '移除 report.pdf' }));
  expect(screen.queryByText('report.pdf')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '帶著草稿繼續處理' }));
  expect(readTronClassDraftHandoff(handoffFromPush().draftHandoff!, scope)?.files).toEqual([]);
});

it.each(['owner', 'context', 'revision', 'inactive', 'role', 'request'])('retires the source synchronously when %s changes', async change => {
  const api = fixture(); await edit();
  fireEvent.click(screen.getByRole('button', { name: '帶著草稿繼續處理' }));
  const id = handoffFromPush().draftHandoff!;
  const props = change === 'owner' ? { ...api.props, owner: 'platform:bob' }
    : change === 'context' ? { ...api.props, context: 'd'.repeat(43) }
      : change === 'revision' ? { ...api.props, data: { result: { ...result, revision: 'f'.repeat(32) } } }
        : change === 'request' ? { ...api.props, data: { result: { ...result, requestId: '22222222-2222-4222-8222-222222222222' } } }
          : change === 'role' ? { ...api.props, data: { result: { ...result, snapshot: {
            ...result.snapshot!, courses: [{ ...course, courseRole: 'teacher' as const }],
          } } } }
            : { ...api.props, data: { result, inactive: true } };
  api.view.rerender(<AssistantTronClassResult {...props} />);
  expect(screen.queryByLabelText('作業內容')).toBeNull();
  expect(readTronClassDraftHandoff(id, scope)).toBeNull();
  api.view.rerender(<AssistantTronClassResult {...api.props} />);
  expect(screen.queryByLabelText('作業內容')).toBeNull();
});

it('preserves editable content after navigation fails and retires its failed handoff', async () => {
  fixture(); await edit(); route.push.mockImplementationOnce(() => { throw Error('頁面開啟失敗。'); });
  fireEvent.click(screen.getByRole('button', { name: '帶著草稿繼續處理' }));
  expect(screen.getByRole('alert').textContent).toBe('目前無法帶入草稿，文字與附件仍保留。請再試一次。');
  expect(readTronClassDraftHandoff(handoffFromPush().draftHandoff!, scope)).toBeNull();
  expect(screen.getByLabelText<HTMLTextAreaElement>('作業內容').value).toBe('已整理的報告文字');
  expect(screen.getByLabelText('作業內容')).toHaveProperty('disabled', false);
  expect(screen.getByText('report.pdf')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '帶著草稿繼續處理' }));
  expect(readTronClassDraftHandoff(handoffFromPush().draftHandoff!, scope)).not.toBeNull();
});

it('allows a fresh handoff after the pending navigation expires without losing local edits', async () => {
  fixture(); await edit(); fireEvent.click(screen.getByRole('button', { name: '帶著草稿繼續處理' }));
  const now = Date.now(); vi.spyOn(Date, 'now').mockReturnValue(now + 10 * 60_000);
  fireEvent.click(screen.getByRole('button', { name: '重新開啟這份草稿' }));
  expect(screen.getByLabelText('作業內容')).toHaveProperty('disabled', false);
  expect(screen.getByLabelText<HTMLTextAreaElement>('作業內容').value).toBe('已整理的報告文字');
  expect(screen.getByText('report.pdf')).toBeTruthy();
});

it('closes preparation back to the conversation without creating a handoff or submitting', async () => {
  const api = fixture(); await edit();
  fireEvent.click(screen.getByRole('button', { name: '關閉作業準備' }));
  expect(screen.queryByLabelText('作業內容')).toBeNull();
  expect(route.push).not.toHaveBeenCalled();
  expect(api.calls).toHaveLength(1);
});

it('restores the same preparation after Back remounts it from the conflict page, with fresh prepare and original File handles', async () => {
  const api = fixture(), file = await edit();
  fireEvent.click(screen.getByRole('button', { name: '帶著草稿繼續處理' }));
  const id = handoffFromPush().draftHandoff!;
  api.view.unmount();
  render(<AssistantTronClassResult {...api.props} />);
  await waitFor(() => expect(screen.getByLabelText<HTMLTextAreaElement>('作業內容').value).toBe('已整理的報告文字'));
  expect(screen.getByText('report.pdf')).toBeTruthy();
  expect(readTronClassDraftHandoff(id, scope)?.files[0]).toBe(file);
  expect(api.calls).toHaveLength(2);
  expect(api.calls.every(call => call.action === 'prepare')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '預覽繳交內容' }));
  fireEvent.click(screen.getByRole('button', { name: '帶著草稿繼續處理' }));
  expect(readTronClassDraftHandoff(id, scope)).toBeNull();
  expect(readTronClassDraftHandoff(handoffFromPush().draftHandoff!, scope)?.files[0]).toBe(file);
});

it('keeps the handoff for the destination when its own course read retires the card after the route leaves', async () => {
  const api = fixture(), file = await edit();
  fireEvent.click(screen.getByRole('button', { name: '帶著草稿繼續處理' }));
  const handoff = handoffFromPush();
  route.pathname = '/tronclass';
  route.search = new URLSearchParams(new URL(route.push.mock.calls.at(-1)![0] as string, 'https://nuni.tw').search);
  api.view.rerender(<AssistantTronClassResult {...api.props} />);
  api.view.rerender(<AssistantTronClassResult {...api.props} data={{ result, inactive: true }} />);
  expect(screen.queryByLabelText('作業內容')).toBeNull();
  expect(readTronClassDraftHandoff(handoff.draftHandoff!, scope)).toEqual({ courseId: 12, homeworkId: 51,
    content: '已整理的報告文字', files: [file] });
  expect(readTronClassDraftHandoff(handoff.draftHandoff!, { ...scope, owner: 'platform:bob' })).toBeNull();
  expect(readTronClassDraftHandoff(handoff.draftHandoff!, scope)).toBeNull();
});

it('still discards the handoff after the route leaves when the identity changes', async () => {
  const api = fixture(); await edit();
  fireEvent.click(screen.getByRole('button', { name: '帶著草稿繼續處理' }));
  const id = handoffFromPush().draftHandoff!;
  route.pathname = '/tronclass';
  api.view.rerender(<AssistantTronClassResult {...api.props} />);
  api.view.rerender(<AssistantTronClassResult {...api.props} owner="platform:bob" />);
  expect(readTronClassDraftHandoff(id, scope)).toBeNull();
});

it('discards a handoff abandoned on the source page when the card retires there', async () => {
  const api = fixture(); await edit();
  fireEvent.click(screen.getByRole('button', { name: '帶著草稿繼續處理' }));
  const id = handoffFromPush().draftHandoff!;
  api.view.rerender(<AssistantTronClassResult {...api.props} data={{ result, inactive: true }} />);
  expect(screen.queryByLabelText('作業內容')).toBeNull();
  expect(readTronClassDraftHandoff(id, scope)).toBeNull();
});
