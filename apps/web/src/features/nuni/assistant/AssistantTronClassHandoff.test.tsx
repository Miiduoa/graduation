import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readTronClassDraftHandoff, discardTronClassDraftHandoff } from '@/lib/tronClassDraftHandoff';
import type { TronClassAgentClient } from '@/lib/tronClassAgentClient';
import type { TronClassAgentReply } from '@/lib/tronClassAgentTypes';
import type { TronClassPreparation } from '@/lib/tronClassIntegrationTypes';
import { AssistantTronClassResult } from './AssistantTronClassResult';

const navigation = vi.hoisted(() => ({ push: vi.fn(), pathname: '/assistant', search: '' }));
vi.mock('next/navigation', () => ({ useRouter: () => navigation, usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(navigation.search) }));
const owner = 'platform:handoff-student';
const context = 'a'.repeat(43);
const revision = 'b'.repeat(32);
const homework = { id: 51, courseId: 12, courseName: '資訊管理', title: '期中報告', deadline: null,
  deadlineLabel: '未提供截止時間', submitted: false, description: '完成指定報告',
  href: 'https://tronclass.pu.edu.tw/course/12/learning-activity#/51' };
const preparation: TronClassPreparation = { source: 'tronclass', schoolId: 'pu', courseId: 12, homeworkId: 51,
  revision, title: homework.title, description: homework.description, deadline: null, canSubmit: false,
  blockedReason: '目前僅開放作業準備。', maxFiles: 4, maxFileBytes: 10 * 1024 * 1024,
  allowedContentTypes: [], receipt: null };
const result: TronClassAgentReply = { source: 'tronclass', requestId: '11111111-1111-4111-8111-111111111111',
  intent: 'prepare', revision, grantVersion: 'c'.repeat(32), fetchedAt: '2026-11-30T02:00:00Z',
  answer: '已開啟作業準備區。', selection: null, preparation,
  snapshot: { revision, fetchedAt: '2026-11-30T02:00:00Z', homework: [homework],
    courses: [{ id: 12, name: '資訊管理', code: '', teachers: [], semester: '', status: 'ongoing', courseRole: 'student',
      studentAuthorized: true, href: 'https://tronclass.pu.edu.tw/course/12' }],
    announcements: [], materials: [], errors: [], partial: false },
  actions: [{ kind: 'prepare_homework', id: 'homework:12:51', courseId: 12, homeworkId: 51,
    title: homework.title, revision }],
  capabilities: { readCourseData: true, downloadMaterials: false, prepareHomework: true,
    submitHomework: false, limitations: [] }, steps: [] };
const scope = { owner, context, campus: 'pu' as const, revision, courseId: 12, homeworkId: 51 };

beforeEach(() => { navigation.push.mockReset(); navigation.pathname = '/assistant'; navigation.search = ''; sessionStorage.clear(); });
afterEach(() => {
  for (const [href] of navigation.push.mock.calls) {
    const id = new URL(String(href), 'https://nuni.test').searchParams.get('draftHandoff');
    if (id) discardTronClassDraftHandoff(id);
  }
  vi.restoreAllMocks();
});

function fixture() {
  const prepare = vi.fn(async () => preparation);
  const props = { data: { result }, question: '幫我準備作業',
    client: { prepare } as unknown as TronClassAgentClient, owner, context, pending: false,
    onAsk: vi.fn(), onGrantRead: vi.fn(), onAuthorityChanged: vi.fn() };
  return { props, prepare, view: render(<AssistantTronClassResult {...props} />) };
}
async function writeDraft() {
  const answer = await screen.findByRole('textbox', { name: '作業內容' });
  fireEvent.change(answer, { target: { value: '私人草稿 <只留在分頁>' } });
  const file = new File(['private PDF bytes'], '私人期中報告.pdf', { type: 'application/pdf' });
  fireEvent.change(screen.getByLabelText('作業附件'), { target: { files: [file] } });
  const next = screen.getByRole('button', { name: '帶著草稿繼續處理' });
  await waitFor(() => expect((next as HTMLButtonElement).disabled).toBe(false));
  return { file, next, answer };
}

describe('Agent preparation hands off local work without school write authority', () => {
  it('keeps the original File and text behind an opaque scoped ID on explicit same-tab navigation', async () => {
    const f = fixture();
    const { file, next } = await writeDraft();
    expect(screen.getByText((_, node) => node?.tagName === 'LI' && node.textContent === '助理代送作業：尚未開放，目前只會準備草稿')).toBeTruthy();
    expect(screen.queryByText('正式送出作業：尚未開放')).toBeNull();
    expect(navigation.push).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: '繼續處理 期中報告' })).toBeNull();
    expect(screen.queryByRole('button', { name: '準備 期中報告' })).toBeNull();
    fireEvent.click(next);
    expect(navigation.push).toHaveBeenCalledOnce();
    const href = String(navigation.push.mock.calls[0][0]);
    const url = new URL(href, 'https://nuni.test');
    expect(url.pathname).toBe('/tronclass');
    expect([...url.searchParams.keys()]).toEqual(['campus', 'courseId', 'homeworkId', 'revision', 'draftHandoff']);
    expect(url.searchParams.get('campus')).toBe('pu');
    expect(url.searchParams.get('courseId')).toBe('12');
    expect(url.searchParams.get('homeworkId')).toBe('51');
    expect(url.searchParams.get('revision')).toBe(revision);
    expect(decodeURIComponent(href)).not.toMatch(/私人|pdf|草稿|content|files|context|owner/);
    const draft = readTronClassDraftHandoff(url.searchParams.get('draftHandoff')!, scope)!;
    expect(draft.content).toBe('私人草稿 <只留在分頁>');
    expect(draft.files).toEqual([file]);
    expect(draft.files[0]).toBe(file);
    expect(Object.keys(draft).sort()).toEqual(['content', 'courseId', 'files', 'homeworkId']);
    expect(f.prepare).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: '確認繳交' })).toBeNull();
  });

  it('discards only a failed navigation handoff and retains the editable text and attachment', async () => {
    fixture();
    const { file, next, answer } = await writeDraft();
    navigation.push.mockImplementationOnce(() => { throw new Error('navigation failed'); });
    fireEvent.click(next);
    expect(screen.getByText('目前無法帶入草稿，文字與附件仍保留。請再試一次。')).toBeTruthy();
    expect((answer as HTMLTextAreaElement).value).toBe('私人草稿 <只留在分頁>');
    expect(screen.getByText(file.name)).toBeTruthy();
    const failedId = new URL(navigation.push.mock.calls[0][0], 'https://nuni.test').searchParams.get('draftHandoff')!;
    expect(readTronClassDraftHandoff(failedId, scope)).toBeNull();
    fireEvent.click(next);
    const id = new URL(navigation.push.mock.calls[1][0], 'https://nuni.test').searchParams.get('draftHandoff')!;
    expect(id).not.toBe(failedId);
    expect(readTronClassDraftHandoff(id, scope)?.files[0]).toBe(file);
  });

  it('creates one handoff while navigation is pending and does not overwrite its captured draft', async () => {
    const f = fixture();
    const { next, answer, file } = await writeDraft();
    fireEvent.click(next);
    fireEvent.click(next);
    expect(navigation.push).toHaveBeenCalledOnce();
    expect((next as HTMLButtonElement).disabled).toBe(true);
    expect((answer as HTMLTextAreaElement).disabled).toBe(true);
    expect((screen.getByLabelText('作業附件') as HTMLInputElement).disabled).toBe(true);
    const url = new URL(navigation.push.mock.calls[0][0], 'https://nuni.test');
    const id = url.searchParams.get('draftHandoff')!;
    expect(readTronClassDraftHandoff(id, scope)?.files[0]).toBe(file);
    navigation.pathname = url.pathname;
    navigation.search = url.searchParams.toString();
    f.view.rerender(<AssistantTronClassResult {...f.props} />);
    expect((answer as HTMLTextAreaElement).disabled).toBe(false);
    fireEvent.change(answer, { target: { value: '後來編輯的不同內容' } });
    expect(readTronClassDraftHandoff(id, scope)?.content).toBe('私人草稿 <只留在分頁>');
  });

  it('retries an unfinished route with the same handoff and unlocks retained content when it expires', async () => {
    fixture();
    const { next, answer, file } = await writeDraft();
    fireEvent.click(next);
    const href = String(navigation.push.mock.calls[0][0]);
    const id = new URL(href, 'https://nuni.test').searchParams.get('draftHandoff')!;
    fireEvent.click(screen.getByRole('button', { name: '重新開啟這份草稿' }));
    expect(navigation.push.mock.calls.map(([value]) => value)).toEqual([href, href]);
    expect(readTronClassDraftHandoff(id, scope)?.files[0]).toBe(file);
    navigation.push.mockImplementationOnce(() => { throw new Error('route unavailable'); });
    fireEvent.click(screen.getByRole('button', { name: '重新開啟這份草稿' }));
    expect(screen.getByText('頁面尚未開啟，文字與附件仍保留。請重新開啟這份草稿。')).toBeTruthy();
    expect(readTronClassDraftHandoff(id, scope)?.content).toBe('私人草稿 <只留在分頁>');
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 10 * 60_000);
    fireEvent.click(screen.getByRole('button', { name: '重新開啟這份草稿' }));
    expect(screen.getByText('這份草稿交接已失效，文字與附件仍保留。請再按一次帶著草稿繼續處理。')).toBeTruthy();
    expect((answer as HTMLTextAreaElement).disabled).toBe(false);
    expect((answer as HTMLTextAreaElement).value).toBe('私人草稿 <只留在分頁>');
    expect(screen.getByText(file.name)).toBeTruthy();
    expect((next as HTMLButtonElement).disabled).toBe(false);
    expect(navigation.push).toHaveBeenCalledTimes(3);
  });

  it.each(['owner', 'context', 'revision', 'inactive'] as const)('retires preparation on %s change and cannot create a handoff', async reason => {
    const f = fixture();
    await writeDraft();
    const changed = { ...f.props,
      ...(reason === 'owner' ? { owner: 'platform:another-student' } : {}),
      ...(reason === 'context' ? { context: 'z'.repeat(43) } : {}),
      data: { result: reason === 'revision' ? { ...result, revision: 'd'.repeat(32) } : result,
        ...(reason === 'inactive' ? { inactive: true } : {}) } };
    f.view.rerender(<AssistantTronClassResult {...changed} />);
    expect(screen.queryByRole('button', { name: '帶著草稿繼續處理' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: '作業內容' })).toBeNull();
    expect(navigation.push).not.toHaveBeenCalled();
    if (reason !== 'inactive') {
      f.view.rerender(<AssistantTronClassResult {...f.props} />);
      expect(screen.queryByRole('button', { name: '帶著草稿繼續處理' })).toBeNull();
    }
  });

  it('blocks handoff during a pending Agent request and preserves the draft for later continuation', async () => {
    const f = fixture();
    const { next, answer } = await writeDraft();
    f.view.rerender(<AssistantTronClassResult {...f.props} pending />);
    expect((next as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(next);
    expect(navigation.push).not.toHaveBeenCalled();
    f.view.rerender(<AssistantTronClassResult {...f.props} />);
    expect((answer as HTMLTextAreaElement).value).toBe('私人草稿 <只留在分頁>');
    fireEvent.click(next);
    expect(navigation.push).toHaveBeenCalledOnce();
  });
});
