import { fireEvent, render, screen } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import CommunityPage from './page';

const { privateReader, route, replace } = vi.hoisted(() => ({
  privateReader: vi.fn(({ children }: { children: ReactNode }) => children),
  route: { ready: false, tab: 'buddy', campus: 'all' },
  replace: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
  useSearchParams: () => new URLSearchParams({ tab: route.tab, campus: route.campus }),
}));
vi.mock('./_components/BoardsTab', () => ({ BoardsTab: () => <p>看板內容</p> }));
vi.mock('./_components/RealtimeTab', () => ({ RealtimeTab: () => null }));
vi.mock('./_components/StudyBuddyTab', () => ({
  StudyBuddyTab: () => {
    const [draft, setDraft] = useState('');
    return (
      <button type="button" onClick={() => setDraft('保留的草稿')}>
        草稿{draft}
      </button>
    );
  },
}));

vi.mock('@/lib/useBrowsingSchoolPageContext', () => ({
  useBrowsingSchoolPageContext: () => ({
    schoolId: 'unavailable-campus',
    schoolName: '',
    schoolSearch: '?campus=all',
    ready: route.ready,
    requiresSchoolSelection: !route.ready,
  }),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/components/SchoolScopePlaceholder', () => ({
  SchoolScopePlaceholder: () => <p>選擇校內交流的校園</p>,
}));
vi.mock('./_components/CommunityAccess', () => ({ CommunityAccess: privateReader }));

it('the campus feed moves to 交流 and keeps the campus scope', () => {
  route.tab = 'feed';
  route.campus = 'nthu';
  render(<CommunityPage />);
  expect(replace).toHaveBeenCalledWith('/connect?campus=nthu&tab=campus');
  expect(privateReader).not.toHaveBeenCalled();
  route.tab = 'buddy';
  route.campus = 'all';
});

it('offers cross-campus public exchange before choosing a school without opening private readers', () => {
  render(<CommunityPage />);
  expect(screen.getByRole('link', { name: '前往公開交流' }).getAttribute('href')).toBe('/social?campus=all');
  expect(screen.getByText('選擇校內交流的校園')).toBeTruthy();
  expect(screen.queryByText('先逛跨校公開交流')).toBeNull();
  expect(screen.queryByText(/不需要先選學校/)).toBeNull();
  expect(privateReader).not.toHaveBeenCalled();
});

it('unmounts the learning tab across community tab changes', () => {
  route.ready = true;
  route.tab = 'buddy';
  const view = render(<CommunityPage />);
  expect(screen.queryByRole('link', { name: '發表貼文' })).toBeNull();
  expect(screen.queryByRole('navigation', { name: '延伸交流服務' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '草稿' }));
  route.tab = 'boards';
  view.rerender(<CommunityPage />);
  expect(screen.getByText('看板內容')).toBeTruthy();
  expect(screen.queryByText('草稿保留的草稿')).toBeNull();
  route.tab = 'buddy';
  view.rerender(<CommunityPage />);
  expect(screen.getByRole('button', { name: '草稿' })).toBeTruthy();
});
