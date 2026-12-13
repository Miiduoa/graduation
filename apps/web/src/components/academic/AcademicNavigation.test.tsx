import { SchoolLmsReadonlyProvider } from '@/components/SchoolLmsReadonlyProvider';
import { TronClassIntegrationProvider } from '@/components/SchoolLmsReadonlyProvider';
import { TronClassConnectProvider } from '@/components/TronClassConnectProvider';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SiteShell } from '@/components/SiteShell';
import { ACADEMIC_LMS_SECTIONS, ACADEMIC_SECTIONS, TRONCLASS_SECTION } from '@/lib/academicSections';

const navigation = vi.hoisted(() => ({
  pathname: '/grades' as string | null,
  search: 'schoolId=pu&campus=pu',
  schoolId: 'pu' as string | null,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(navigation.search),
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => ({
    selectedSchool: navigation.schoolId ? { id: navigation.schoolId } : null,
    loading: false,
    catalogStatus: 'ready',
  }),
}));
vi.mock('@/components/AppHeader', () => ({ AppHeader: () => null }));
vi.mock('@/components/OfflineBanner', () => ({ OfflineBanner: () => null }));
vi.mock('@/components/PWAInstallBanner', () => ({ PWAInstallBanner: () => null }));
vi.mock('@/components/UpdateBanner', () => ({ UpdateBanner: () => null }));
vi.mock('@/components/SiteFooter', () => ({ SiteFooter: () => null }));

beforeEach(() => {
  navigation.pathname = '/grades';
  navigation.search = 'schoolId=pu&campus=pu';
  navigation.schoolId = 'pu';
});

function renderShell(enabled = true, integrated = false, connect = false) {
  return render(
    <SchoolLmsReadonlyProvider enabled={enabled} integrationEnabled={integrated}>
      <TronClassConnectProvider enabled={connect}>
        <SiteShell title="目前頁面">
          <p>此頁內容</p>
        </SiteShell>
      </TronClassConnectProvider>
    </SchoolLmsReadonlyProvider>,
  );
}

function destination(label: string) {
  const nav = screen.getByRole('navigation', { name: '課務導覽' });
  return new URL(
    within(nav).getByRole('link', { name: label }).getAttribute('href')!,
    'https://campus.local',
  );
}

const enabledLabels = [
  ...ACADEMIC_SECTIONS.map((section) => section.label),
  ...ACADEMIC_LMS_SECTIONS.map((section) => section.label),
  '課業助理',
  '匯入資料',
];

const defaultLabels = [
  ...ACADEMIC_SECTIONS.map((section) => section.label),
  ACADEMIC_LMS_SECTIONS[0].label,
  '課業助理',
  '匯入資料',
];

it.each([
  ['/timetable', '課表', 'timetable'],
  ['/classroom', '課程與作業', 'timetable'],
  ['/classroom/course/cs101', '課程與作業', 'timetable'],
  ['/classroom/material-bookmarks', '課程與作業', 'timetable'],
  ['/school-courses', '校方課程', 'timetable'],
  ['/tronclass', '玩課雲課程', 'timetable'],
  ['/school-lms', '校方作業與教材', 'timetable'],
  ['/school-lms/homework/10001/20001', '校方作業與教材', 'timetable'],
  ['/grades', '成績', 'grades'],
  ['/credit-planner', '學分規劃', 'grades'],
  ['/credit-planner/review', '學分規劃', 'grades'],
  ['/calendar', '行事曆', 'events'],
  ['/import', '匯入資料', 'timetable'],
])(
  'adds one shared academic navigation on %s with the current page identified',
  (pathname, label, kind) => {
    navigation.pathname = pathname;
    renderShell(true);
    const nav = screen.getByRole('navigation', { name: '課務導覽' });
    const links = within(nav).getAllByRole('link');
    // On its own page the workspace stays in the strip and replaces the read-only entrance.
    expect(links.map((link) => link.textContent)).toEqual(pathname === '/tronclass'
      ? [...ACADEMIC_SECTIONS.map((section) => section.label), '玩課雲課程',
        ACADEMIC_LMS_SECTIONS[0].label, '課業助理', '匯入資料']
      : enabledLabels);
    expect(links.filter((link) => link.getAttribute('aria-current') === 'page')).toEqual([
      within(nav).getByRole('link', { name: label }),
    ]);
    expect(destination('匯入資料').searchParams.get('kind')).toBe(kind);
    if (label === '課程與作業') expect(destination(label).pathname).toBe('/classroom');
    expect(screen.getByText('此頁內容')).toBeTruthy();
  },
);

it.each([
  '/course/cs101',
  '/course/cs101/attendance',
  '/teacher/course/cs101',
  '/teacher/course/cs101/attendance',
  '/teacher/course/cs101/gradebook',
  '/groups',
  '/groups/group-123',
  '/groups/group-123/assignments',
  '/groups/group-123/clubhouse',
  '/groups/group-123/club-other',
])('keeps school workspace %s out of the Google course navigation and return flow', (pathname) => {
  navigation.pathname = pathname;
  renderShell(true);
  expect(screen.queryByRole('navigation', { name: '課務導覽' })).toBeNull();
  expect(screen.queryByRole('link', { name: '課程與作業' })).toBeNull();
  expect(screen.getByText('此頁內容')).toBeTruthy();
});

it('uses the current campus selection and passes only destination-specific context', () => {
  navigation.schoolId = 'nthu';
  navigation.search =
    'school=PU&schoolId=pu&campus=pu&term=115%7C2&tab=feedback&token=private&year=115&semester=2';
  renderShell(true);
  const nav = screen.getByRole('navigation', { name: '課務導覽' });
  for (const link of within(nav).getAllByRole('link')) {
    const url = new URL(link.getAttribute('href')!, 'https://campus.local');
    expect(url.searchParams.get('schoolId')).toBe('nthu');
    expect(url.searchParams.get('campus')).toBe('nthu');
    expect(url.searchParams.get('school')).toBe('NTHU');
    expect(url.searchParams.has('token')).toBe(false);
    // 成績 always opens its first segment; the incoming feedback tab is not carried over.
    expect(url.searchParams.get('tab')).toBe(url.pathname === '/grades' ? 'semester' : null);
    expect(url.searchParams.has('year')).toBe(false);
    expect(url.searchParams.has('semester')).toBe(false);
    expect(url.searchParams.get('term')).toBe(url.pathname === '/timetable' ? '115|2' : null);
  }
  expect(destination('匯入資料').searchParams.get('kind')).toBe('grades');
});

it('keeps the study assistant out of the section list because it leaves 課務', () => {
  renderShell(true);
  const nav = screen.getByRole('navigation', { name: '課務導覽' });
  const sections = within(within(nav).getByRole('list')).getAllByRole('link');
  expect(sections.map((link) => link.textContent)).not.toContain('課業助理');
  expect(sections.map((link) => link.textContent)).not.toContain('匯入資料');
  const assistant = destination('課業助理');
  expect(assistant.pathname).toBe('/ai-assistant');
  expect(assistant.searchParams.get('taskProfile')).toBe('student');
  expect(assistant.searchParams.get('q')).toBe('幫我整理接下來要準備的課程與作業');
  expect(within(nav).getByRole('link', { name: '課業助理' }).hasAttribute('aria-current')).toBe(false);
});

it('opens 成績 on its 本學期 segment', () => {
  navigation.pathname = '/timetable';
  renderShell(true);
  expect(destination('成績').pathname).toBe('/grades');
  expect(destination('成績').searchParams.get('tab')).toBe('semester');
});

it('retains the requested import kind and respects all-campuses selection', () => {
  navigation.pathname = '/import';
  navigation.schoolId = null;
  navigation.search = 'kind=events&schoolId=pu&campus=pu';
  renderShell(true);
  expect(destination('匯入資料').searchParams.get('kind')).toBe('events');
  expect(destination('匯入資料').searchParams.get('campus')).toBe('all');
  expect(destination('課表').searchParams.has('schoolId')).toBe(false);
});

it.each(['115|2', '2026|暑修', 'manual'])('retains the established timetable term %s', (term) => {
  navigation.search = new URLSearchParams({ term }).toString();
  renderShell(true);
  expect(destination('課表').searchParams.get('term')).toBe(term);
});

it.each(['invalid', '115|', '115|1|2'])('does not forward an invalid timetable term %s', (term) => {
  navigation.search = new URLSearchParams({ term }).toString();
  renderShell(true);
  expect(destination('課表').searchParams.has('term')).toBe(false);
});

it.each([
  '/admin',
  '/teacher',
  '/teacher/course',
  '/teacher/course-other/cs101',
  '/classroom/grades',
  '/classroom/account',
  '/classroom/account/settings',
  '/classroom/login',
  '/classroom/login/callback',
  '/classroom/coursework-other',
  '/course-other/cs101',
  '/groups-other',
  '/groups/club-123/club',
  '/groups/club-123/club/overview',
  '/groups/club-123/club/members',
  '/timetable/s/shared',
  '/grades-other',
  '/life',
  null,
])('does not add academic navigation on %s', (pathname) => {
  navigation.pathname = pathname;
  renderShell(true);
  expect(screen.queryByRole('navigation', { name: '課務導覽' })).toBeNull();
  expect(screen.getByText('此頁內容')).toBeTruthy();
});

it.each([false, true])('opens the bound workspace from academic navigation with legacy enabled=%s', (legacy) => {
  navigation.pathname = '/tronclass';
  renderShell(legacy, true);
  expect(destination('玩課雲課程').pathname).toBe('/tronclass');
  expect(destination('玩課雲課程').searchParams.get('campus')).toBe('pu');
  expect(screen.getByRole('link', { name: '玩課雲課程' }).getAttribute('aria-current')).toBe('page');
  expect(screen.queryByRole('link', { name: '校方作業與教材' })).toBeNull();
  expect(destination('校方課程').pathname).toBe('/school-courses');
});

it('lets a course workspace keep its own content navigation without repeating the academic strip', () => {
  navigation.pathname = '/tronclass';
  render(
    <SchoolLmsReadonlyProvider enabled integrationEnabled>
      <SiteShell title="玩課雲課程" showAcademicNavigation={false}>
        <button type="button">返回課程清單</button>
      </SiteShell>
    </SchoolLmsReadonlyProvider>,
  );
  expect(screen.queryByRole('navigation', { name: '課務導覽' })).toBeNull();
  expect(screen.getByRole('heading', { name: '玩課雲課程', level: 1 })).toBeTruthy();
  expect(screen.getByRole('button', { name: '返回課程清單' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '課務' }).getAttribute('href')).toBe('/classroom?schoolId=pu&campus=pu&school=PU');
});

it('uses the selected school even if the incoming URL mentions Providence', () => {
  navigation.schoolId = 'nthu';
  renderShell(true, true);
  expect(screen.queryByRole('link', { name: '玩課雲課程' })).toBeNull();
  expect(destination('校方作業與教材').searchParams.get('campus')).toBe('nthu');
});

it('hides readonly homework navigation by default and keeps shared labels', () => {
  renderShell(false);
  expect(screen.queryByRole('link', { name: '校方作業與教材' })).toBeNull();
  expect(screen.queryByRole('link', { name: '作業與教材' })).toBeNull();
  const nav = screen.getByRole('navigation', { name: '課務導覽' });
  expect(
    within(nav)
      .getAllByRole('link')
      .map((link) => link.textContent),
  ).toEqual(defaultLabels);
  expect(destination('課表').pathname).toBe('/timetable');
  expect(destination('課程與作業').pathname).toBe('/classroom');
  expect(screen.queryByRole('link', { name: '玩課雲課程' })).toBeNull();
  expect(destination('校方課程').pathname).toBe('/school-courses');
});

it('hides the TronClass connect entry from guests and when the workspace is off', () => {
  renderShell(true, false);
  expect(screen.queryByRole('link', { name: '玩課雲課程' })).toBeNull();
  expect(destination('課表').pathname).toBe('/timetable');
});

it('shows the TronClass connect entry for an eligible student', () => {
  renderShell(true, true);
  expect(destination('玩課雲課程').pathname).toBe('/tronclass');
  expect(destination('校方課程').pathname).toBe('/school-courses');
});

it('keeps the later connect entry when the workspace is not open, and drops it once 玩課雲課程 is in the strip', () => {
  const view = renderShell(false, false, true);
  expect(destination(TRONCLASS_SECTION.label).pathname).toBe('/tronclass');
  expect(screen.getAllByRole('link', { name: '玩課雲課程' })).toHaveLength(1);
  view.unmount();
  renderShell(false, true, true);
  expect(destination('玩課雲課程').pathname).toBe('/tronclass');
  expect(screen.getAllByRole('link', { name: TRONCLASS_SECTION.label })).toHaveLength(1);
});

it('links the PU workspace from the strip and retires the duplicate read-only entrance', () => {
  render(
    <TronClassIntegrationProvider enabled>
      <SchoolLmsReadonlyProvider enabled>
        <SiteShell title="目前頁面">
          <p>此頁內容</p>
        </SiteShell>
      </SchoolLmsReadonlyProvider>
    </TronClassIntegrationProvider>,
  );
  expect(destination('玩課雲課程').pathname).toBe('/tronclass');
  expect(destination('校方課程').pathname).toBe('/school-courses');
  expect(screen.queryByRole('link', { name: '校方作業與教材' })).toBeNull();
});

it('marks the workspace as the current academic section on its own page', () => {
  navigation.pathname = '/tronclass';
  render(
    <TronClassIntegrationProvider enabled>
      <SiteShell title="TronClass">
        <p>此頁內容</p>
      </SiteShell>
    </TronClassIntegrationProvider>,
  );
  const nav = screen.getByRole('navigation', { name: '課務導覽' });
  expect(within(nav).getByRole('link', { name: '玩課雲課程' }).getAttribute('aria-current')).toBe('page');
});

describe('academic strip visibility', () => {
  let width: number;
  let textScale: number;
  const observers: Array<{
    update: () => void;
    observed: Element[];
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];
  const linkWidths = [60, 110, 60, 96, 82, 96, 110, 138];

  function bounds(left: number, width: number): DOMRect {
    return {
      x: left,
      y: 80,
      left,
      top: 80,
      width,
      height: 44,
      right: left + width,
      bottom: 124,
      toJSON: () => ({}),
    };
  }

  function strip() {
    return within(screen.getByRole('navigation', { name: '課務導覽' })).getByRole('list');
  }

  function expectVisible(link: HTMLElement) {
    const viewport = strip().getBoundingClientRect();
    const target = link.getBoundingClientRect();
    expect(target.left).toBeGreaterThanOrEqual(viewport.left);
    expect(target.right).toBeLessThanOrEqual(viewport.right);
  }

  beforeEach(() => {
    width = 278;
    textScale = 1;
    observers.length = 0;
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.tagName === 'UL' ? width : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.tagName === 'UL'
        ? linkWidths.reduce((total, item) => total + item * textScale + 2, 12)
        : 0;
    });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      if (this.tagName === 'UL') return bounds(20, width);
      const list = this.closest('ul');
      if (this.tagName === 'A' && list) {
        const index = [...list.querySelectorAll('a')].indexOf(this as HTMLAnchorElement);
        const start = linkWidths
          .slice(0, index)
          .reduce((total, item) => total + item * textScale + 2, 6);
        return bounds(20 + start - list.scrollLeft, linkWidths[index] * textScale);
      }
      return bounds(0, 0);
    });
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observed: Element[] = [];
        disconnect = vi.fn();
        constructor(callback: ResizeObserverCallback) {
          observers.push({
            update: () => callback([], this as unknown as ResizeObserver),
            observed: this.observed,
            disconnect: this.disconnect,
          });
        }
        observe(element: Element) {
          this.observed.push(element);
        }
      },
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('reveals a directly opened final section without moving page scroll or focus', () => {
    navigation.pathname = '/school-lms';
    const reading = document.createElement('button');
    reading.textContent = '目前閱讀位置';
    document.body.append(reading);
    reading.focus();
    const pageScroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    renderShell();
    expect(strip().scrollLeft).toBeGreaterThan(0);
    expectVisible(screen.getByRole('link', { name: '校方作業與教材' }));
    expect(document.activeElement).toBe(reading);
    expect(pageScroll).not.toHaveBeenCalled();
    reading.remove();
  });

  it('keeps an already visible current section still', () => {
    navigation.pathname = '/timetable';
    renderShell();
    expect(strip().scrollLeft).toBe(0);
    expectVisible(screen.getByRole('link', { name: '課表' }));
    act(() => observers[0].update());
    expect(strip().scrollLeft).toBe(0);
  });

  it('reveals keyboard-focused links and preserves them when the strip resizes', () => {
    navigation.pathname = '/school-lms';
    renderShell();
    const link = screen.getByRole('link', { name: '學分規劃' });
    act(() => link.focus());
    expectVisible(link);
    width = 180;
    act(() => observers[0].update());
    expectVisible(link);
    expect(document.activeElement).toBe(link);
  });

  it('rechecks the current section after text grows and disconnects on unmount', () => {
    navigation.pathname = '/calendar';
    const view = renderShell(true, false, true);
    const observer = observers[0];
    expect(observer.observed).toContain(strip());
    expect(observer.observed.filter((element) => element.tagName === 'A')).toHaveLength(linkWidths.length);
    textScale = 2;
    act(() => observer.update());
    expectVisible(screen.getByRole('link', { name: '行事曆' }));
    view.unmount();
    expect(observer.disconnect).toHaveBeenCalledOnce();
  });

  it('uses a local resize fallback when ResizeObserver is unavailable', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    navigation.pathname = '/grades';
    renderShell();
    width = 180;
    fireEvent(window, new Event('resize'));
    expectVisible(screen.getByRole('link', { name: '成績' }));
  });
});
