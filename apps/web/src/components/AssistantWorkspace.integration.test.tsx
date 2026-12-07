import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { resetGuideSession } from '@/features/guide/session';
import { AssistantEnabledProvider } from './AssistantEnabledProvider';
import { AssistantWorkspaceProvider } from './AssistantWorkspaceProvider';
import { AppHeader } from './AppHeader';
import { TodayAssistantDisclosure, type TodayAssistantHandle } from './TodayCampusEntry';
import { ExploreExperiences } from './ExploreExperiences';
import { AssistantWorkspacePage } from './AssistantWorkspacePage';
import LegacyAssistant from '@/app/ai-assistant/LegacyAssistant';
import { TodayAgent } from '@/features/nuni/TodayAgent';
import { createAssistantCalendarReceipt } from '@campus/shared/src/assistantExecution';
import type { V2Card } from '@/features/nuni/assistant/types';
import type { HomeTask } from '@/lib/homeOverview';

const state = vi.hoisted(() => ({
  account: 'alpha',
  context: 'a'.repeat(43) as string | null,
  school: 'pu',
  pathname: '/',
  search: 'campus=pu',
  pendingLogout: false,
  nuniLoading: false,
  campusLoading: false,
  campusError: false,
  schoolUid: null as string | null,
  retryCatalog: vi.fn(),
  selectSchool: vi.fn(),
}));
vi.mock('@/lib/useAssistantWorkContexts', () => import('@/test/assistantWorkContexts'));
vi.mock('./AuthGuard', () => ({ useAuth: () => ({ user: state.schoolUid ? { uid: state.schoolUid } : null, loading: false, error: null }) }));
vi.mock('./SchoolSelector', () => ({ SchoolSelector: ({ compact = false }: { compact?: boolean }) =>
  compact ? null : <button type="button">選擇校園</button> }));
vi.mock('./CampusServiceMenu', () => ({ CampusServiceMenu: () => null }));
vi.mock('@/features/nuni/Session', () => {
  const session = () => ({
    session: state.context ? { context: state.context, platformAccountId: state.account } : null,
    loading: state.nuniLoading,
    error: null,
    pendingLogout: state.pendingLogout,
  });
  return { useNuniSession: session, useOptionalNuniSession: session };
});
vi.mock('./SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => ({
    selectedSchool:
      state.school && !state.campusLoading
        ? { id: state.school, name: state.school === 'pu' ? '靜宜大學' : '中興大學' }
        : null,
    selectedSchoolId: state.campusLoading ? null : state.school || null,
    catalogStatus: state.campusError ? 'error' : 'ready',
    loading: state.campusLoading,
    onRetryCatalog: state.retryCatalog,
    schools: [{ id: 'pu', name: '靜宜大學', status: 'open' }],
    selectSchool: state.selectSchool,
  }),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => state.pathname,
  useSearchParams: () => new URLSearchParams(state.search),
}));
vi.mock('@/lib/functionsUrl', async (original) => ({
  ...(await original<typeof import('@/lib/functionsUrl')>()),
  areFunctionsConfigured: () => true,
}));

const fetcher = vi.fn();
const originalLockDescriptor = Object.getOwnPropertyDescriptor(navigator, 'locks');
// Compile the lazy assistant modules before timing their user interactions.
beforeAll(async () => {
  await import('@/features/nuni/Assistant');
  await import('@/features/guide/GuideConversation');
}, 15000);
function Fixture() {
  const entry = useRef<TodayAssistantHandle>(null);
  return (
    <AssistantEnabledProvider enabled>
      <AssistantWorkspaceProvider>
        <AppHeader />
        <label>
          頁面筆記
          <input />
        </label>
        {state.pathname === '/' ? (
          <TodayAssistantDisclosure ref={entry} onOpenChange={() => {}} />
        ) : state.pathname === '/explore' ? <ExploreExperiences /> : state.pathname === '/ai-assistant' ? (
          <AssistantWorkspacePage><div data-testid="scoped-assistant"><LegacyAssistant /></div></AssistantWorkspacePage>
        ) : (
          <h1>課程工作區</h1>
        )}
      </AssistantWorkspaceProvider>
    </AssistantEnabledProvider>
  );
}
function askRequests() {
  return fetcher.mock.calls.filter(([url]) => url === '/api/nuni/assistant/ask');
}
async function openQuestion(text: string) {
  fireEvent.change(screen.getByLabelText('想完成的事'), { target: { value: text } });
  fireEvent.submit(screen.getByRole('form', { name: '開始校園任務' }));
  const panel = await screen.findByRole('region', { name: '校園助理' });
  await within(panel).findByRole('textbox', { name: '問題' }, { timeout: 5000 });
  return panel;
}
beforeEach(() => {
  Object.assign(state, {
    account: 'alpha',
    context: 'a'.repeat(43),
    school: 'pu',
    pathname: '/',
    search: 'campus=pu',
    pendingLogout: false,
    nuniLoading: false,
    campusLoading: false,
    campusError: false,
    schoolUid: null,
  });
  localStorage.clear();
  sessionStorage.clear();
  state.retryCatalog.mockReset();
  state.selectSchool.mockReset();
  window.history.replaceState({}, '', '/');
  fetcher.mockReset().mockImplementation((url) => {
    if (url === '/api/nuni/assistant/capability')
      return Promise.resolve(Response.json({ version: 2, enabled: true, ready: true }));
    if (url === '/api/nuni/assistant/ask')
      return Promise.resolve(
        Response.json({ answer: '先整理目標，再確認需要的資料。', steps: [], cards: [] }),
      );
    throw new Error('Unexpected request: ' + url);
  });
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => {
  cleanup();
  resetGuideSession();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (originalLockDescriptor) Object.defineProperty(navigator, 'locks', originalLockDescriptor);
  else Reflect.deleteProperty(navigator, 'locks');
});

it('describes that a home Enter sends, asking for consent first when needed', () => {
  render(<Fixture />);
  const homeDraft = screen.getByLabelText('想完成的事');
  const hint = document.getElementById(homeDraft.getAttribute('aria-describedby')!);
  expect(hint?.textContent).toBe('Enter 送出；需要時會先徵求同意，排程會先預覽');
  // No standing "confirmed before sending" disclaimer under the home composer.
  expect(screen.queryByText('內容會先確認再送出')).toBeNull();
  expect(screen.getByRole('button', { name: '開啟助理' })).toBeTruthy();
  fireEvent.change(homeDraft, { target: { value: '協助我思考報告的開場' } });
  expect(screen.getByRole('button', { name: '傳送給助理' })).toBeTruthy();
});

it('keeps a home Enter as a draft until this conversation has consent', async () => {
  render(<Fixture />);
  const panel = await openQuestion('協助我思考報告的開場');
  const field = within(panel).getByRole('textbox', { name: '問題' });
  expect(field).toHaveProperty('value', '協助我思考報告的開場');
  expect(document.getElementById(field.getAttribute('aria-describedby')!)?.textContent)
    .toBe('這個問題需要雲端回答，同意後本次對話會傳送 Groq。');
  // Granting consent afterwards does not replay the earlier gesture.
  fireEvent.click(within(panel).getByRole('checkbox'));
  await act(async () => {});
  expect(askRequests()).toHaveLength(0);
});

it('sends a home Enter exactly once with a remembered consent, which this conversation can revoke', async () => {
  localStorage.setItem('nuni:assistant-consent:alpha',
    JSON.stringify({ v: 1, fallback: false, at: '2026-12-06T01:00:00.000Z' }));
  render(<Fixture />);
  const panel = await openQuestion('協助我思考報告的開場');
  await within(panel).findByText('先整理目標，再確認需要的資料。');
  expect(askRequests()).toHaveLength(1);
  expect(JSON.parse(askRequests()[0][1].body as string)).toMatchObject({
    question: '協助我思考報告的開場', consent: true,
  });
  expect((within(panel).getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
  fireEvent.click(within(panel).getByRole('button', { name: '撤回同意' }));
  expect((within(panel).getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  expect(localStorage.getItem('nuni:assistant-consent:alpha')).toBeNull();
  expect(askRequests()).toHaveLength(1);
});

it('remembers a consent only for the account that chose it', async () => {
  localStorage.setItem('nuni:assistant-consent:beta',
    JSON.stringify({ v: 1, fallback: false, at: '2026-12-06T01:00:00.000Z' }));
  render(<Fixture />);
  const panel = await openQuestion('協助我思考報告的開場');
  expect((within(panel).getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  expect(askRequests()).toHaveLength(0);
  fireEvent.click(within(panel).getByRole('checkbox'));
  fireEvent.click(within(panel).getByRole('button', { name: '以後都同意' }));
  expect(JSON.parse(localStorage.getItem('nuni:assistant-consent:alpha')!)).toMatchObject({ v: 1, fallback: false });
  expect(within(panel).getByText(/已記住這個帳號的同意/)).toBeTruthy();
  expect(askRequests()).toHaveLength(0);
});

it.each(['unselected', 'loading', 'error'])('offers direct campus recovery without an extra open step on an empty assistant URL (%s)', async (status) => {
  state.pathname = '/ai-assistant';
  state.search = 'campus=all';
  state.school = '';
  state.campusLoading = status === 'loading';
  state.campusError = status === 'error';
  const view = render(<Fixture />);
  const setup = screen.getByRole('region', { name: '選擇助理使用的校園' });
  expect(screen.queryByRole('button', { name: '開啟目前任務' })).toBeNull();
  expect(screen.queryByRole('region', { name: '校園助理' })).toBeNull();
  if (status === 'unselected') {
    // The campus is chosen right here instead of through the page header.
    const picker = within(setup).getByRole('group', { name: '先選擇你的學校' });
    fireEvent.click(within(picker).getByRole('button', { name: '靜宜大學' }));
    expect(state.selectSchool).toHaveBeenCalledWith('pu');
  }
  if (status === 'loading') expect(within(setup).getByRole('status').textContent).toContain('正在確認校園');
  if (status === 'error') {
    expect(within(setup).getByRole('alert').textContent).toBe('目前無法確認校園。');
    fireEvent.click(within(setup).getByRole('button', { name: '重新讀取校園' }));
    expect(state.retryCatalog).toHaveBeenCalledTimes(1);
  }
  state.school = 'pu';
  state.search = 'campus=pu';
  state.campusLoading = false;
  state.campusError = false;
  view.rerender(<Fixture />);
  const panel = await screen.findByRole('region', { name: '校園助理' });
  expect(await within(panel).findByRole('textbox', { name: '問題' })).toHaveProperty('value', '');
  expect(panel.closest('[data-assistant-workspace-stage]')).not.toBeNull();
  expect(askRequests()).toHaveLength(0);
});

it('keeps the campus-scoped full-page route inside the standalone assistant', () => {
  const view = render(<AppHeader />);
  const sidebar = () => within(screen.getByRole('navigation', { name: '工作工具' }));
  // The standalone header still uses the same single assistant entry as the shared workspace.
  expect(sidebar().queryByRole('link', { name: '助理工作區' })).toBeNull();
  expect(screen.getAllByRole('button', { name: '開啟校園助理' })).toHaveLength(1);
  const trigger = screen.getByRole('button', { name: '開啟校園助理' });
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(trigger);
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  const panel = within(screen.getByRole('dialog', { name: '校園助理' }));
  expect(panel.getAllByRole('link', { name: '助理工作區' })).toHaveLength(1);
  const link = panel.getByRole('link', { name: '助理工作區' });
  const destination = new URL(link.getAttribute('href')!, window.location.origin);
  expect(destination.pathname).toBe('/ai-assistant');
  expect(destination.searchParams.get('campus')).toBe('pu');
  expect(destination.searchParams.get('schoolId')).toBe('pu');
  expect(askRequests()).toHaveLength(0);

  view.rerender(<Fixture />);
  expect(sidebar().queryByRole('link', { name: '助理工作區' })).toBeNull();
  expect(screen.getAllByRole('button', { name: '開啟校園助理' })).toHaveLength(1);
  expect(screen.queryByRole('dialog', { name: '校園助理' })).toBeNull();
  expect(askRequests()).toHaveLength(0);
});

it('carries the real conversation, consent and draft through page navigation without repeating a request', async () => {
  const view = render(<Fixture />);
  const panel = await openQuestion('協助我思考報告的開場');
  expect((within(panel).getByLabelText('問題') as HTMLTextAreaElement).value).toBe(
    '協助我思考報告的開場',
  );
  expect(askRequests()).toHaveLength(0);
  fireEvent.click(within(panel).getByRole('checkbox'));
  fireEvent.submit(within(panel).getByRole('form', { name: '傳送問題' }));
  await within(panel).findByText('先整理目標，再確認需要的資料。');
  fireEvent.change(within(panel).getByLabelText('問題'), { target: { value: '保留第二段問題' } });
  state.pathname = '/classroom';
  state.search = 'campus=pu&tab=assignments';
  view.rerender(<Fixture />);
  expect(screen.queryByRole('region', { name: '校園助理' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '開啟校園助理' }));
  const resumed = await screen.findByRole('region', { name: '校園助理' });
  expect(resumed).toBe(panel);
  expect(within(resumed).getByText('先整理目標，再確認需要的資料。')).toBeTruthy();
  expect((within(resumed).getByLabelText('問題') as HTMLTextAreaElement).value).toBe(
    '保留第二段問題',
  );
  expect((within(resumed).getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
  expect(askRequests()).toHaveLength(1);
  expect(
    fetcher.mock.calls.filter(([url]) => url === '/api/nuni/assistant/capability'),
  ).toHaveLength(1);
});

it('shares edits in both directions and keeps IME confirmation from opening or closing the workspace', async () => {
  render(<Fixture />);
  const homeDraft = screen.getByLabelText('想完成的事');
  fireEvent.compositionStart(homeDraft);
  fireEvent.keyDown(homeDraft, { key: 'Enter', isComposing: true });
  expect(screen.queryByRole('region', { name: '校園助理' })).toBeNull();
  fireEvent.compositionEnd(homeDraft);
  fireEvent.click(screen.getByRole('button', { name: '這禮拜有什麼要交的' }));
  expect(askRequests()).toHaveLength(0);
  const panel = await openQuestion('保留我的原始問題');
  fireEvent.change(within(panel).getByLabelText('問題'), {
    target: { value: '在助理內修改過的內容' },
  });
  fireEvent.keyDown(panel, { key: 'Escape', isComposing: true });
  expect(screen.getByRole('region', { name: '校園助理' })).toBe(panel);
  fireEvent.click(within(panel).getByRole('button', { name: '收合' }));
  expect((screen.getByLabelText('想完成的事') as HTMLTextAreaElement).value).toBe(
    '在助理內修改過的內容',
  );
  expect(askRequests()).toHaveLength(0);
});

it('discards a late response and consent when the account changes', async () => {
  let finish!: (value: Response) => void;
  let oldSignal: AbortSignal | undefined;
  fetcher.mockImplementation((url, init) => {
    if (url === '/api/nuni/assistant/capability')
      return Promise.resolve(Response.json({ version: 2, enabled: true, ready: true }));
    if (url === '/api/nuni/assistant/ask') {
      oldSignal = init.signal;
      return new Promise<Response>((resolve) => {
        finish = resolve;
      });
    }
    throw new Error('Unexpected request: ' + url);
  });
  const view = render(<Fixture />);
  const panel = await openQuestion('第一個帳號的報告問題');
  fireEvent.click(within(panel).getByRole('checkbox'));
  fireEvent.submit(within(panel).getByRole('form', { name: '傳送問題' }));
  await waitFor(() => expect(askRequests()).toHaveLength(1));
  state.account = 'beta';
  state.context = 'b'.repeat(43);
  view.rerender(<Fixture />);
  expect(screen.queryByRole('region', { name: '校園助理' })).toBeNull();
  expect((screen.getByLabelText('想完成的事') as HTMLTextAreaElement).value).toBe('');
  expect(oldSignal?.aborted).toBe(true);
  await act(async () => {
    finish(Response.json({ answer: '前一個帳號的私人回覆', steps: [], cards: [] }));
  });
  fireEvent.click(screen.getByRole('button', { name: '開啟校園助理' }));
  const next = await screen.findByRole('region', { name: '校園助理' });
  await within(next).findByRole('checkbox');
  expect(within(next).queryByText('前一個帳號的私人回覆')).toBeNull();
  expect((within(next).getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
});

it('clears drafts when the campus changes and shares a guest request with local service search', async () => {
  const view = render(<Fixture />);
  await openQuestion('校園 A 的私人草稿');
  state.school = 'nchu';
  state.search = 'campus=nchu';
  view.rerender(<Fixture />);
  expect((screen.getByLabelText('想完成的事') as HTMLTextAreaElement).value).toBe('');
  state.context = null;
  view.rerender(<Fixture />);
  // A visitor's home question is answered from public data, never by the account assistant.
  fireEvent.change(screen.getByLabelText('想完成的事'), { target: { value: '圖書館' } });
  fireEvent.submit(screen.getByRole('form', { name: '開始校園任務' }));
  const panel = await screen.findByRole('region', { name: '校園助理' });
  const field = await within(panel).findByRole('textbox', { name: '問校園助理' });
  expect(await within(panel).findByRole('link', { name: '圖書館頁面' })).toBeTruthy();
  expect(field).toHaveProperty('value', '');
  expect((screen.getByLabelText('想完成的事') as HTMLTextAreaElement).value).toBe('');
  // An unsent follow-up is still one shared draft with the home composer.
  fireEvent.change(field, { target: { value: '公車' } });
  fireEvent.click(screen.getByRole('button', { name: '收合' }));
  expect((screen.getByLabelText('想完成的事') as HTMLTextAreaElement).value).toBe('公車');
  expect(askRequests()).toHaveLength(0);
});

it('keeps the signed-in home question when choosing the first school without submitting it', async () => {
  state.school = '';
  state.search = 'campus=all';
  window.history.replaceState({}, '', '/?campus=all');
  const view = render(<Fixture />);
  fireEvent.change(screen.getByLabelText('想完成的事'), {
    target: { value: '今天想找地方讀書，接著查公車' },
  });
  fireEvent.submit(screen.getByRole('form', { name: '開始校園任務' }));
  const beforeSelection = await screen.findByRole('region', { name: '校園助理' });
  expect(await within(beforeSelection).findByRole('searchbox', { name: '想做什麼？' })).toHaveProperty(
    'value', '今天想找地方讀書，接著查公車',
  );
  expect(within(beforeSelection).getByRole('group', { name: '先選擇你的學校' })).toBeTruthy();
  const selectionControl = screen.getByLabelText('頁面筆記');
  selectionControl.focus();
  state.campusLoading = true;
  view.rerender(<Fixture />);
  state.campusLoading = false;
  state.school = 'pu';
  state.search = 'schoolId=pu&campus=pu';
  window.history.replaceState({}, '', '/?' + state.search);
  view.rerender(<Fixture />);
  const panel = await screen.findByRole('region', { name: '校園助理' });
  const input = await within(panel).findByRole('textbox', { name: '問題' });
  expect(input).toHaveProperty('value', '今天想找地方讀書，接著查公車');
  expect(screen.getByLabelText('想完成的事')).toHaveProperty('value', '今天想找地方讀書，接著查公車');
  expect(document.activeElement).toBe(selectionControl);
  expect(askRequests()).toHaveLength(0);
  expect(within(panel).getByRole('checkbox')).toHaveProperty('checked', false);
});

it('asks a visitor for the school inside the conversation, then answers the same question', async () => {
  state.context = null;
  state.school = '';
  state.search = 'campus=all';
  window.history.replaceState({}, '', '/?campus=all');
  const view = render(<Fixture />);
  fireEvent.change(screen.getByLabelText('想完成的事'), { target: { value: '圖書館怎麼走' } });
  fireEvent.submit(screen.getByRole('form', { name: '開始校園任務' }));
  const beforeSelection = await screen.findByRole('region', { name: '校園助理' });
  const picker = await within(beforeSelection).findByRole('group', { name: '選擇你的學校' });
  expect(within(beforeSelection).getByText('圖書館怎麼走')).toBeTruthy();
  fireEvent.click(within(picker).getByRole('button', { name: '靜宜大學' }));
  expect(state.selectSchool).toHaveBeenCalledWith('pu');
  const selectionControl = screen.getByLabelText('頁面筆記');
  selectionControl.focus();
  state.campusLoading = true;
  view.rerender(<Fixture />);
  state.campusLoading = false;
  state.school = 'pu';
  state.search = 'schoolId=pu&campus=pu';
  window.history.replaceState({}, '', '/?' + state.search);
  view.rerender(<Fixture />);
  const panel = await screen.findByRole('region', { name: '校園助理' });
  // The question asked before the campus was known is answered without retyping it.
  expect(await within(panel).findByText('蓋夏圖書館')).toBeTruthy();
  expect(within(panel).getByText('圖書館怎麼走')).toBeTruthy();
  expect(within(panel).queryByRole('group', { name: '選擇你的學校' })).toBeNull();
  expect(document.activeElement).toBe(selectionControl);
  expect(askRequests()).toHaveLength(0);
});

it.each([
  { name: 'home', pathname: '/', search: 'campus=pu', task: {}, initialQuestion: '' },
  { name: 'service directory', pathname: '/life', search: 'campus=pu&group=resources&q=借書',
    task: { group: 'resources', q: '借書' }, initialQuestion: '' },
  { name: 'explicit assistant link', pathname: '/ai-assistant',
    search: 'campus=pu&taskProfile=teacher&q=查我的授課概況',
    task: { taskProfile: 'teacher', q: '查我的授課概況' }, initialQuestion: '查我的授課概況' },
])('keeps a guest draft out of login URLs and storage while returning to the $name', async ({ pathname, search, task, initialQuestion }) => {
  state.context = null;
  state.pathname = pathname;
  state.search = search;
  window.history.replaceState({}, '', `${pathname}?${search}`);
  const view = render(<Fixture />);
  const privateDraft = '明天下課後想去圖書館，這是尚未送出的私人草稿';
  if (pathname === '/') {
    fireEvent.submit(screen.getByRole('form', { name: '開始校園任務' }));
  } else if (pathname !== '/ai-assistant') {
    fireEvent.click(screen.getByRole('button', { name: '開啟校園助理' }));
  }
  const panel = await screen.findByRole('region', { name: '校園助理' });
  const field = await within(panel).findByRole('textbox', { name: '問校園助理' });
  // Only a question already in the address bar is asked; typed text stays a draft.
  if (initialQuestion) expect(await within(panel).findByText(initialQuestion)).toBeTruthy();
  fireEvent.change(field, { target: { value: privateDraft } });
  fireEvent.click(within(panel).getByRole('button', { name: '收合' }));
  fireEvent.click(screen.getByRole('button', {
    name: pathname === '/ai-assistant' ? '開啟目前任務' : '開啟校園助理',
  }));
  expect(field).toHaveProperty('value', privateDraft);

  const link = within(panel).getByRole('link', { name: '登入帳號' });
  const login = new URL(link.getAttribute('href')!, window.location.origin);
  const returnPath = login.searchParams.get('returnUrl')!;
  const destination = new URL(returnPath, window.location.origin);
  expect(destination.pathname).toBe(pathname);
  expect(Object.fromEntries(destination.searchParams)).toEqual({
    ...task, schoolId: 'pu', campus: 'pu', school: 'PU',
  });
  expect(destination.hash).toBe('#campus-assistant-entry');
  expect(Object.fromEntries(login.searchParams)).toEqual({
    returnUrl: returnPath, schoolId: 'pu', campus: 'pu', school: 'PU',
  });
  for (const storage of [localStorage, sessionStorage]) {
    const values = Array.from({ length: storage.length }, (_, index) => storage.getItem(storage.key(index)!));
    expect(values.join('\n')).not.toContain(privateDraft);
  }
  expect(askRequests()).toHaveLength(0);

  // A full-document login return creates a new workspace and drops this
  // document's memory. Only an explicit URL question is asked again.
  view.unmount();
  resetGuideSession();
  state.pathname = destination.pathname;
  state.search = destination.search.slice(1);
  window.history.replaceState({}, '', returnPath);
  render(<Fixture />);
  const returned = await screen.findByRole('region', { name: '校園助理' });
  const returnedField = await within(returned).findByRole('textbox', { name: '問校園助理' });
  expect(returnedField).toHaveProperty('value', '');
  if (initialQuestion) expect(await within(returned).findByText(initialQuestion)).toBeTruthy();
  expect(within(returned).queryByText(privateDraft)).toBeNull();
  expect(askRequests()).toHaveLength(0);
  expect(window.location.pathname).toBe(pathname);
  expect(Object.fromEntries(new URLSearchParams(window.location.search))).toEqual({
    ...task, schoolId: 'pu', campus: 'pu', school: 'PU',
  });
});

it('pauses private content during a same-session recheck, then restores history and the unsent draft', async () => {
  const view = render(<Fixture />);
  const panel = await openQuestion('協助我思考報告的開場');
  fireEvent.click(within(panel).getByRole('checkbox'));
  fireEvent.submit(within(panel).getByRole('form', { name: '傳送問題' }));
  await within(panel).findByText('先整理目標，再確認需要的資料。');
  fireEvent.change(within(panel).getByLabelText('問題'), { target: { value: '等我回來的第二題' } });
  state.nuniLoading = true;
  state.campusLoading = true;
  view.rerender(<Fixture />);
  expect(screen.queryByRole('log', { name: '對話紀錄' })).toBeNull();
  expect((screen.getByLabelText('想完成的事') as HTMLTextAreaElement).value).toBe('');
  expect((screen.getByLabelText('想完成的事') as HTMLTextAreaElement).disabled).toBe(true);
  screen.getByLabelText('頁面筆記').focus();
  fireEvent.change(screen.getByLabelText('頁面筆記'), { target: { value: '切回來繼續寫筆記' } });
  state.nuniLoading = false;
  state.campusLoading = false;
  view.rerender(<Fixture />);
  expect(screen.getByRole('region', { name: '校園助理' })).toBe(panel);
  expect(within(panel).getByText('先整理目標，再確認需要的資料。')).toBeTruthy();
  expect((within(panel).getByLabelText('問題') as HTMLTextAreaElement).value).toBe(
    '等我回來的第二題',
  );
  expect((within(panel).getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
  expect(askRequests()).toHaveLength(1);
  expect(document.activeElement).toBe(screen.getByLabelText('頁面筆記'));
});

it('stops an in-flight answer on revalidation and never resumes it automatically', async () => {
  let finish!: (value: Response) => void;
  let oldSignal: AbortSignal | undefined;
  fetcher.mockImplementation((url, init) => {
    if (url === '/api/nuni/assistant/capability')
      return Promise.resolve(Response.json({ version: 2, enabled: true, ready: true }));
    if (url === '/api/nuni/assistant/ask') {
      oldSignal = init.signal;
      return new Promise<Response>((resolve) => {
        finish = resolve;
      });
    }
    throw new Error('Unexpected request: ' + url);
  });
  const view = render(<Fixture />);
  const panel = await openQuestion('還在思考的報告問題');
  fireEvent.click(within(panel).getByRole('checkbox'));
  fireEvent.submit(within(panel).getByRole('form', { name: '傳送問題' }));
  await waitFor(() => expect(askRequests()).toHaveLength(1));
  state.nuniLoading = true;
  state.campusLoading = true;
  view.rerender(<Fixture />);
  expect(oldSignal?.aborted).toBe(true);
  await act(async () => {
    finish(Response.json({ answer: '過期回覆不應重新出現', steps: [], cards: [] }));
  });
  state.nuniLoading = false;
  state.campusLoading = false;
  view.rerender(<Fixture />);
  expect(screen.queryByText('過期回覆不應重新出現')).toBeNull();
  expect(askRequests()).toHaveLength(1);
  expect(screen.getByRole('region', { name: '校園助理' })).toBe(panel);
});

it('keeps an unconfirmed action visible across navigation without confirming or replaying it', async () => {
  fetcher.mockImplementation((url) => {
    if (url === '/api/nuni/assistant/capability')
      return Promise.resolve(Response.json({ version: 2, enabled: true, ready: true }));
    if (url === '/api/nuni/assistant/ask')
      return Promise.resolve(
        Response.json({
          answer: '先核對這個準備時段。',
          steps: [],
          cards: [
            {
              tool: 'propose_personal_event',
              token: 'workspace-test-token',
              mutationId: 'workspace-event-1',
              schoolId: 'pu',
              destination: '個人行事曆',
              args: {
                title: '報告準備',
                date: '2030-11-04',
                allDay: false,
                startTime: '20:00',
                endTime: '21:00',
              },
            },
          ],
        }),
      );
    throw new Error('Unexpected mutation: ' + url);
  });
  const view = render(<Fixture />);
  const panel = await openQuestion('幫我排作業');
  fireEvent.click(within(panel).getByRole('checkbox'));
  fireEvent.submit(within(panel).getByRole('form', { name: '傳送問題' }));
  const confirmation = await within(panel).findByRole('button', { name: '確認' });
  state.pathname = '/ai-assistant';
  view.rerender(<Fixture />);
  await waitFor(() => expect(panel.closest('[data-assistant-workspace-stage]')).not.toBeNull());
  expect(within(panel).getByRole('button', { name: '確認' })).toBe(confirmation);
  expect(within(panel).getByRole('checkbox')).toHaveProperty('checked', true);
  expect(screen.queryByRole('button', { name: '開啟目前任務' })).toBeNull();
  state.pathname = '/calendar';
  view.rerender(<Fixture />);
  fireEvent.click(screen.getByRole('button', { name: '開啟校園助理' }));
  expect(within(panel).getByRole('button', { name: '確認' })).toBe(confirmation);
  expect(within(panel).getByRole('heading', { name: '報告準備' })).toBeTruthy();
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    '/api/nuni/assistant/capability',
    '/api/nuni/assistant/ask',
  ]);
  fireEvent.change(within(panel).getByLabelText('問題'), { target: { value: '尚未送出的後續問題' } });
  state.pathname = '/explore';
  state.search = 'campus=pu&workContext=teacher';
  view.rerender(<Fixture />);
  fireEvent.click(screen.getByRole('link', { name: '查看授課進度' }));
  fireEvent.click(screen.getByRole('button', { name: '取代草稿並帶入' }));
  await screen.findByText(/先完成、取消或核對目前的安排/);
  expect(within(panel).getByLabelText('問題')).toHaveProperty('value', '尚未送出的後續問題');
  expect(within(panel).getByRole('combobox', { name: '目前處理的工作' })).toHaveProperty('value', 'student');
  expect(within(panel).getByRole('button', { name: '確認' })).toBe(confirmation);
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    '/api/nuni/assistant/capability', '/api/nuni/assistant/ask',
  ]);
});

it('keeps one confirmed calendar request running when the companion expands into the main workspace', async () => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: (_key: string, action: () => unknown) => Promise.resolve().then(action),
  } });
  const card: V2Card = {
    tool: 'propose_personal_event', token: 'workspace-pending-token', mutationId: 'workspace-event-pending',
    schoolId: 'pu', destination: '個人行事曆',
    args: { title: '同一筆報告安排', date: '2030-11-04', allDay: false, startTime: '20:00', endTime: '21:00' },
  };
  let finish!: (response: Response) => void;
  let mutationSignal: AbortSignal | undefined;
  fetcher.mockImplementation((url, init?: RequestInit) => {
    if (url === '/api/nuni/assistant/capability')
      return Promise.resolve(Response.json({ version: 2, enabled: true, ready: true }));
    if (url === '/api/nuni/assistant/ask')
      return Promise.resolve(Response.json({ answer: '先核對安排。', steps: [], cards: [card] }));
    if (url === '/api/nuni/assistant/confirm') {
      mutationSignal = init?.signal ?? undefined;
      return new Promise<Response>(resolve => { finish = resolve; });
    }
    throw new Error('Unexpected replay or request: ' + url);
  });
  const view = render(<Fixture />);
  const panel = await openQuestion('幫我排作業');
  const field = within(panel).getByRole('textbox', { name: '問題' });
  fireEvent.click(within(panel).getByRole('checkbox'));
  fireEvent.submit(within(panel).getByRole('form', { name: '傳送問題' }));
  fireEvent.click(await within(panel).findByRole('button', { name: '確認' }));
  await waitFor(() => expect(typeof finish).toBe('function'));
  state.pathname = '/ai-assistant';
  view.rerender(<Fixture />);
  await waitFor(() => expect(panel.closest('[data-assistant-workspace-stage]')).not.toBeNull());
  expect(within(panel).getByRole('textbox', { name: '問題' })).toBe(field);
  expect(mutationSignal?.aborted).toBe(false);
  expect(fetcher.mock.calls.filter(([url]) => url === '/api/nuni/assistant/confirm')).toHaveLength(1);
  const receipt = createAssistantCalendarReceipt({
    schoolId: 'pu', mutationId: card.mutationId, event: card.args, storage: 'synced', revision: 1,
    verifiedAt: '2026-12-03T04:00:00.000Z', replay: false,
    record: { ...card.args, id: card.mutationId, batchId: card.mutationId, kind: 'events', schoolId: 'pu',
      academicYear: '', semester: '', importedAt: '2026-12-03T04:00:00.000Z',
      source: { type: 'paste', line: 1, rawText: '', name: '助理確認' } },
  });
  await act(async () => { finish(Response.json(receipt)); });
  await within(panel).findByText('已核對並加入個人行事曆');
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    '/api/nuni/assistant/capability', '/api/nuni/assistant/ask', '/api/nuni/assistant/confirm',
  ]);
  expect(within(panel).getByRole('checkbox')).toHaveProperty('checked', true);
});

it('brings an exploration into the existing conversation with its explicit task profile and no automatic request', async () => {
  const view = render(<Fixture />);
  const panel = await openQuestion('協助我思考報告的開場');
  fireEvent.click(within(panel).getByRole('checkbox'));
  fireEvent.submit(within(panel).getByRole('form', { name: '傳送問題' }));
  await within(panel).findByText('先整理目標，再確認需要的資料。');
  state.pathname = '/explore';
  state.search = 'campus=pu&workContext=teacher';
  view.rerender(<Fixture />);
  fireEvent.click(screen.getByRole('link', { name: '查看授課進度' }));
  await waitFor(() => expect(within(panel).getByLabelText('問題')).toHaveProperty('value', '查我的授課概況'));
  expect(screen.getByRole('region', { name: '校園助理' })).toBe(panel);
  expect(within(panel).getByRole('combobox', { name: '目前處理的工作' })).toHaveProperty('value', 'teacher');
  expect(askRequests()).toHaveLength(1);
  fireEvent.change(within(panel).getByLabelText('問題'), { target: { value: '協助我思考報告的架構' } });
  fireEvent.submit(within(panel).getByRole('form', { name: '傳送問題' }));
  await waitFor(() => expect(askRequests()).toHaveLength(2));
  expect(JSON.parse(askRequests()[1][1].body)).toMatchObject({ taskProfile: 'teacher', schoolId: 'pu' });
  expect(fetcher.mock.calls.filter(([url]) => url === '/api/nuni/assistant/capability')).toHaveLength(1);
});

it('keeps an unsent draft until replacement is explicit and discards an outstanding entry on a school change', async () => {
  const view = render(<Fixture />);
  const panel = await openQuestion('我還沒寫完的問題');
  state.pathname = '/explore';
  state.search = 'campus=pu&workContext=teacher';
  view.rerender(<Fixture />);
  const entry = screen.getByRole('link', { name: '查看授課進度' });
  fireEvent.click(entry);
  expect(within(panel).getByLabelText('問題')).toHaveProperty('value', '我還沒寫完的問題');
  fireEvent.click(screen.getByRole('button', { name: '保留目前任務' }));
  expect(within(panel).getByLabelText('問題')).toHaveProperty('value', '我還沒寫完的問題');
  fireEvent.click(entry);
  fireEvent.click(screen.getByRole('button', { name: '取代草稿並帶入' }));
  await waitFor(() => expect(within(panel).getByLabelText('問題')).toHaveProperty('value', '查我的授課概況'));
  fireEvent.change(within(panel).getByLabelText('問題'), { target: { value: '第二份草稿' } });
  fireEvent.click(entry);
  state.school = 'nchu';
  state.search = 'campus=nchu';
  view.rerender(<Fixture />);
  expect(screen.queryByRole('region', { name: '帶入新的問題' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '開啟校園助理' }));
  const newPanel = await screen.findByRole('region', { name: '校園助理' });
  await within(newPanel).findByRole('textbox', { name: '問題' });
  expect(within(newPanel).getByLabelText('問題')).toHaveProperty('value', '');
  expect(askRequests()).toHaveLength(0);
});

it('opens a direct assistant question in one workspace and consumes its URL draft only once', async () => {
  state.pathname = '/ai-assistant';
  state.search = 'campus=pu&taskProfile=teacher&q=查我的授課概況';
  const view = render(<Fixture />);
  const panel = await screen.findByRole('region', { name: '校園助理' });
  await waitFor(() => expect(within(panel).getByLabelText('問題')).toHaveProperty('value', '查我的授課概況'));
  expect(screen.queryByTestId('scoped-assistant')).toBeNull();
  expect(within(panel).getByRole('combobox', { name: '目前處理的工作' })).toHaveProperty('value', 'teacher');
  fireEvent.change(within(panel).getByLabelText('問題'), { target: { value: '我修改後的問題' } });
  view.rerender(<Fixture />);
  expect(within(panel).getByLabelText('問題')).toHaveProperty('value', '我修改後的問題');
  expect(askRequests()).toHaveLength(0);
  expect(fetcher.mock.calls.filter(([url]) => url === '/api/nuni/assistant/capability')).toHaveLength(1);
});

it.each(['courseId', 'groupId'])('keeps an explicit %s deep link in its real scoped reader without mounting another conversation', async (key) => {
  state.pathname = '/ai-assistant';
  state.search = `campus=pu&${key}=course-42&q=這門課的作業`;
  state.schoolUid = 'school-alice';
  window.history.replaceState({}, '', `/ai-assistant?${state.search}#campus-assistant-entry`);
  render(<Fixture />);
  expect(screen.getByTestId('scoped-assistant')).toBeTruthy();
  await waitFor(() => expect(screen.getByRole('textbox', { name: '你的問題' })).toHaveProperty('value', '這門課的作業'));
  expect(screen.queryByRole('region', { name: '校園助理' })).toBeNull();
  expect(fetcher.mock.calls.filter(([url]) => url === '/api/nuni/assistant/capability')).toHaveLength(0);
});

it.each(['error', 'unselected'])('preserves an explicit URL question through campus %s recovery before opening the real workspace', async (status) => {
  state.pathname = '/ai-assistant';
  state.search = 'campus=pu&taskProfile=teacher&q=查我的授課概況';
  state.campusError = status === 'error';
  state.school = status === 'unselected' ? '' : 'pu';
  const view = render(<Fixture />);
  expect(screen.getByRole('textbox', { name: '保留的問題' })).toHaveProperty('value', '查我的授課概況');
  expect(screen.queryByRole('region', { name: '校園助理' })).toBeNull();
  expect(fetcher.mock.calls.filter(([url]) => url === '/api/nuni/assistant/capability')).toHaveLength(0);
  state.campusError = false;
  state.school = 'pu';
  view.rerender(<Fixture />);
  const panel = await screen.findByRole('region', { name: '校園助理' });
  await waitFor(() => expect(within(panel).getByLabelText('問題')).toHaveProperty('value', '查我的授課概況'));
  expect(within(panel).getByRole('combobox', { name: '目前處理的工作' })).toHaveProperty('value', 'teacher');
  expect(askRequests()).toHaveLength(0);
  expect(fetcher.mock.calls.filter(([url]) => url === '/api/nuni/assistant/capability')).toHaveLength(1);
});

it.each([false, true])('does not replay a pending URL question after changing the account before school recovery (campus URL rewrite: %s)', async (rewriteCampus) => {
  state.pathname = '/ai-assistant';
  state.search = 'campus=pu&taskProfile=teacher&q=原本帳號尚未送出的問題';
  state.school = '';
  const view = render(<Fixture />);
  expect(screen.getByRole('textbox', { name: '保留的問題' })).toBeTruthy();
  state.account = 'beta';
  state.context = 'b'.repeat(43);
  view.rerender(<Fixture />);
  expect(screen.queryByRole('textbox', { name: '保留的問題' })).toBeNull();
  state.school = rewriteCampus ? 'nchu' : 'pu';
  if (rewriteCampus) state.search = 'schoolId=nchu&campus=nchu&school=NCHU&taskProfile=teacher&q=原本帳號尚未送出的問題';
  view.rerender(<Fixture />);
  const panel = await screen.findByRole('region', { name: '校園助理' });
  await within(panel).findByRole('textbox', { name: '問題' });
  expect(within(panel).getByLabelText('問題')).toHaveProperty('value', '');
  expect(askRequests()).toHaveLength(0);
});

it('follows the exploration URL when no school can receive the question, then recovers the same draft after selection', async () => {
  state.pathname = '/explore';
  state.search = 'campus=all&workContext=teacher';
  state.school = '';
  const view = render(<Fixture />);
  const link = screen.getByRole('link', { name: '查看授課進度' });
  const destination = new URL(link.getAttribute('href')!, 'http://localhost');
  expect(fireEvent.click(link)).toBe(true);
  expect(screen.queryByRole('region', { name: '校園助理' })).toBeNull();
  state.pathname = destination.pathname;
  state.search = destination.search.slice(1);
  view.rerender(<Fixture />);
  expect(screen.getByRole('textbox', { name: '保留的問題' })).toHaveProperty('value', '查我的授課概況');
  destination.searchParams.set('campus', 'pu');
  destination.searchParams.set('schoolId', 'pu');
  state.school = 'pu';
  state.search = destination.searchParams.toString();
  view.rerender(<Fixture />);
  const panel = await screen.findByRole('region', { name: '校園助理' });
  await waitFor(() => expect(within(panel).getByLabelText('問題')).toHaveProperty('value', '查我的授課概況'));
  expect(within(panel).getByRole('combobox', { name: '目前處理的工作' })).toHaveProperty('value', 'teacher');
  expect(askRequests()).toHaveLength(0);
});

it('binds an already known URL owner during a paused initial render before a different account becomes ready', async () => {
  state.pathname = '/ai-assistant';
  state.search = 'campus=pu&taskProfile=teacher&q=原本帳號尚未送出的問題';
  state.nuniLoading = true;
  state.campusLoading = true;
  const view = render(<Fixture />);
  expect(screen.getByRole('textbox', { name: '保留的問題' })).toBeTruthy();
  state.account = 'beta';
  state.context = 'b'.repeat(43);
  state.search = 'schoolId=nchu&campus=nchu&school=NCHU&taskProfile=teacher&q=原本帳號尚未送出的問題';
  view.rerender(<Fixture />);
  expect(screen.queryByRole('textbox', { name: '保留的問題' })).toBeNull();
  state.nuniLoading = false;
  state.campusLoading = false;
  state.school = 'nchu';
  view.rerender(<Fixture />);
  const panel = await screen.findByRole('region', { name: '校園助理' });
  await within(panel).findByRole('textbox', { name: '問題' });
  expect(within(panel).getByLabelText('問題')).toHaveProperty('value', '');
  expect(askRequests()).toHaveLength(0);
});

it('lets the assembled workspace observer verify a home confirmation after its empty mount sweep', async () => {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: (_key: string, action: () => unknown) => Promise.resolve().then(action),
  } });
  const now = new Date('2026-11-13T13:00:00+08:00');
  vi.spyOn(Date, 'now').mockReturnValue(now.getTime());
  const task: HomeTask = {
    id: 'task-model', courseId: 'course-a', kind: 'assignment',
    title: '合成資料模型作業', courseName: '資料結構', dueAt: '2026-11-14T23:59:00+08:00',
  };
  const card: V2Card = {
    tool: 'propose_personal_event', token: 'signed-home-calendar-001', mutationId: 'home-calendar-001',
    schoolId: 'pu', destination: '個人行事曆', coursework: true,
    args: { title: '準備作業：合成資料模型作業', date: '2026-11-13', allDay: false, startTime: '14:00', endTime: '14:30' },
  };
  const receipt = createAssistantCalendarReceipt({
    schoolId: 'pu', mutationId: card.mutationId, event: card.args, storage: 'synced', revision: 1,
    verifiedAt: '2026-11-13T05:01:00.000Z', replay: false,
    record: { ...card.args, id: card.mutationId, batchId: card.mutationId, kind: 'events', schoolId: 'pu',
      academicYear: '', semester: '', importedAt: '2026-11-13T05:00:00.000Z',
      source: { type: 'paste', name: '助理確認', line: 1, rawText: '' } },
  });
  const followupBody = {
    version: 1, operation: 'coursework.followup', schoolId: 'pu', mutationId: card.mutationId,
    status: 'scheduled', calendar: 'matching',
    task: { workspaceId: task.courseId, taskId: task.id, kind: 'assignment' },
    source: { title: task.title, courseName: task.courseName, dueAt: task.dueAt, state: 'open', submitted: false },
    event: { title: String(card.args.title), date: String(card.args.date), allDay: false, startTime: '14:00', endTime: '14:30' },
  };
  fetcher.mockImplementation((url, init?: RequestInit) => {
    if (url === '/api/nuni/assistant/capability')
      return Promise.resolve(Response.json({ version: 2, enabled: true, ready: true }));
    if (url === '/api/nuni/assistant/plan') {
      const body = JSON.parse(String(init?.body)) as { routeToken?: string };
      return Promise.resolve(Response.json(body.routeToken
        ? { version: 2, dataRead: true, modelCalls: 0, simulation: false, stopReason: '',
            expiresAt: Date.now() + 300000, answer: '已找到 30 分鐘準備時間。',
            cards: [card], steps: [{ name: 'get_course_work', status: 'ok', summary: '已核對' }] }
        : { bootstrap: true, conversationId: 'home-conversation', routeToken: 'signed-route-token' }));
    }
    if (url === '/api/nuni/assistant/confirm') return Promise.resolve(Response.json(receipt));
    if (url === '/api/nuni/assistant/followup')
      return Promise.resolve(Response.json({ ...followupBody, checkedAt: new Date(Date.now()).toISOString() }));
    throw new Error('Unexpected request: ' + url);
  });
  render(
    <AssistantEnabledProvider enabled>
      <AssistantWorkspaceProvider>
        <section aria-label="首頁安排工作">
          <TodayAgent context={state.context!} accountId={state.account} now={now} tasks={[task]} />
        </section>
      </AssistantWorkspaceProvider>
    </AssistantEnabledProvider>,
  );
  const home = screen.getByRole('region', { name: '首頁安排工作' });
  fireEvent.click(await within(home).findByRole('button', { name: '確認' }));
  const tracked = await within(home).findByRole('group', { name: '「合成資料模型作業」的安排追蹤' });
  expect(tracked.textContent).toContain('已安排');
  expect(within(home).queryByRole('button', { name: '確認' })).toBeNull();
  expect(within(home).queryByRole('alert')).toBeNull();
  expect(within(home).queryByRole('button', { name: '替「合成資料模型作業」找 30 分鐘準備時間' })).toBeNull();
  expect(fetcher.mock.calls.filter(([url]) => url === '/api/nuni/assistant/followup').length).toBeGreaterThanOrEqual(1);
});

it('allows an explicit URL question to bind to its first identity after unknown initial hydration', async () => {
  state.pathname = '/ai-assistant';
  state.search = 'campus=pu&taskProfile=teacher&q=查我的授課概況';
  state.context = null;
  state.nuniLoading = true;
  state.campusLoading = true;
  const view = render(<Fixture />);
  expect(screen.getByRole('textbox', { name: '保留的問題' })).toBeTruthy();
  expect(screen.queryByRole('region', { name: '校園助理' })).toBeNull();
  state.context = 'a'.repeat(43);
  state.nuniLoading = false;
  state.campusLoading = false;
  view.rerender(<Fixture />);
  const panel = await screen.findByRole('region', { name: '校園助理' });
  await waitFor(() => expect(within(panel).getByLabelText('問題')).toHaveProperty('value', '查我的授課概況'));
  expect(within(panel).getByRole('combobox', { name: '目前處理的工作' })).toHaveProperty('value', 'teacher');
  expect(askRequests()).toHaveLength(0);
});

it('shows real tool progress while an answer streams, then only the final reply', async () => {
  let push!: (chunk: string) => void;
  let close!: () => void;
  fetcher.mockImplementation((url, init) => {
    if (url === '/api/nuni/assistant/capability')
      return Promise.resolve(Response.json({ version: 2, enabled: true, ready: true }));
    if (url === '/api/nuni/assistant/ask') {
      expect(new Headers(init.headers).get('Accept')).toContain('text/event-stream');
      const encoder = new TextEncoder();
      return Promise.resolve(new Response(new ReadableStream({
        start(controller) {
          push = (chunk) => controller.enqueue(encoder.encode(chunk));
          close = () => controller.close();
        },
      }), { headers: { 'Content-Type': 'text/event-stream' } }));
    }
    throw new Error('Unexpected request: ' + url);
  });
  render(<Fixture />);
  const panel = await openQuestion('協助我思考報告的開場');
  fireEvent.click(within(panel).getByRole('checkbox'));
  fireEvent.submit(within(panel).getByRole('form', { name: '傳送問題' }));
  await waitFor(() => expect(askRequests()).toHaveLength(1));
  await act(async () => {
    push('event: step\ndata: {"name":"get_transit","status":"ok"}\n\n');
  });
  const progress = await within(panel).findByRole('list', { name: '已完成的查詢' });
  expect(progress.textContent).toBe('交通資訊');
  expect(within(panel).getAllByRole('status')).toHaveLength(1);
  await act(async () => {
    push('event: result\ndata: {"status":200,"body":{"answer":"先整理目標，再確認需要的資料。","steps":[{"name":"get_transit","status":"ok","summary":"已查詢"}],"cards":[]}}\n\n');
    close();
  });
  await within(panel).findByText('先整理目標，再確認需要的資料。');
  expect(within(panel).queryByRole('list', { name: '已完成的查詢' })).toBeNull();
});

it('lists recent questions for this account and reopens one as a draft without sending', async () => {
  render(<Fixture />);
  const panel = await openQuestion('協助我思考報告的開場');
  fireEvent.click(within(panel).getByRole('checkbox'));
  fireEvent.submit(within(panel).getByRole('form', { name: '傳送問題' }));
  await within(panel).findByText('先整理目標，再確認需要的資料。');
  const recent = screen.getByRole('region', { name: '最近問題' });
  const item = within(recent).getByRole('button', { name: '協助我思考報告的開場' });
  expect(within(panel).getByLabelText('問題')).toHaveProperty('value', '');
  fireEvent.click(item);
  await waitFor(() => expect(within(panel).getByLabelText('問題')).toHaveProperty('value', '協助我思考報告的開場'));
  expect(askRequests()).toHaveLength(1);
  fireEvent.click(within(recent).getByRole('button', { name: '清除' }));
  expect(screen.queryByRole('region', { name: '最近問題' })).toBeNull();
  expect(localStorage.getItem('nuni:assistant-recent:alpha')).toBeNull();
});
