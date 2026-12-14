import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GuideConversation } from './GuideConversation';
import { queueGuideQuestion, resetGuideSession } from './session';

const personal = vi.hoisted(() => ({
  loaded: false,
  error: '',
  schoolId: 'pu',
  imported: { records: [] as { kind: string; schoolId: string }[] },
  manual: null as { kind: string; schoolId: string }[] | null,
}));
vi.mock('@/lib/usePersonalTodayRecords', () => ({ usePersonalTodayRecords: () => ({ ...personal }) }));
vi.mock('@campus/shared/src/imports/today', () => ({
  buildPersonalToday: () => ({
    today: [
      {
        row: { title: '資料結構', location: '主顧樓 301', teacher: '王老師' },
        startTime: '10:10',
        endTime: '12:00',
        status: 'upcoming',
      },
    ],
  }),
}));
vi.mock('@campus/shared/src/publicCourseAssistantClient', () => ({
  answerPublicCourseQuestion: vi.fn(async () => null),
}));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({
    status: 'ready',
    schoolId: 'pu',
    schoolName: '靜宜大學',
    schoolSearch: '?schoolId=pu&campus=pu',
  }),
}));
vi.mock('@/lib/campusNavigation', () => ({
  useCampusNavigationSearch: () => 'schoolId=pu&campus=pu',
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams('campus=pu') }));
vi.mock('@/lib/cafeteriaCatalog', () => ({ fetchCafeteriaCatalog: vi.fn() }));
// Answers now check which campuses have bus data, so keep the real helpers and
// only stub the network call.
vi.mock('@/lib/transit', async (original) => ({
  ...(await original<typeof import('@/lib/transit')>()),
  queryTransit: vi.fn(),
}));
vi.mock('@/components/VoiceDictationButton', () => ({ VoiceDictationButton: () => null }));
vi.mock('@/components/SchoolQuickPicker', () => ({ SchoolQuickPicker: () => null }));
vi.mock('@/components/PublicCourseAssistantResult', () => ({ PublicCourseAssistantResult: () => null }));
vi.mock('@/components/LoginLink', () => ({
  LoginLink: ({ children }: { children: React.ReactNode }) => <a href="/login">{children}</a>,
}));
vi.mock('@/components/AssistantReplyLink', () => ({
  useAssistantLinkNavigation: () => undefined,
  AssistantReplyLink: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
  AssistantReplyAnchor: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const timetable = [{ kind: 'timetable', schoolId: 'pu' }];

beforeEach(() => {
  resetGuideSession();
  personal.loaded = false;
  personal.error = '';
  personal.imported = { records: [] };
  personal.manual = null;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const lastTurn = () => within(screen.getAllByRole('article').at(-1)!);

it('waits for the saved timetable to finish loading before answering a timetable question', async () => {
  // Asked from the home page: the question arrives before the device's records are read.
  queueGuideQuestion('今天有什麼課');
  const view = render(<GuideConversation returnPath="/" />);
  await settle();
  // An unread timetable is not an empty one.
  expect(screen.queryByText(/這台裝置還沒有你的課表/)).toBeNull();
  expect(screen.queryByText('資料結構')).toBeNull();

  personal.loaded = true;
  personal.manual = timetable;
  view.rerender(<GuideConversation returnPath="/" />);
  await settle();
  expect(lastTurn().getByText('今天有什麼課', { exact: true })).toBeTruthy();
  expect(lastTurn().getByText('今天有 1 堂課：')).toBeTruthy();
  expect(lastTurn().getByText('資料結構')).toBeTruthy();
  expect(lastTurn().getByText('10:10–12:00 · 主顧樓 301')).toBeTruthy();
  expect(screen.queryByText(/這台裝置還沒有你的課表/)).toBeNull();
});

it('answers at once when the records are already loaded, and says so when there is no timetable', async () => {
  personal.loaded = true;
  queueGuideQuestion('今天有什麼課');
  render(<GuideConversation returnPath="/" />);
  await settle();
  expect(lastTurn().getByText(/這台裝置還沒有你的課表/)).toBeTruthy();
  expect(lastTurn().getByRole('link', { name: '匯入我的課表' })).toBeTruthy();
});

it('gives up on records that never load instead of leaving the question unanswered', async () => {
  vi.useFakeTimers();
  queueGuideQuestion('今天有什麼課');
  render(<GuideConversation returnPath="/" />);
  await settle();
  expect(screen.queryByText(/課表現在讀不到/)).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
  expect(lastTurn().getByText(/這台裝置的課表現在讀不到/)).toBeTruthy();
  expect(screen.queryByText(/這台裝置還沒有你的課表/)).toBeNull();
});
