import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useState, type ReactNode } from 'react';
import { personalImportsStorageKey } from '@/lib/personalImports';
import { Assistant, Conversation } from './Assistant';
import { answerAssistantPersonalQuestion } from '@/lib/assistantPersonalReads';
import { invalidateTronClassSnapshot } from '@/lib/tronClassSnapshotContinuity';

const state = vi.hoisted(() => ({ accountId: 'alice', context: 'a'.repeat(43), schoolId: 'pu' }));
vi.mock('./Session', () => ({
  useNuniSession: () => ({
    loading: false,
    error: '',
    pendingLogout: false,
    session: { context: state.context, platformAccountId: state.accountId },
  }),
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({ status: 'ready', schoolId: state.schoolId }),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/lib/assistantPersonalReads', async (original) => ({
  ...(await original<typeof import('@/lib/assistantPersonalReads')>()),
  answerAssistantPersonalQuestion: vi.fn(),
}));

const target = {
  workspaceId: 'cw_one',
  taskId: 'cwa_one',
  kind: 'assignment' as const,
  title: '期末資料模型',
  courseTitle: '資料庫管理',
  dueAt: '2099-11-13T10:00:00Z',
};
const json = (value: object) =>
  new Response(JSON.stringify(value), {
    headers: { 'Content-Type': 'application/json' },
  });
let requests: Record<string, unknown>[];
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
  sessionStorage.clear();
  state.accountId = 'alice';
  state.context = 'a'.repeat(43);
  state.schoolId = 'pu';
  requests = [];
  vi.mocked(answerAssistantPersonalQuestion)
    .mockReset()
    .mockResolvedValue({
      kind: 'personal',
      content: '資料庫管理：期末資料模型尚未繳交。',
      serviceIds: ['classroom'],
      courseworkTargets: [target],
    });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('capability')) return json({ enabled: true, ready: false, version: 2 });
      requests.push(JSON.parse(String(init?.body)));
      return json({
        answer: '已核對作業與課間空堂，請確認準備時間。',
        dataRead: true,
        steps: [{ name: 'get_course_work', status: 'ok', summary: '已讀取' }],
        cards: [],
      });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

async function readTasks() {
  const question = await screen.findByLabelText('問題');
  fireEvent.change(question, { target: { value: '我有哪些未交作業？' } });
  fireEvent.click(screen.getByText('送出'));
  await screen.findByRole('button', { name: '替資料庫管理的期末資料模型安排30分鐘' });
  return question;
}

function InlineAssistant() {
  const [text, setText] = useState('');
  return <Conversation context={state.context} accountId={state.accountId} schoolId={state.schoolId}
    cloudEnabled={false} inlineDraft={{ text, setText }} />;
}

it('keeps a school source link through a location follow-up, without a nuni plan, and retires it when the binding changes', async () => {
  const source = { source: 'tronclass' as const, revision: 'a'.repeat(32),
    courseId: 12, homeworkId: 51, kind: 'assignment' as const, title: '校方期末報告', courseTitle: '資料庫' };
  vi.mocked(answerAssistantPersonalQuestion).mockResolvedValueOnce({ kind: 'personal',
    content: '校方期末報告今天截止。', serviceIds: ['classroom'], sourceCoursework: source,
    courseworkSources: [source], courseworkTargets: [],
    schoolCoursework: { revision: source.revision, grantVersion: 'b'.repeat(32), fetchedAt: new Date().toISOString() },
  });
  render(<InlineAssistant />);
  const send = async (text: string) => {
    fireEvent.change(await screen.findByLabelText('問題'), { target: { value: text } });
    fireEvent.submit(screen.getByRole('form', { name: '傳送問題' }));
  };
  await send('我有哪些未交作業？');
  expect((await screen.findByRole('link', { name: '查看作業 · 校方期末報告' })).getAttribute('href'))
    .toBe(`/tronclass?campus=pu&courseId=12&homeworkId=51&revision=${source.revision}`);
  expect(screen.queryByRole('button', { name: /安排30分鐘/ })).toBeNull();
  await send('那這份要去哪裡交？');
  await screen.findByText(/的「校方期末報告」，就能查看/);
  expect(screen.getAllByRole('link', { name: '查看作業 · 校方期末報告' })).toHaveLength(2);
  expect(fetch).not.toHaveBeenCalled();
  await send('幫這份作業找半小時');
  await screen.findByText('請先查詢未交作業，或從剛才的作業清單選擇一份，再幫你找 30 分鐘的準備空堂。');
  expect(fetch).not.toHaveBeenCalled();
  act(() => invalidateTronClassSnapshot({ kind: 'platform', accountId: state.accountId,
    context: state.context, schoolId: 'pu' }));
  expect(screen.queryByText('校方期末報告今天截止。')).toBeNull();
  expect(screen.queryByRole('link', { name: '查看作業 · 校方期末報告' })).toBeNull();
  await send('幫這份作業找半小時');
  await waitFor(() => expect(screen.getAllByText('請先查詢未交作業，或從剛才的作業清單選擇一份，再幫你找 30 分鐘的準備空堂。')).toHaveLength(2));
  expect(fetch).not.toHaveBeenCalled();
});

it('does not silently choose the only nuni planning target when the prior answer also contained school work', async () => {
  const school = { source: 'tronclass' as const, revision: 'a'.repeat(32),
    courseId: 12, homeworkId: 51, kind: 'assignment' as const, title: '校方期末報告', courseTitle: '校方課程' };
  const nuni = { ...target, workspaceId: 'cw_11111111-1111-4111-8111-111111111111' };
  vi.mocked(answerAssistantPersonalQuestion).mockResolvedValueOnce({ kind: 'personal',
    content: '兩個課程來源各有一份作業。', serviceIds: ['classroom'], courseworkSources: [school, nuni],
    courseworkTargets: [nuni], courseworkSelectionRequired: true, schoolCoursework: { revision: school.revision,
      grantVersion: 'b'.repeat(32), fetchedAt: new Date().toISOString() } });
  render(<InlineAssistant />);
  const send = async (value: string) => {
    fireEvent.change(await screen.findByLabelText('問題'), { target: { value } });
    fireEvent.submit(screen.getByRole('form', { name: '傳送問題' }));
  };
  await send('我有哪些未交作業？');
  await screen.findByText('兩個課程來源各有一份作業。');
  await send('幫這份作業找半小時');
  const choose = await screen.findByText(/要替哪一份安排？/);
  expect(within(choose.closest('article')!).getByRole('button', { name: '替資料庫管理的期末資料模型安排30分鐘' })).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});

it('ignores a delayed school summary after connection invalidation', async () => {
  let finish!: (value: Awaited<ReturnType<typeof answerAssistantPersonalQuestion>>) => void;
  vi.mocked(answerAssistantPersonalQuestion).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  render(<InlineAssistant />);
  fireEvent.change(await screen.findByLabelText('問題'), { target: { value: '我有哪些未交作業？' } });
  fireEvent.submit(screen.getByRole('form', { name: '傳送問題' }));
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  act(() => invalidateTronClassSnapshot({ kind: 'platform', accountId: state.accountId,
    context: state.context, schoolId: 'pu' }));
  await act(async () => finish({ kind: 'personal', content: '舊綁定的私密作業', serviceIds: [] }));
  expect(screen.queryByText('舊綁定的私密作業')).toBeNull();
});

it('retires earlier school links when the next generic read cannot verify its grant or connection', async () => {
  const source = { source: 'tronclass' as const, revision: 'a'.repeat(32),
    courseId: 12, homeworkId: 51, kind: 'assignment' as const, title: '校方期末報告', courseTitle: '資料庫' };
  vi.mocked(answerAssistantPersonalQuestion).mockResolvedValueOnce({ kind: 'personal',
    content: '校方期末報告尚未繳交。', serviceIds: ['classroom'], sourceCoursework: source,
    schoolCoursework: { revision: source.revision, grantVersion: 'b'.repeat(32), fetchedAt: new Date().toISOString() },
  }).mockResolvedValueOnce({ kind: 'personal', content: '學校課程權限尚未確認。', serviceIds: ['classroom'],
    schoolCourseworkUnavailable: true });
  render(<InlineAssistant />);
  const ask = async () => {
    fireEvent.change(await screen.findByLabelText('問題'), { target: { value: '我有哪些未交作業？' } });
    fireEvent.submit(screen.getByRole('form', { name: '傳送問題' }));
  };
  await ask();
  await screen.findByRole('link', { name: '查看作業 · 校方期末報告' });
  await ask();
  await screen.findByText('學校課程權限尚未確認。');
  expect(screen.queryByRole('link', { name: '查看作業 · 校方期末報告' })).toBeNull();
  expect(screen.queryByText('校方期末報告尚未繳交。')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it.each(['standalone', 'inline'])('answers the today priority suggestion in %s without a provider or model consent', async mode => {
  render(mode === 'standalone' ? <Assistant cloudEnabled={false} /> : <InlineAssistant />);
  const suggestion = await screen.findByRole('button', { name: '今天先做什麼？' });
  fireEvent.click(suggestion);
  expect((screen.getByLabelText('問題') as HTMLTextAreaElement).value).toBe('今天先做什麼？');
  expect(answerAssistantPersonalQuestion).not.toHaveBeenCalled();
  fireEvent.submit(screen.getByRole('form', { name: '傳送問題' }));
  await screen.findByRole('button', { name: '替資料庫管理的期末資料模型安排30分鐘' });
  expect(answerAssistantPersonalQuestion).toHaveBeenCalledExactlyOnceWith(
    '今天先做什麼？', { owner: 'platform:alice', schoolId: 'pu' },
    expect.objectContaining({ context: state.context, fallbackOnMissing: false }),
  );
  expect(fetch).not.toHaveBeenCalled();
});

it.each(['assignment', 'quiz'] as const)('opens the original %s from a daily briefing even after its deadline', async kind => {
  const workspaceId = 'cw_11111111-1111-4111-8111-111111111111';
  const taskId = kind === 'quiz' ? 'quiz-one' : 'assignment-one';
  vi.mocked(answerAssistantPersonalQuestion).mockResolvedValueOnce({
    kind: 'personal', content: '這項待辦今天已截止，可查看繳交狀態。', serviceIds: ['classroom'],
    sourceCoursework: { ...target, workspaceId, taskId, kind },
    courseworkTargets: [],
  });
  render(<InlineAssistant />);
  fireEvent.change(await screen.findByLabelText('問題'), { target: { value: '我今天有什麼要注意的？' } });
  fireEvent.submit(screen.getByRole('form', { name: '傳送問題' }));
  const link = await screen.findByRole('link', { name: /前往這份/ });
  expect(link.getAttribute('href')).toBe(`/classroom/course/${workspaceId}?schoolId=pu#${kind}-${taskId}`);
  expect(screen.queryByRole('button', { name: /安排30分鐘/ })).toBeNull();
  const followup = kind === 'quiz' ? '這份測驗哪裡作答？' : '那這份要去哪裡交？';
  fireEvent.change(screen.getByLabelText('問題'), { target: { value: followup } });
  fireEvent.submit(screen.getByRole('form', { name: '傳送問題' }));
  const reply = await screen.findByText(/的「期末資料模型」，就能查看/);
  expect(within(reply.closest('article')!).getByRole('link').getAttribute('href')).toBe(link.getAttribute('href'));
  expect(answerAssistantPersonalQuestion).toHaveBeenCalledTimes(1);
  expect(fetch).not.toHaveBeenCalled();
});

it('keeps the same future task when a student asks where to submit and then asks for a study slot', async () => {
  const source = { ...target, workspaceId: 'cw_11111111-1111-4111-8111-111111111111' };
  vi.mocked(answerAssistantPersonalQuestion).mockResolvedValueOnce({
    kind: 'personal', content: '明天截止。', serviceIds: ['classroom'], sourceCoursework: source,
    courseworkTargets: [source],
  });
  render(<Assistant />);
  const field = await readTasks();
  const send = (value: string) => {
    fireEvent.change(field, { target: { value } });
    fireEvent.submit(screen.getByRole('form', { name: '傳送問題' }));
  };
  send('那這份哪裡交？');
  await screen.findByText(/的「期末資料模型」，就能查看/);
  send('幫這份作業找 30 分鐘');
  await screen.findByText('已核對作業與課間空堂，請確認準備時間。');
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({ consent: false, history: [], studyTarget: {
    workspaceId: source.workspaceId, taskId: source.taskId, kind: 'assignment',
  } });
});

it('does not pick one of several work items from the previous answer for a location follow-up', async () => {
  vi.mocked(answerAssistantPersonalQuestion).mockResolvedValueOnce({
    kind: 'personal', content: '這門課有兩份同名作業。', serviceIds: ['classroom'],
    courseworkTargets: [target],
  });
  render(<InlineAssistant />);
  const field = await screen.findByLabelText('問題');
  fireEvent.change(field, { target: { value: '我有哪些未交作業？' } });
  fireEvent.submit(screen.getByRole('form', { name: '傳送問題' }));
  await screen.findByText('這門課有兩份同名作業。');
  fireEvent.change(field, { target: { value: '這份作業在哪裡繳？' } });
  fireEvent.submit(screen.getByRole('form', { name: '傳送問題' }));
  const reply = await screen.findByText(/我還不能確定是哪一份/);
  expect(within(reply.closest('article')!).queryByRole('link', { name: /前往這份/ })).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it('continues a verified task without a provider, model consent, or erasing the current draft', async () => {
  render(<Assistant />);
  const question = await readTasks();
  fireEvent.change(question, { target: { value: '下一個還沒送出的問題' } });
  fireEvent.click(screen.getByRole('button', { name: '替資料庫管理的期末資料模型安排30分鐘' }));
  await screen.findByText('已核對作業與課間空堂，請確認準備時間。');
  expect((question as HTMLTextAreaElement).value).toBe('下一個還沒送出的問題');
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    schoolId: 'pu',
    consent: false,
    history: [],
    studyTarget: { workspaceId: 'cw_one', taskId: 'cwa_one', kind: 'assignment' },
  });
  expect(JSON.stringify(requests[0])).not.toContain('2099-11-13');
});

it('understands the slide follow-up and preserves its Taiwan date', async () => {
  render(<Assistant />);
  const question = await readTasks();
  fireEvent.change(question, { target: { value: '幫這份作業，今天找 30 分鐘空堂。' } });
  fireEvent.click(screen.getByText('送出'));
  await screen.findByText('已核對作業與課間空堂，請確認準備時間。');
  expect(requests).toHaveLength(1);
  const today = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  expect(requests[0].studyTarget).toEqual({
    workspaceId: 'cw_one',
    taskId: 'cwa_one',
    kind: 'assignment',
    date: today,
  });
  const groups = screen.getAllByRole('group', { name: '安排作業準備時間' });
  fireEvent.click(
    within(groups.at(-1)!).getByRole('button', { name: '替資料庫管理的期末資料模型安排30分鐘' }),
  );
  await waitFor(() => expect(requests).toHaveLength(2));
  expect(requests[1].studyTarget).toEqual(requests[0].studyTarget);
});

it('asks for an exact selection when same-named tasks are in different courses', async () => {
  vi.mocked(answerAssistantPersonalQuestion).mockResolvedValue({
    kind: 'personal',
    content: '找到兩份待交作業。',
    serviceIds: ['classroom'],
    courseworkTargets: [
      target,
      { ...target, workspaceId: 'cw_two', taskId: 'cwa_two', courseTitle: '資訊安全' },
    ],
  });
  render(<Assistant />);
  const question = await readTasks();
  fireEvent.change(question, { target: { value: '幫這份作業明天找半小時' } });
  fireEvent.click(screen.getByText('送出'));
  await screen.findByText(
    '要替哪一份安排？請選下方作業或測驗，我會重新核對來源與時段，再列出確認內容。',
  );
  expect(requests).toHaveLength(0);
  const groups = screen.getAllByRole('group', { name: '安排作業準備時間' });
  fireEvent.click(
    within(groups.at(-1)!).getByRole('button', { name: '替資訊安全的期末資料模型安排30分鐘' }),
  );
  await screen.findByText('已核對作業與課間空堂，請確認準備時間。');
  const tomorrow = new Date(Date.now() + 32 * 60 * 60 * 1000).toISOString().slice(0, 10);
  expect(requests[0].studyTarget).toEqual({
    workspaceId: 'cw_two',
    taskId: 'cwa_two',
    kind: 'assignment',
    date: tomorrow,
  });
});

it('does not carry a private task through an unrelated reply or a new account', async () => {
  const view = render(<Assistant />);
  const question = await readTasks();
  fireEvent.change(question, { target: { value: '開啟圖書館' } });
  fireEvent.click(screen.getByText('送出'));
  fireEvent.change(question, { target: { value: '幫這份作業找半小時' } });
  fireEvent.click(screen.getByText('送出'));
  await screen.findByText(
    '請先查詢未交作業，或從剛才的作業清單選擇一份，再幫你找 30 分鐘的準備空堂。',
  );
  expect(requests).toHaveLength(0);
  state.accountId = 'bob';
  state.context = 'b'.repeat(43);
  view.rerender(<Assistant />);
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: '替資料庫管理的期末資料模型安排30分鐘' }),
    ).toBeNull(),
  );
  const newQuestion = await screen.findByLabelText('問題');
  fireEvent.change(newQuestion, { target: { value: '幫這份作業找半小時' } });
  fireEvent.click(screen.getByText('送出'));
  await screen.findByText(
    '請先查詢未交作業，或從剛才的作業清單選擇一份，再幫你找 30 分鐘的準備空堂。',
  );
  expect(requests).toHaveLength(0);
});


it.each([
  ['幫我查我的學分', /這次查看的是此帳號在這個瀏覽器保存的個人匯入紀錄/],
  ['我還差幾學分才能畢業？', /不能用此瀏覽器的匯入學分判定/],
] as const)('answers %s from the real composer without provider or consent', async (value, expected) => {
  render(<InlineAssistant />);
  const field = await screen.findByLabelText('問題');
  fireEvent.change(field, { target: { value } });
  const send = within(screen.getByRole('form', { name: '傳送問題' })).getByRole('button', { name: '送出' });
  expect((send as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(send);
  await screen.findByText(expected);
  expect(fetch).not.toHaveBeenCalled();
  expect(answerAssistantPersonalQuestion).not.toHaveBeenCalled();
});


it.each([true, false])('handles the exhibit question on the web inline assistant with timetable saved=%s', async saved => {
  vi.setSystemTime(new Date('2026-11-12T03:00:00Z'));
  try {
    if (saved) localStorage.setItem(personalImportsStorageKey({ owner: 'platform:alice', schoolId: 'pu' }),
      JSON.stringify({ version: 1, records: [{
        id: 'expo-gap-class', kind: 'timetable', title: '資料庫管理', schoolId: 'pu',
        academicYear: '115', semester: '1', dayOfWeek: 4, startTime: '13:10', endTime: '15:00',
        importedAt: '2026-11-12T03:00:00Z', batchId: 'expo-gap', source: { type: 'paste', line: 1, rawText: '資料庫管理 13:10–15:00' },
      }] }));
    render(<InlineAssistant />);
    fireEvent.change(await screen.findByLabelText('問題'), { target: { value:
      '請看我的課表，找出下一節課開始前的空檔，告訴我有多久、可以拿來做什麼。' } });
    const send = within(screen.getByRole('form', { name: '傳送問題' })).getByRole('button', { name: '送出' });
    expect((send as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(send);
    await screen.findByText(saved ? /資料庫管理[\s\S]*130 分鐘/ : /還沒讀到這個帳號在此瀏覽器保存的課表/);
    expect(fetch).not.toHaveBeenCalled();
    expect(answerAssistantPersonalQuestion).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
