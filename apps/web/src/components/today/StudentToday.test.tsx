import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { TODAY_COPY, type TodayClass, type TodayTodo } from '@campus/shared/src/pickNextAction';
import { StudentToday } from './StudentToday';
import styles from './StudentToday.module.css';

vi.mock('./TodayUnreadNotifications', () => ({
  TodayUnreadNotifications: ({ unsigned }: { unsigned: boolean }) => (
    <section data-testid="today-notifications">
      {unsigned ? '未讀通知需登入' : '未讀通知摘要'}
    </section>
  ),
}));

const now = new Date('2026-10-25T09:50:00+08:00');

function klass(overrides: Partial<TodayClass> = {}): TodayClass {
  return {
    id: 'class-db',
    title: '資料庫系統',
    location: '管理大樓 M302',
    startAt: Date.parse('2026-10-25T10:10:00+08:00'),
    endAt: Date.parse('2026-10-25T12:00:00+08:00'),
    courseId: 'cs-db',
    ...overrides,
  };
}

function todo(overrides: Partial<TodayTodo> = {}): TodayTodo {
  return {
    id: 'hw-3',
    title: '作業三 繳交',
    courseName: '資料庫系統',
    courseId: 'cs-db',
    dueAt: Date.parse('2026-10-25T23:59:00+08:00'),
    href: '/course/cs-db#assignment-hw-3',
    ...overrides,
  };
}

beforeEach(() => {
  window.scrollTo = vi.fn();
});

function todayElement(overrides: Partial<ComponentProps<typeof StudentToday>> = {}) {
  return (
    <StudentToday
      now={now}
      updatedAt={now}
      unsigned={false}
      skeleton={false}
      classes={[]}
      todos={[]}
      timetableStatus="ready"
      todosError=""
      lmsUnconnected={false}
      onRetryTimetable={vi.fn()}
      onRetryTodos={vi.fn()}
      importHref="/import?kind=timetable&campus=pu"
      weekHref="/timetable?campus=pu"
      timetableHref="/timetable?campus=pu"
      timetableSchoolId="pu"
      {...overrides}
    />
  );
}

function view(overrides: Partial<ComponentProps<typeof StudentToday>> = {}) {
  return render(todayElement(overrides));
}

it('interleaves classes and calendar entries without making a calendar event a course', () => {
  const events = ['13:00', '15:00', '16:00', '17:00'].map((time, i) => ({
    id: i === 0 ? 'class-db' : 'event-' + i,
    title: '讀書時段 ' + i,
    location: '圖書館',
    startAt: Date.parse(`2026-10-25T${time}:00+08:00`),
    endAt: Date.parse(`2026-10-25T${time}:00+08:00`) + 3600000,
    allDay: false,
    href: '/calendar?campus=pu&eventId=' + i,
  }));
  view({
    classes: [
      klass(),
      klass({ id: 'other', title: '程式設計', startAt: events[0].endAt, endAt: events[1].startAt }),
    ],
    now: new Date('2026-10-25T08:00:00+08:00'),
    todos: [todo()],
    events,
  });
  const timeline = within(screen.getByTestId('today-classes'));
  const titles = () =>
    timeline
      .getAllByRole('listitem')
      .map((row) => row.querySelector('.' + styles.rowTitle)?.textContent);
  expect(titles()).toEqual(['資料庫系統', '讀書時段 0', '程式設計', '讀書時段 1']);
  expect(
    timeline.getByRole('link', { name: /讀書時段 0.*已加入.*圖書館/ }).getAttribute('href'),
  ).toBe(events[0].href);
  fireEvent.click(timeline.getByRole('button', { name: '再看 2 筆安排' }));
  expect(titles()).toHaveLength(6);
  fireEvent.click(timeline.getByRole('button', { name: '收起行程' }));
  expect(titles()).toHaveLength(4);
});

it('shows today’s calendar alongside unplaced school courses without suggesting an empty day', () => {
  view({
    schoolTimetable: <p>資料庫設計：上課時間待確認</p>,
    timetableStatus: 'empty',
    events: [{
      id: 'meeting',
      title: '專題討論',
      location: '圖書館',
      startAt: Date.parse('2026-10-25T13:00:00+08:00'),
      endAt: Date.parse('2026-10-25T14:00:00+08:00'),
      allDay: false,
      href: '/calendar?campus=pu&eventId=meeting',
    }],
  });
  const schedule = within(screen.getByTestId('today-classes'));
  expect(schedule.getByRole('heading', { name: '今天的時間' })).toBeTruthy();
  expect(schedule.getByRole('link', { name: /專題討論/ }).getAttribute('href')).toBe(
    '/calendar?campus=pu&eventId=meeting',
  );
  expect(schedule.getByText('資料庫設計：上課時間待確認')).toBeTruthy();
  expect(screen.queryByText(TODAY_COPY.emptyDay)).toBeNull();
  expect(screen.queryByText(TODAY_COPY.noTimetable)).toBeNull();
  expect(screen.queryByTestId('next-action')).toBeNull();
});

it('opens weekly planning only for the signed-in nuni workspace and keeps the campus context', () => {
  const nuni = {
    ...todo(),
    source: 'nuni' as const,
    kind: 'assignment' as const,
    href: '/classroom/course/cs-db#assignment-3',
  };
  const platformSession = { accountId: 'student', context: 'test' };
  const page = view({
    platformSession,
    todos: [nuni, { ...todo({ id: 'quiz', dueAt: null }), kind: 'quiz', source: 'nuni' }],
  });
  expect(screen.getByRole('link', { name: '安排這週' }).getAttribute('href')).toBe(
    '/classroom?workspace=tasks&campus=pu',
  );
  expect(screen.getByRole('link', { name: '待處理，全部' }).getAttribute('href')).toBe(
    '/classroom?workspace=tasks&task=all&campus=pu',
  );
  const schedule = within(screen.getByTestId('today-classes'));
  expect(schedule.getByRole('link', { name: '今天的時間，行事曆' }).getAttribute('href')).toBe(
    '/calendar?campus=pu',
  );
  expect(screen.getByRole('link', { name: /準備作業/ }).getAttribute('href')).toBe(nuni.href);
  expect(within(screen.getByTestId('today-work-list')).getByText('待作答')).toBeTruthy();
  page.rerender(todayElement({ platformSession, todos: [{ ...nuni, source: 'school' }] }));
  // Weekly planning keeps its existing entry; all coursework shares the task workspace.
  expect(
    new URL(screen.getByRole('link', { name: '安排這週' }).getAttribute('href')!, 'https://campus.local')
      .pathname,
  ).toBe('/ai-assistant');
  expect(screen.getByRole('link', { name: '待處理，全部' }).getAttribute('href')).toBe(
    '/classroom?workspace=tasks&task=all&campus=pu',
  );
  expect(screen.queryByRole('link', { name: '全部待辦' })).toBeNull();
  expect(screen.queryByRole('link', { name: '查看行事曆' })).toBeNull();
});

it.each([
  { label: 'nuni coursework', sources: ['nuni'] },
  { label: 'school coursework', sources: ['school'] },
  { label: 'mixed coursework', sources: ['school', 'nuni'] },
] as const)('opens all tasks directly for $label without losing the campus', ({ sources }) => {
  view({
    platformSession: { accountId: 'student', context: 'test' },
    campusSearch: 'school=PU&schoolId=pu&campus=pu',
    todos: sources.map((source, index) => ({ ...todo({ id: `task-${index}` }), source })),
  });
  const destination = new URL(
    screen.getByRole('link', { name: '待處理，全部' }).getAttribute('href')!,
    'https://campus.local',
  );
  expect(destination.pathname).toBe('/classroom');
  expect(Object.fromEntries(destination.searchParams)).toEqual({
    workspace: 'tasks', task: 'all', school: 'PU', schoolId: 'pu', campus: 'pu',
  });
});

it('keeps the course entry when a platform workspace has not been confirmed', () => {
  view({ todos: [{ ...todo(), source: 'school' }] });
  expect(screen.getByRole('link', { name: '待處理，全部' }).getAttribute('href')).toBe(
    '/classroom?campus=pu',
  );
});

it('keeps quiz details separate from assignments and requires confirmation for a late submission', () => {
  const quiz = { ...todo(), kind: 'quiz' as const, href: '/course/cs-db#quiz-3' };
  const page = view({ todos: [quiz] });
  expect(screen.getByRole('link', { name: /查看測驗/ }).getAttribute('href')).toBe(quiz.href);
  const late = { ...todo({ dueAt: now.getTime() - 1000 }), kind: 'assignment' as const };
  page.rerender(todayElement({ todos: [late] }));
  expect(screen.getByRole('link', { name: /查看作業要求/ }).getAttribute('href')).toBe(late.href);
  expect(screen.queryByText('前往補交')).toBeNull();
  page.rerender(todayElement({ todos: [{ ...late, acceptsLate: true }] }));
  expect(screen.getByRole('link', { name: /^前往補交：/ }).getAttribute('href')).toBe(
    late.href + '-submit',
  );
});

it('shows school work once in the same course task flow after loading', () => {
  const schoolWork = { ...todo({ title: '校方期末報告', href: '/classroom/school/12?campus=pu&homework=51' }), source: 'tronclass' as const };
  const schoolCoursework = <section aria-label="校方待辦測試"><button>讀取校方待辦</button></section>;
  const result = view({ schoolCoursework, todos: [schoolWork], skeleton: true });
  const school = screen.getByRole('region', { name: '校方待辦測試' });
  result.rerender(todayElement({ schoolCoursework, todos: [schoolWork] }));
  expect(screen.getByRole('region', { name: '校方待辦測試' })).toBe(school);
  expect(screen.queryByText(TODAY_COPY.emptyDay)).toBeNull();
  expect(screen.getByRole('heading', { name: '待處理' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '加入 nuni 課程' })).toBeNull();
  expect(screen.getByRole('link', { name: '待處理，全部' }).getAttribute('href')).toBe(
    '/classroom?campus=pu',
  );
  expect(screen.getAllByText('校方期末報告')).toHaveLength(1);
  expect(screen.getByRole('link', { name: /校方期末報告/ }).getAttribute('href')).toBe(schoolWork.href);
  expect(screen.queryByRole('heading', { name: 'nuni 課程待辦' })).toBeNull();
});

it('shows school tasks without requiring a nuni course or completed timetable setup', () => {
  view({
    timetableStatus: 'empty',
    todos: [{ ...todo({ title: '校方報告' }), source: 'tronclass' }],
    timetableHref: '/timetable?campus=pu&token=private&q=old-search#old-position',
  });
  expect(screen.getByText('校方報告')).toBeTruthy();
  expect(screen.getByRole('link', { name: '今天的時間，行事曆' }).getAttribute('href')).toBe(
    '/calendar?campus=pu',
  );
  expect(screen.queryByRole('link', { name: '加入 nuni 課程' })).toBeNull();
  expect(screen.queryByRole('link', { name: '加入課程' })).toBeNull();
  expect(screen.queryByText(TODAY_COPY.emptyDay)).toBeNull();
});

it('does not claim the day is complete while school submission states are unresolved', () => {
  view({ classes: [klass({ startAt: now.getTime() - 120_000, endAt: now.getTime() - 60_000 })],
    todosError: '部分作業的繳交狀態尚未確認。' });
  expect(screen.queryByText(TODAY_COPY.allClassesDone)).toBeNull();
  expect(screen.getByText('部分資料還沒讀到，暫時無法確認下一件事。')).toBeTruthy();
});

it('drops school rows immediately when the verified binding changes, even with exit animations', () => {
  Object.defineProperty(Element.prototype, 'getAnimations', { configurable: true, value: () => [] });
  try {
    const schoolWork = { ...todo({ title: '離開帳號的作業' }), source: 'tronclass' as const };
    const page = view({ courseworkScopeKey: 'binding-a', classes: [klass()], todos: [schoolWork] });
    expect(screen.getByText('離開帳號的作業')).toBeTruthy();
    page.rerender(todayElement({ courseworkScopeKey: 'binding-unverified', classes: [klass()], todos: [] }));
    expect(screen.queryByText('離開帳號的作業')).toBeNull();
  } finally {
    Reflect.deleteProperty(Element.prototype, 'getAnimations');
  }
});

it("ignores a previous visit's saved position when opening Today", () => {
  sessionStorage.setItem('campus-today-scroll', '960');
  try {
    const result = view({ scopeKey: 'account-a:pu' });
    expect(screen.getByRole('heading', { name: '今天' })).toBeTruthy();
    expect(window.scrollTo).not.toHaveBeenCalled();

    result.rerender(todayElement({ scopeKey: 'account-b:ntnu', timetableSchoolId: 'ntnu' }));
    expect(window.scrollTo).not.toHaveBeenCalled();
    result.unmount();
  } finally {
    sessionStorage.removeItem('campus-today-scroll');
  }
});

it('leaves restored reading positions to the router without persisting them across accounts', () => {
  // The router may already have restored a history entry before this content mounts.
  const scrollY = Object.getOwnPropertyDescriptor(window, 'scrollY');
  Object.defineProperty(window, 'scrollY', { configurable: true, value: 480 });
  sessionStorage.removeItem('campus-today-scroll');
  try {
    const result = view({ scopeKey: 'account-a:pu', skeleton: true });
    result.rerender(todayElement({ scopeKey: 'account-a:pu', classes: [klass()] }));
    expect(window.scrollTo).not.toHaveBeenCalled();
    expect(window.scrollY).toBe(480);

    window.dispatchEvent(new Event('pagehide'));
    result.unmount();
    expect(sessionStorage.getItem('campus-today-scroll')).toBeNull();

    const nextAccount = view({ scopeKey: 'account-b:ntnu', timetableSchoolId: 'ntnu' });
    expect(window.scrollTo).not.toHaveBeenCalled();
    nextAccount.unmount();
  } finally {
    if (scrollY) Object.defineProperty(window, 'scrollY', scrollY);
    sessionStorage.removeItem('campus-today-scroll');
  }
});

it('shows the next class once in the timetable with a keyboard-accessible destination', () => {
  view({ classes: [klass()] });
  const row = screen.getByTestId('next-action');
  expect(within(screen.getByTestId('today-unified-flow')).getByTestId('next-action')).toBe(row);
  // The next class is the 「下一件事」 card; the timetable does not repeat it.
  expect(within(screen.getByTestId('today-classes')).queryByText('資料庫系統')).toBeNull();
  expect(within(screen.getByTestId('today-classes')).getByText('今天沒有其他課。')).toBeTruthy();
  expect(row.textContent).toContain(TODAY_COPY.nextClass);
  expect(row.textContent).toContain('10:10');
  expect(row.textContent).toContain('12:00');
  expect(row.textContent).toContain('管理大樓 M302');
  expect(screen.getAllByText('資料庫系統')).toHaveLength(1);
  const link = within(row).getByRole('link', { name: /資料庫系統.*看課程/ });
  expect(link.getAttribute('href')).toBe('/course/cs-db#week');
  expect(within(row).getAllByRole('link')).toHaveLength(2);
  expect(within(row).getByRole('link', { name: /^找教室：/ })).toBeTruthy();
  link.focus();
  expect(document.activeElement).toBe(link);
  expect(screen.queryByText(/為你推薦|智慧|AI 幫你/)).toBeNull();
});

it('keeps the first-screen workspace draft mounted while the day finishes loading', () => {
  const assistant = <input aria-label="助理草稿測試" defaultValue="" />;
  const result = view({ skeleton: true, assistant });
  const draft = screen.getByRole('textbox');
  fireEvent.change(draft, { target: { value: '下一堂課在哪裡？' } });
  result.rerender(todayElement({ classes: [klass()], assistant }));
  expect(screen.getByRole('textbox')).toBe(draft);
  expect(
    draft.compareDocumentPosition(screen.getByTestId('next-action')) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    draft.compareDocumentPosition(screen.getByTestId('today-classes')) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect((draft as HTMLInputElement).value).toBe('下一堂課在哪裡？');
});

it('keeps the actionable task ahead of the day without remounting an existing arrangement', () => {
  const onResume = vi.fn();
  const agent = (
    <button type="button" onClick={onResume}>
      核對未完成安排
    </button>
  );
  const assistant = <textarea aria-label="聊天" />;
  const result = view({ skeleton: true, agent, assistant });
  const button = screen.getByRole('button', { name: '核對未完成安排' });
  result.rerender(todayElement({ classes: [klass()], agent, assistant }));
  expect(screen.getByRole('button', { name: '核對未完成安排' })).toBe(button);
  const planner = screen.getByTestId('today-unified-flow');
  expect(screen.getAllByRole('textbox', { name: '聊天' })).toHaveLength(1);
  expect(
    screen.getByRole('textbox', { name: '聊天' }).compareDocumentPosition(planner) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(button.compareDocumentPosition(planner) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByTestId('today-assistance').contains(button)).toBe(true);
  fireEvent.click(button);
  expect(onResume).toHaveBeenCalledOnce();
});

it('keeps the task entry and existing arrangements before the day, optional home preferences after it, and keeps drafts', () => {
  const agent = <input aria-label="代辦測試" defaultValue="保留原本的安排" />;
  const assistant = <input aria-label="助理草稿測試" defaultValue="接著幫我找教室" />;
  const workspaces = <input aria-label="課務工作區" defaultValue="待處理的課務" />;
  const personalization = <section aria-label="個人化安排">生活與年級偏好</section>;
  const page = render(
    todayElement({ agent, assistant, workspaces, personalization, classes: [klass()] }),
  );
  const planning = screen.getByRole('textbox', { name: '代辦測試' });
  const conversation = screen.getByRole('textbox', { name: '助理草稿測試' });
  const courseWorkspace = screen.getByRole('textbox', { name: '課務工作區' });
  expect(screen.getByTestId('today-assistance').contains(planning)).toBe(true);
  expect(screen.getByTestId('today-workspace-entry').contains(conversation)).toBe(true);
  // Today adds no continuation region; the optional home preferences (首頁安排) stay after the day.
  expect(screen.queryByRole('region', { name: '安排與工作區' })).toBeNull();
  expect(
    screen.getByTestId('today-assistance').compareDocumentPosition(screen.getByRole('region', { name: '個人化安排' })) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    screen.getByTestId('today-unified-flow').compareDocumentPosition(screen.getByRole('region', { name: '個人化安排' })) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    conversation.compareDocumentPosition(screen.getByTestId('today-unified-flow')) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    screen.getByTestId('today-unified-flow').compareDocumentPosition(courseWorkspace) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  page.rerender(todayElement({ agent, assistant, workspaces, personalization, skeleton: true }));
  expect(screen.getByRole('textbox', { name: '代辦測試' })).toBe(planning);
  expect(screen.getByRole('textbox', { name: '助理草稿測試' })).toBe(conversation);
  expect(screen.getByRole('textbox', { name: '課務工作區' })).toBe(courseWorkspace);
  expect((conversation as HTMLInputElement).value).toBe('接著幫我找教室');
});

it('keeps immediate coursework before personalized suggestions and preserves the assistant draft', () => {
  const assistant = <input aria-label="助理草稿測試" defaultValue="請幫我安排今天" />;
  const personalization = <section aria-label="個人化安排">依年級與生活需求安排</section>;
  const result = view({ classes: [klass()], todos: [todo()], assistant, personalization });
  const next = screen.getByTestId('next-action');
  const suggestions = screen.getByRole('region', { name: '個人化安排' });
  expect(next.compareDocumentPosition(suggestions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const draft = screen.getByRole('textbox');
  result.rerender(
    todayElement({
      classes: [klass()],
      todos: [todo()],
      assistant,
      personalization: <section aria-label="個人化安排">改成期末準備</section>,
    }),
  );
  expect(screen.getByRole('textbox')).toBe(draft);
  expect((draft as HTMLInputElement).value).toBe('請幫我安排今天');
});

it('puts an actionable arrangement before the day, then school coursework, notifications and workspaces', () => {
  view({
    classes: [klass()],
    todos: [todo()],
    agent: <button type="button">找作業準備時間</button>,
    schoolCoursework: (
      <section aria-label="校方作業">
        <button>查看玩課雲作業</button>
      </section>
    ),
    assistant: <textarea aria-label="詢問助理" />,
    workspaces: (
      <nav aria-label="我的工作區">
        <a href="/classroom">課程空間</a>
      </nav>
    ),
  });
  const readingOrder = [
    screen.getByRole('textbox', { name: '詢問助理' }),
    screen.getByRole('button', { name: '找作業準備時間' }),
    screen.getByTestId('today-unified-flow'),
    screen.getByRole('region', { name: '校方作業' }),
    screen.getByTestId('today-notifications'),
    screen.getByRole('navigation', { name: '我的工作區' }),
  ];
  for (let index = 1; index < readingOrder.length; index += 1) {
    expect(
      readingOrder[index - 1].compareDocumentPosition(readingOrder[index]) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  }
  expect(screen.getByTestId('today-notifications').textContent).toBe('未讀通知摘要');
  expect(screen.getAllByRole('navigation', { name: '常用校園服務' })).toHaveLength(1);
  expect(screen.queryByTestId('today-conflict')).toBeNull();
  expect(screen.getByRole('link', { name: '課程空間' }).getAttribute('href')).toBe('/classroom');
});

it('puts an administrator\'s work right under the task entry, before the day', () => {
  view({
    classes: [klass()],
    todos: [todo()],
    assistant: <textarea aria-label="詢問助理" />,
    workspacesFirst: true,
    workspaces: (
      <nav aria-label="我的工作區">
        <a href="/admin">開啟平台管理</a>
      </nav>
    ),
  });
  const workspaces = screen.getByRole('navigation', { name: '我的工作區' });
  expect(
    screen.getByRole('textbox', { name: '詢問助理' }).compareDocumentPosition(workspaces) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    workspaces.compareDocumentPosition(screen.getByTestId('today-unified-flow')) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(screen.getAllByRole('navigation', { name: '我的工作區' })).toHaveLength(1);
});

it('puts a verified conflict before the task entry without replacing a draft when the conflict resolves', () => {
  const assistant = <input aria-label="助理草稿測試" defaultValue="幫我調整這個行程" />;
  const conflict = {
    classTitle: '資料庫系統',
    eventTitle: '小組討論',
    startAt: now.getTime(),
    endAt: now.getTime() + 30 * 60_000,
    href: '/calendar?campus=pu',
  };
  const result = view({ classes: [klass()], assistant, conflict });
  const card = screen.getByTestId('today-conflict');
  expect(card.textContent).toContain('資料庫系統');
  expect(card.textContent).toContain('小組討論');
  expect(within(card).getByRole('link').getAttribute('href')).toBe('/calendar?campus=pu');
  // No provenance caption under the warning (AGENTS.md).
  expect(card.textContent).not.toContain('來自你儲存的個人課表與行事曆');
  const draft = screen.getByRole('textbox', { name: '助理草稿測試' });
  expect(card.compareDocumentPosition(draft) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  result.rerender(todayElement({ classes: [klass()], assistant, conflict: null }));
  expect(screen.queryByTestId('today-conflict')).toBeNull();
  expect(screen.getByRole('textbox', { name: '助理草稿測試' })).toBe(draft);
  expect((draft as HTMLInputElement).value).toBe('幫我調整這個行程');
});

it('offers 安排這週 next to the title for a signed-in student only', () => {
  const page = view({ campusSearch: 'campus=pu' });
  const plan = screen.getByRole('link', { name: '安排這週' });
  const url = new URL(plan.getAttribute('href')!, 'https://campus.local');
  expect(url.pathname).toBe('/ai-assistant');
  expect(url.searchParams.get('q')).toBe('安排這週');
  expect(url.searchParams.get('campus')).toBe('pu');
  page.rerender(todayElement({ unsigned: true }));
  expect(screen.queryByRole('link', { name: '安排這週' })).toBeNull();
});

it('marks a class in progress and expands the rest of the day without leaving Today', () => {
  const classes = Array.from({ length: 6 }, (_, i) =>
    klass({
      id: 'class-' + i,
      title: '課程 ' + i,
      startAt: now.getTime() + (i - 1) * 3_600_000,
      endAt: now.getTime() + (i - 1) * 3_600_000 + 50 * 60_000,
    }),
  );
  view({ classes });
  const list = within(screen.getByTestId('today-classes'));
  const next = within(screen.getByTestId('next-action'));
  expect(next.getByText('上課中')).toBeTruthy();
  expect(next.getByRole('link', { name: /課程 1/ })).toBeTruthy();
  expect(list.queryByText('課程 1')).toBeNull();
  expect(list.queryByText('課程 0')).toBeNull();
  fireEvent.click(list.getByRole('button', { name: '再看 1 堂課' }));
  expect(list.getByRole('link', { name: /(?=.*課程 0)(?=.*已結束)/ })).toBeTruthy();
  expect(list.getByRole('link', { name: '今天的時間，行事曆' }).getAttribute('href')).toBe(
    '/calendar?campus=pu',
  );
  fireEvent.click(list.getByRole('button', { name: '收起課程' }));
  expect(list.queryByText('課程 0')).toBeNull();
});

it('labels an overnight deadline with its Taipei calendar day', () => {
  view({
    now: new Date('2026-10-25T22:00:00+08:00'),
    todos: [
      todo({
        dueAt: Date.parse('2026-10-26T08:00:00+08:00'),
      }),
    ],
  });
  expect(within(screen.getByTestId('next-action')).getByText('明天截止')).toBeTruthy();
  expect(
    screen.getByTestId('next-action').querySelector(`.${styles.rowDeadline}`)?.textContent,
  ).toBe('10/26 週一 08:00 截止');
});

it('orders the unified flow as next action, due work, classes, then notifications', () => {
  view({ classes: [klass()], todos: [todo()] });
  const flow = screen.getByTestId('today-unified-flow');
  const sections = within(flow)
    .getAllByRole('heading', { level: 2 })
    .map((heading) => heading.textContent);
  expect(sections.slice(0, 3)).toEqual(['下一件事', '今天的時間', '待處理']);
  expect(
    flow.compareDocumentPosition(screen.getByTestId('today-notifications')) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(within(flow).getByTestId('next-action').querySelector('a')?.getAttribute('href')).toBe(
    '/course/cs-db#week',
  );
  expect(within(flow).getByTestId('today-work-list').querySelector('a')?.getAttribute('href')).toBe(
    '/course/cs-db#assignment-hw-3',
  );
});

it('moves a guest timetable out of the side column after the last class ends', () => {
  const props = { unsigned: true, classes: [klass()] };
  const page = view(props);
  expect(screen.getByTestId('today-unified-flow').classList.contains(styles.boardColumns)).toBe(true);
  expect(screen.getByTestId('next-action')).toBeTruthy();

  page.rerender(todayElement({ ...props, now: new Date('2026-10-25T13:00:00+08:00') }));
  const flow = screen.getByTestId('today-unified-flow');
  expect(flow.classList.contains(styles.boardColumns)).toBe(false);
  expect(within(flow).queryByTestId('next-action')).toBeNull();
  expect(within(flow).queryByTestId('today-work')).toBeNull();
  expect(within(flow).getByText('已結束')).toBeTruthy();
  expect(flow.querySelector(`.${styles.slotTime}`)).toBe(flow.firstElementChild);
});

it('keeps the signed-in work and timetable columns when there are no due assignments', () => {
  view({ classes: [klass()], inProgress: <section>進行中的行程</section> });
  const flow = screen.getByTestId('today-unified-flow');
  expect(flow.classList.contains(styles.boardColumns)).toBe(true);
  expect(within(flow).getByTestId('today-work')).toBeTruthy();
  expect(within(flow).getByTestId('today-classes')).toBeTruthy();
  expect(within(flow).getByText('進行中的行程')).toBeTruthy();
});

it('does not reserve empty columns for setup with only work or only progress', () => {
  const page = view({ timetableStatus: 'empty' });
  let flow = screen.getByTestId('today-unified-flow');
  expect(flow.classList.contains(styles.boardColumns)).toBe(false);
  expect(within(flow).getByTestId('today-work')).toBeTruthy();
  expect(within(flow).queryByTestId('today-classes')).toBeNull();

  page.rerender(todayElement({
    timetableStatus: 'empty',
    lmsUnconnected: true,
    inProgress: <section>進行中的行程</section>,
  }));
  flow = screen.getByTestId('today-unified-flow');
  expect(flow.classList.contains(styles.boardColumns)).toBe(false);
  expect(flow.querySelector(`.${styles.slotWork}`)).toBeNull();
  expect(within(flow).getByText('進行中的行程')).toBeTruthy();
});

it('puts the due-work row before later classes and keeps one task with separate detail and submit links', () => {
  view({
    now: new Date('2026-10-25T08:00:00+08:00'),
    classes: [
      klass({
        startAt: Date.parse('2026-10-25T16:10:00+08:00'),
        endAt: Date.parse('2026-10-25T18:00:00+08:00'),
      }),
    ],
    todos: [todo()],
  });
  const row = screen.getByTestId('next-action');
  expect(within(screen.getByTestId('today-unified-flow')).getByTestId('next-action')).toBe(row);
  expect(
    row.compareDocumentPosition(screen.getByTestId('today-classes')) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(row.textContent).toContain(TODAY_COPY.dueToday);
  expect(screen.getAllByText('作業三 繳交')).toHaveLength(1);
  const headings = within(screen.getByTestId('today-unified-flow'))
    .getAllByRole('heading', { level: 2 })
    .map((heading) => heading.textContent);
  expect(headings.slice(0, 3)).toEqual(['下一件事', '今天的時間', '待處理']);
  const detail = within(row).getByRole('link', { name: '查看作業要求' });
  const submit = within(row).getByRole('link', { name: /^繼續準備作業：/ });
  expect(detail.getAttribute('href')).toBe('/course/cs-db#assignment-hw-3');
  expect(submit.getAttribute('href')).toBe('/course/cs-db#assignment-hw-3-submit');
  expect(detail.contains(submit)).toBe(false);
  detail.focus();
  expect(document.activeElement).toBe(detail);
  submit.focus();
  expect(document.activeElement).toBe(submit);
});

it('gives a guest one setup action and one sign-in instead of repeated locked sections', () => {
  view({ unsigned: true, timetableStatus: 'empty' });
  expect(screen.queryByText(TODAY_COPY.unsigned)).toBeNull();
  expect(screen.queryByTestId('today-work')).toBeNull();
  expect(screen.queryByTestId('today-notifications')).toBeNull();
  expect(screen.getByRole('link', { name: '登入查看作業與通知' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '匯入我的課表' }).getAttribute('href')).toBe(
    '/import?kind=timetable&campus=pu',
  );
});

it('replaces confirmed empty setup with one starting point while keeping signed-in notifications', () => {
  view({ timetableStatus: 'empty', lmsUnconnected: true });
  const start = screen.getByTestId('next-action');
  expect(within(start).getByRole('heading', { name: '建立第一份課表' })).toBeTruthy();
  expect(screen.getAllByRole('link', { name: '匯入我的課表' })).toHaveLength(1);
  expect(screen.getByRole('link', { name: '加入 nuni 課程' }).getAttribute('href')).toBe(
    '/classroom?campus=pu',
  );
  expect(screen.queryByRole('link', { name: /登入/ })).toBeNull();
  expect(screen.queryByTestId('today-classes')).toBeNull();
  expect(screen.queryByTestId('today-work')).toBeNull();
  // Signed-in setup keeps the unread notifications after the starting point.
  expect(
    start.compareDocumentPosition(screen.getByTestId('today-notifications')) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(screen.getByTestId('today-notifications').textContent).toBe('未讀通知摘要');
  expect(screen.getByRole('searchbox', { name: '搜尋校園服務' })).toBeTruthy();
  expect(screen.getAllByRole('navigation', { name: '常用校園服務' })).toHaveLength(1);
});

it('shows the school schedule without asking the student to import a first personal timetable', () => {
  view({ timetableStatus: 'empty', lmsUnconnected: true,
    schoolTimetable: <p>資料庫設計（週二 10:00）</p> });
  const timetable = within(screen.getByTestId('today-classes'));
  expect(timetable.getByText('資料庫設計（週二 10:00）')).toBeTruthy();
  expect(timetable.getByRole('heading', { name: '課表' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'TronClass 課表' })).toBeNull();
  expect(screen.queryByText('今天沒有排課。')).toBeNull();
  expect(screen.queryByRole('heading', { name: '建立第一份課表' })).toBeNull();
  expect(screen.queryByRole('link', { name: '匯入我的課表' })).toBeNull();
});

it('does not infer no classes today from an empty personal schedule while school times are unplaced', () => {
  view({ timetableStatus: 'ready', classes: [], todos: [], schoolTimetable: <p>資料庫設計：上課時間待確認</p> });
  expect(within(screen.getByTestId('today-classes')).getByText('資料庫設計：上課時間待確認')).toBeTruthy();
  expect(screen.queryByText('今天沒有排課。')).toBeNull();
  expect(screen.queryByRole('heading', { name: '今日課表' })).toBeNull();
});

it('keeps school times visible while allowing an unavailable personal timetable to recover', () => {
  const retry = vi.fn();
  view({ timetableStatus: 'error', onRetryTimetable: retry, schoolTimetable: <p>資料庫設計（週二 10:00）</p> });
  expect(within(screen.getByTestId('today-classes')).getByText('資料庫設計（週二 10:00）')).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain('個人課表暫時無法讀取');
  fireEvent.click(screen.getByRole('button', { name: '重新讀取個人課表' }));
  expect(retry).toHaveBeenCalledTimes(1);
});

it('keeps course information when only the personal timetable needs setup', () => {
  view({ timetableStatus: 'empty', lmsUnconnected: false });
  expect(screen.getByRole('link', { name: '匯入我的課表' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '加入 nuni 課程' })).toBeNull();
  // Existing-course users keep one way to the campus calendar during timetable setup.
  const calendars = screen.getAllByRole('link', { name: /行事曆/ });
  expect(calendars).toHaveLength(1);
  expect(calendars[0].getAttribute('href')).toBe('/calendar?campus=pu');
  expect(screen.getByTestId('today-work').textContent).toContain(
    '目前已讀取的課程中，沒有今日或即將到期的作業。',
  );
  expect(screen.getByTestId('today-notifications')).toBeTruthy();
});

it('does not turn partially loaded course data into onboarding or a claim of no assignments', () => {
  const result = view({ timetableStatus: 'empty', refreshing: true });
  expect(screen.queryByRole('region', { name: '建立第一份課表' })).toBeNull();
  expect(screen.queryByText('目前已讀取的課程中，沒有今日或即將到期的作業。')).toBeNull();
  expect(screen.getByText('正在確認作業與期限…')).toBeTruthy();
  result.rerender(todayElement({ timetableStatus: 'ready', refreshing: true }));
  expect(screen.queryByText(TODAY_COPY.emptyDay)).toBeNull();
  result.rerender(todayElement({ timetableStatus: 'empty', todos: [todo()] }));
  expect(screen.queryByRole('region', { name: '建立第一份課表' })).toBeNull();
  expect(screen.getByTestId('next-action').textContent).toContain('作業三 繳交');
  expect(screen.getByRole('link', { name: /^繼續準備作業：/ })).toBeTruthy();
});

it('keeps read failures recoverable instead of covering them with setup', () => {
  const retry = vi.fn();
  view({ timetableStatus: 'empty', todosError: '作業暫時讀不到', onRetryTodos: retry });
  expect(screen.queryByRole('region', { name: '建立第一份課表' })).toBeNull();
  expect(screen.getByRole('alert').textContent).toBe('作業暫時讀不到');
  fireEvent.click(screen.getByRole('button', { name: TODAY_COPY.retry }));
  expect(retry).toHaveBeenCalledOnce();
});

it('keeps confirmed setup links and keyboard focus while the same account refreshes', () => {
  const props = {
    timetableStatus: 'empty' as const,
    lmsUnconnected: true,
    courseDataResolved: true,
  };
  const result = view(props);
  const course = screen.getByRole('link', { name: '加入 nuni 課程' });
  const bus = screen.getByRole('link', { name: /查公車/ });
  course.focus();
  result.rerender(todayElement({ ...props, refreshing: true }));
  expect(screen.getByRole('link', { name: '加入 nuni 課程' })).toBe(course);
  expect(document.activeElement).toBe(course);
  expect(screen.getByRole('link', { name: /查公車/ })).toBe(bus);
  expect(screen.queryByTestId('today-work')).toBeNull();
  bus.focus();
  result.rerender(todayElement(props));
  expect(document.activeElement).toBe(bus);
});

it('keeps public services after real coursework and updates their campus without resetting the assistant', () => {
  const assistant = <input aria-label="接續草稿" defaultValue="稍後再問" />;
  const result = view({ classes: [klass()], assistant, campusSearch: 'campus=pu' });
  const draft = screen.getByRole('textbox', { name: '接續草稿' });
  const navigation = screen.getByRole('navigation', { name: '常用校園服務' });
  expect(
    navigation.compareDocumentPosition(screen.getByTestId('today-unified-flow')) &
      Node.DOCUMENT_POSITION_PRECEDING,
  ).toBeTruthy();
  expect(within(navigation).getAllByRole('link')).toHaveLength(4);
  result.rerender(
    todayElement({
      assistant,
      timetableStatus: 'empty',
      lmsUnconnected: true,
      campusSearch: 'school=NCHU&schoolId=nchu&campus=nchu',
      importHref: '/import?kind=timetable&campus=nchu',
      timetableHref: '/timetable?campus=nchu',
    }),
  );
  expect(screen.getByRole('textbox', { name: '接續草稿' })).toBe(draft);
  expect(screen.getAllByRole('navigation', { name: '常用校園服務' })).toHaveLength(1);
  const services = screen.getByRole('navigation', { name: '常用校園服務' });
  for (const link of within(services).getAllByRole('link')) {
    expect(link.getAttribute('href')).toContain('campus=nchu');
    expect(link.getAttribute('href')).not.toContain('campus=pu');
  }
});

it('opens the existing week for a guest without classes on Sunday instead of restarting setup', () => {
  view({ unsigned: true, timetableStatus: 'ready', classes: [], todos: [] });
  expect(screen.getByRole('heading', { name: '本週課表' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '建立第一份課表' })).toBeNull();
  expect(screen.getByRole('link', { name: '查看這週課表' }).getAttribute('href')).toBe(
    '/timetable?campus=pu',
  );
  expect(screen.getByRole('link', { name: /更新匯入紀錄/ }).getAttribute('href')).toBe(
    '/import?kind=timetable&campus=pu',
  );
});

it('limits the empty-day sentence to the sources already read and offers the week button', () => {
  view({ classes: [], todos: [], timetableStatus: 'ready' });
  expect(screen.getByText('目前已讀取的課表與課程中，沒有今天的排課或待交作業。')).toBeTruthy();
  expect(screen.queryByText(TODAY_COPY.emptyDay)).toBeNull();
  expect(screen.getByRole('link', { name: TODAY_COPY.viewWeek })).toBeTruthy();
});

it.each(['loading', 'empty', 'error', 'unsigned-scope'] as const)(
  'does not declare an empty day before the timetable is confirmed (%s)',
  (timetableStatus) => {
    view({ timetableStatus, classes: [], todos: [] });
    expect(screen.queryByText(TODAY_COPY.emptyDay)).toBeNull();
    expect(screen.queryByText('目前已讀取的課表與課程中，沒有今天的排課或待交作業。')).toBeNull();
    expect(screen.getByTestId('next-action').textContent?.trim()).not.toBe('');
  },
);

it('keeps a known task actionable while timetable data is still loading', () => {
  view({ timetableStatus: 'loading', todos: [todo()] });
  expect(screen.getByTestId('next-action').textContent).toContain('作業三 繳交');
  expect(screen.getByRole('link', { name: /^繼續準備作業：/ })).toBeTruthy();
  expect(screen.queryByText(TODAY_COPY.emptyDay)).toBeNull();
});

it('does not declare there are no assignments when the course platform is unconnected', () => {
  view({ timetableStatus: 'ready', lmsUnconnected: true });
  expect(screen.queryByText(TODAY_COPY.emptyDay)).toBeNull();
  expect(screen.getByRole('link', { name: '查看我的課程' }).getAttribute('href')).toBe(
    '/classroom?campus=pu',
  );
});

it('shows upcoming work due after 24 hours as the next assignment, not due today', () => {
  view({
    now: new Date('2026-10-25T02:00:00+08:00'),
    classes: [],
    todos: [todo({ dueAt: Date.parse('2026-10-28T23:59:00+08:00') })],
    timetableStatus: 'ready',
  });
  const card = screen.getByTestId('next-action');
  expect(card.textContent).toContain(TODAY_COPY.nextAssignment);
  expect(card.textContent).toContain('10/28 週三 23:59 截止');
  expect(card.textContent).not.toContain(TODAY_COPY.dueToday);
  expect(screen.getByRole('link', { name: /^繼續準備作業：/ })).toBeTruthy();
});

it('puts the earliest overdue item at the top of the work list with its deadline', () => {
  view({
    now: new Date('2026-10-25T02:00:00+08:00'),
    classes: [],
    todos: [
      todo({
        id: 'hw-new',
        title: '作業四 繳交',
        dueAt: Date.parse('2026-10-24T23:59:00+08:00'),
      }),
      todo({ dueAt: Date.parse('2026-10-23T23:59:00+08:00') }),
    ],
    timetableStatus: 'ready',
  });
  const card = screen.getByTestId('next-action');
  expect(card.textContent).toContain(TODAY_COPY.overdue);
  expect(card.textContent).toContain('作業三 繳交');
  expect(card.textContent).toContain(TODAY_COPY.overdueDays(2));
  expect(card.querySelector(`.${styles.overdue} .${styles.rowDeadline}`)?.textContent).toContain(
    TODAY_COPY.overdueDays(2),
  );
  expect(screen.queryByText(TODAY_COPY.emptyDay)).toBeNull();
  expect(screen.getByRole('link', { name: /^繼續準備作業：/ }).getAttribute('href')).toBe(
    '/course/cs-db#assignment-hw-3-submit',
  );
});

it('says today classes are done after the last period', () => {
  view({
    now: new Date('2026-10-25T13:00:00+08:00'),
    classes: [klass()],
    todos: [],
  });
  expect(screen.getByText(TODAY_COPY.allClassesDone)).toBeTruthy();
});

it('keeps other blocks when the timetable cannot be read', () => {
  const retry = vi.fn();
  view({ timetableStatus: 'error', todos: [todo()], onRetryTimetable: retry });
  expect(screen.getByText(TODAY_COPY.timetableUnavailable)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: TODAY_COPY.retry }));
  expect(retry).toHaveBeenCalledOnce();
  expect(screen.getAllByText('作業三 繳交').length).toBeGreaterThan(0);
});

it('does not pretend LMS is empty when it is not connected', () => {
  view({ lmsUnconnected: true, todos: [] });
  expect(screen.getByText(/尚未取得課程資料/)).toBeTruthy();
});

it('shows skeleton bones instead of a spinner', () => {
  view({ skeleton: true });
  expect(screen.getByTestId('today-skeleton')).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.queryByText(/載入中|讀取中/)).toBeNull();
});

it('opens the remaining tasks in place and keeps each original course destination', () => {
  view({
    todos: Array.from({ length: 5 }, (_, index) =>
      todo({
        id: `work-${index}`,
        title: `待辦 ${index + 1}`,
        href: `/course/cs-db#assignment-work-${index}`,
      }),
    ),
  });
  // The first task is the 「下一件事」 card; the list holds the other four.
  expect(within(screen.getByTestId('next-action')).getByText('待辦 1')).toBeTruthy();
  const list = within(screen.getByTestId('today-work-list'));
  expect(list.getAllByRole('link', { name: /待辦 \d/ })).toHaveLength(3);
  const expand = list.getByRole('button', { name: '還有 1 件' });
  expect(expand.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(expand);
  expect(list.getAllByRole('link', { name: /待辦 \d/ })).toHaveLength(4);
  expect(list.getByRole('link', { name: /待辦 5/ }).getAttribute('href')).toBe(
    '/course/cs-db#assignment-work-4',
  );
  fireEvent.click(list.getByRole('button', { name: '收起待辦' }));
  expect(list.getAllByRole('link', { name: /待辦 \d/ })).toHaveLength(3);
});

it('shows undated work and uses the platform task anchor on the focused task row', () => {
  const href = '/classroom/course/cw_123#assignment-final-report';
  view({ todos: [todo({ dueAt: null, href })] });
  expect(screen.queryByText(TODAY_COPY.emptyDay)).toBeNull();
  expect(screen.getAllByText(/未設截止時間/).length).toBeGreaterThan(0);
  const links = within(screen.getByTestId('next-action')).getAllByRole('link');
  // When the submit anchor is the task itself, the card offers it once.
  expect(links.map((link) => link.getAttribute('href'))).toEqual([href]);
});

it('renders even when session storage is blocked by the browser', () => {
  const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new DOMException('Blocked', 'SecurityError');
  });
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Blocked', 'SecurityError');
  });
  try {
    const page = view();
    expect(screen.getByRole('heading', { name: '今天' })).toBeTruthy();
    expect(() => page.unmount()).not.toThrow();
  } finally {
    read.mockRestore();
    write.mockRestore();
  }
});

it('updates a changed task payload without waiting for its identifier to change', () => {
  const page = view({ todos: [todo()] });
  page.rerender(
    todayElement({
      todos: [
        todo({
          title: '修正版作業',
          href: '/classroom/course/cw_123#assignment-revised',
          dueAt: Date.parse('2026-10-25T10:30:00+08:00'),
        }),
      ],
    }),
  );
  const card = screen.getByTestId('next-action');
  expect(card.textContent).toContain('修正版作業');
  expect(card.textContent).not.toContain('作業三 繳交');
  expect(card.textContent).toContain('10:30 截止・還剩 40 分鐘');
  expect(within(card).getByRole('link', { name: /^繼續準備作業：/ }).getAttribute('href')).toBe(
    '/classroom/course/cw_123#assignment-revised',
  );
});

it('updates the current class room and destination when the class identifier stays unchanged', () => {
  const page = view({ classes: [klass()] });
  page.rerender(todayElement({ classes: [klass({ location: '新教室 201', courseId: 'cs-new' })] }));
  const card = screen.getByTestId('next-action');
  expect(card.textContent).toContain('新教室 201');
  expect(card.textContent).not.toContain('管理大樓 M302');
  expect(
    within(card)
      .getByRole('link', { name: /看課程$/ })
      .getAttribute('href'),
  ).toBe('/course/cs-new#week');
  const mapHref = within(card)
    .getByRole('link', { name: '找教室：新教室 201' })
    .getAttribute('href');
  const map = new URL(mapHref!, 'https://campus.example');
  expect(map.searchParams.get('query')).toBe('新教室 201');
  expect(map.searchParams.get('schoolId')).toBe('pu');
});

it('keeps classroom navigation separate from course work and uses the timetable school in the unified schedule', () => {
  view({ timetableSchoolId: 'ncku', classes: [klass()] });
  const links = screen.getAllByRole('link', { name: '找教室：管理大樓 M302' });
  expect(links).toHaveLength(1);
  for (const link of links) {
    const url = new URL(link.getAttribute('href')!, 'https://campus.example');
    expect(url.pathname).toBe('/map');
    expect(url.searchParams.get('schoolId')).toBe('ncku');
    expect(url.searchParams.get('query')).toBe('管理大樓 M302');
    expect(link.parentElement?.closest('a, button')).toBeNull();
    expect(link.getAttribute('tabindex')).not.toBe('-1');
  }
  expect(screen.getByRole('link', { name: /資料庫系統.*看課程/ }).getAttribute('href')).toBe(
    '/course/cs-db#week',
  );
});

it.each([undefined, null, 'personal', 'all'])(
  'does not infer a map school from a timetable URL or account (%s)',
  (timetableSchoolId) => {
    view({ timetableSchoolId, classes: [klass()] });
    expect(screen.queryByRole('link', { name: /^找教室：/ })).toBeNull();
  },
);

it('does not offer a classroom destination for a blank room or unconfirmed timetable', () => {
  const page = view({ classes: [klass({ location: '  ' })] });
  expect(screen.queryByRole('link', { name: /^找教室：/ })).toBeNull();
  page.rerender(todayElement({ timetableStatus: 'loading', classes: [klass()] }));
  expect(screen.queryByRole('link', { name: /^找教室：/ })).toBeNull();
});

it('drops the previous action immediately on sign-out and on a different account or school scope', () => {
  const page = view({ scopeKey: 'account-a:pu', classes: [klass({ title: 'A 的私人課程' })] });
  page.rerender(
    todayElement({ scopeKey: 'account-b:pu', classes: [klass({ title: 'B 的私人課程' })] }),
  );
  expect(screen.getByTestId('next-action').textContent).toContain('B 的私人課程');
  expect(screen.queryByText('A 的私人課程')).toBeNull();
  page.rerender(
    todayElement({ scopeKey: 'account-b:nthu', todos: [todo({ title: '新校園待辦' })] }),
  );
  expect(screen.getByTestId('next-action').textContent).toContain('新校園待辦');
  expect(screen.queryByText('B 的私人課程')).toBeNull();
  page.rerender(
    todayElement({ scopeKey: 'account-b:nthu', unsigned: true, todos: [], classes: [] }),
  );
  expect(screen.queryByTestId('next-action')).toBeNull();
  expect(screen.getByRole('link', { name: '登入查看作業與通知' })).toBeTruthy();
  expect(screen.queryByTestId('today-work')).toBeNull();
  expect(screen.queryByText('新校園待辦')).toBeNull();
});

it('replaces the focused task immediately when the open work changes in the same scope', () => {
  const page = view({ scopeKey: 'account-a:pu', todos: [todo()] });
  page.rerender(
    todayElement({
      scopeKey: 'account-a:pu',
      todos: [todo({ id: 'hw-new', title: '下一份作業', href: '/course/cs-db#assignment-hw-new' })],
    }),
  );
  const row = screen.getByTestId('next-action');
  expect(row.textContent).toContain('下一份作業');
  expect(screen.queryByText('作業三 繳交')).toBeNull();
  expect(within(row).getByRole('link', { name: /^繼續準備作業：/ }).getAttribute('href')).toBe(
    '/course/cs-db#assignment-hw-new-submit',
  );
});

it('keeps an imminent lesson first when there is also a deadline today', () => {
  view({ classes: [klass()], todos: [todo()] });
  const flow = screen.getByTestId('today-unified-flow');
  const headings = within(flow).getAllByRole('heading', { level: 2 });
  expect(headings.slice(0, 3).map((heading) => heading.textContent)).toEqual([
    '下一件事',
    '今天的時間',
    '待處理',
  ]);
  const next = within(screen.getByTestId('next-action'));
  expect(next.getByRole('link', { name: /資料庫系統/ }).getAttribute('href')).toBe(
    '/course/cs-db#week',
  );
  expect(next.queryByText('作業三 繳交')).toBeNull();
  expect(within(screen.getByTestId('today-work-list')).getByText('作業三 繳交')).toBeTruthy();
  expect(screen.getAllByText('作業三 繳交')).toHaveLength(1);
});

it('keeps the selected due-soon task visible ahead of older overdue work', () => {
  view({
    todos: [
      todo({ id: 'old-work', title: '較早逾期待辦', dueAt: now.getTime() - 86_400_000 }),
      todo({ id: 'due-soon', title: '即將截止待辦', dueAt: now.getTime() + 3_600_000 }),
    ],
  });
  const row = screen.getByTestId('next-action');
  expect(row.textContent).toContain('即將截止待辦');
  expect(
    row.compareDocumentPosition(screen.getByTestId('today-work-list')) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  const list = within(screen.getByTestId('today-work-list'));
  expect(list.getAllByRole('link', { name: /待辦/ })[0].textContent).toContain('較早逾期待辦');
  expect(screen.getAllByText('較早逾期待辦')).toHaveLength(1);
  expect(screen.getAllByText('即將截止待辦')).toHaveLength(1);
});

it('keeps an assignment and quiz with the same legacy ID visible and focuses only the selected work', () => {
  const assignment = todo({
    id: 'cs-db:shared',
    title: '同識別碼作業',
    dueAt: now.getTime() + 7_200_000,
    href: '/classroom/course/cs-db#assignment-shared',
  });
  const quiz = todo({
    ...assignment,
    title: '同識別碼測驗',
    dueAt: now.getTime() + 3_600_000,
    href: '/classroom/course/cs-db#quiz-shared',
  });
  const page = view({ todos: [assignment, quiz] });
  const list = () => within(screen.getByTestId('today-work-list'));
  const next = () => within(screen.getByTestId('next-action'));
  expect(
    list()
      .getByRole('link', { name: /同識別碼作業/ })
      .getAttribute('href'),
  ).toBe(assignment.href);
  expect(
    next()
      .getByRole('link', { name: /同識別碼測驗/ })
      .getAttribute('href'),
  ).toBe(quiz.href);
  expect(screen.getAllByTestId('next-action')).toHaveLength(1);
  expect(next().queryByText(assignment.title)).toBeNull();
  expect(next().getByRole('link', { name: /^繼續準備作業：/ }).getAttribute('href')).toBe(
    quiz.href,
  );

  page.rerender(
    todayElement({ todos: [{ ...assignment, dueAt: now.getTime() + 1_800_000 }, quiz] }),
  );
  expect(screen.getAllByTestId('next-action')).toHaveLength(1);
  expect(next().getByText(assignment.title)).toBeTruthy();
  expect(next().queryByText(quiz.title)).toBeNull();
  expect(next().getByRole('link', { name: /^繼續準備作業：/ }).getAttribute('href')).toBe(
    assignment.href,
  );
  expect(list().getByRole('link', { name: /同識別碼測驗/ })).toBeTruthy();
});

it('keeps one welcome area without duplicate login copy when the guest campus changes', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const page = view({ scopeKey: 'guest:personal', unsigned: true, timetableStatus: 'empty' });
    expect(screen.queryByTestId('next-action')).toBeNull();
    page.rerender(todayElement({ scopeKey: 'guest:pu', unsigned: true, timetableStatus: 'empty' }));
    expect(screen.queryByTestId('next-action')).toBeNull();
    expect(screen.queryByTestId('today-work')).toBeNull();
    expect(screen.getAllByRole('link', { name: '登入查看作業與通知' })).toHaveLength(1);
    const servicePaths = screen
      .getAllByRole('link')
      .map((link) => new URL(link.getAttribute('href')!, 'https://campus.example').pathname);
    for (const pathname of ['/map', '/bus', '/cafeteria', '/library']) {
      expect(servicePaths.filter((path) => path === pathname)).toHaveLength(1);
    }
    expect(error).not.toHaveBeenCalled();
    expect(warning).not.toHaveBeenCalled();
  } finally {
    error.mockRestore();
    warning.mockRestore();
  }
});

it.each(['pending', 'empty', 'error'] as const)(
  'keeps the calendar and the full work list reachable from %s coursework',
  (state) => {
    view({
      todos: state === 'pending' ? [todo()] : [],
      todosError: state === 'error' ? '作業暫時讀不到' : '',
    });
    const work = within(screen.getByTestId('today-work'));
    expect(work.queryByRole('link', { name: '查看行事曆' })).toBeNull();
    const all = work.getByRole('link', { name: '待處理，全部' });
    expect(all.getAttribute('href')).toBe('/classroom?campus=pu');
    const calendar = within(screen.getByTestId('today-classes')).getByRole('link', {
      name: '今天的時間，行事曆',
    });
    expect(calendar.getAttribute('href')).toBe('/calendar?campus=pu');
    calendar.focus();
    expect(document.activeElement).toBe(calendar);
    if (state === 'pending') {
      // The only task is the 「下一件事」 card; the list says nothing else is due.
      expect(
        within(screen.getByTestId('next-action'))
          .getByRole('link', { name: '查看作業要求' })
          .getAttribute('href'),
      ).toBe('/course/cs-db#assignment-hw-3');
      expect(work.getByText('沒有其他待辦。')).toBeTruthy();
    }
  },
);

it('keeps a guest timetable error recoverable without suggesting it has never been created', () => {
  const retry = vi.fn();
  view({ unsigned: true, timetableStatus: 'error', onRetryTimetable: retry });
  expect(screen.queryByRole('heading', { name: '建立第一份課表' })).toBeNull();
  expect(screen.getByRole('alert').textContent).toBe(TODAY_COPY.timetableUnavailable);
  fireEvent.click(screen.getByRole('button', { name: TODAY_COPY.retry }));
  expect(retry).toHaveBeenCalledOnce();
  expect(screen.getAllByRole('link', { name: '登入查看作業與通知' })).toHaveLength(1);
});

it('shows the actual start day of a makeup class still running after midnight', () => {
  view({
    now: new Date('2026-10-26T00:30:00+08:00'),
    classes: [
      klass({
        startAt: Date.parse('2026-10-25T23:00:00+08:00'),
        endAt: Date.parse('2026-10-26T01:00:00+08:00'),
      }),
    ],
  });
  const row = within(screen.getByTestId('next-action'));
  expect(row.getByText('上課中')).toBeTruthy();
  expect(row.getByText('昨天 23:00')).toBeTruthy();
  expect(row.getByText('至 今天 01:00')).toBeTruthy();
});

it('withholds free-day and all-done summaries while the weekly timetable has unplaced courses', () => {
  const result = view({ unplacedCount: 1 });
  expect(screen.queryByText(TODAY_COPY.emptyDay)).toBeNull();
  result.rerender(
    todayElement({
      unplacedCount: 1,
      classes: [klass({ startAt: now.getTime() - 3_600_000, endAt: now.getTime() })],
    }),
  );
  expect(screen.queryByText(TODAY_COPY.allClassesDone)).toBeNull();
  expect(screen.getByText('已結束')).toBeTruthy();
  expect(screen.getByText(/1 門課的上課時間待確認/)).toBeTruthy();
});

it('labels where each task came from only when Today mixes sources', () => {
  const nuni = todo({ id: 'n-1', title: 'nuni 作業', source: 'nuni' } as Partial<TodayTodo>);
  const school = todo({
    id: 's-1',
    title: '校園作業',
    dueAt: now.getTime() + 86_400_000 * 2,
    href: '/course/cs-db#assignment-s-1',
    source: 'school',
  } as Partial<TodayTodo>);
  const page = view({ todos: [nuni, school] });
  expect(within(screen.getByTestId('next-action')).getByText('nuni 課程')).toBeTruthy();
  expect(within(screen.getByTestId('today-work-list')).getByText('校園課程')).toBeTruthy();

  page.rerender(todayElement({ todos: [nuni, { ...school, source: 'nuni' } as TodayTodo] }));
  expect(screen.queryByText('nuni 課程')).toBeNull();
  expect(screen.queryByText('校園課程')).toBeNull();
});

it('shows no greeting, only the title and the Taipei date', () => {
  const page = view({ now: new Date('2026-10-25T20:00:00+08:00') });
  expect(screen.queryByText(/早安|午安|晚安|想先處理什麼/)).toBeNull();
  expect(screen.getByText('10 月 25 日・星期日')).toBeTruthy();
  page.rerender(todayElement({ now: null }));
  expect(screen.getByRole('heading', { level: 1, name: '今天' })).toBeTruthy();
});

it('does not claim nothing else is due while a work source failed', () => {
  view({ todos: [todo()], todosError: '部分課程資料尚未讀到，請重試。' });
  const work = within(screen.getByTestId('today-work'));
  expect(work.getByRole('alert').textContent).toBe('部分課程資料尚未讀到，請重試。');
  expect(work.getByRole('button', { name: TODAY_COPY.retry })).toBeTruthy();
  expect(work.queryByText('沒有其他待辦。')).toBeNull();
});

it('lets finished work leave without replaying the 「下一件事」 card in the list', () => {
  Object.defineProperty(Element.prototype, 'getAnimations', {
    configurable: true,
    value: () => [],
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  try {
    const first = todo({
      id: 'first',
      title: '先到期',
      dueAt: now.getTime() + 3_600_000,
      href: '/course/cs-db#assignment-first',
    });
    const second = todo({
      id: 'second',
      title: '第二件',
      dueAt: now.getTime() + 7_200_000,
      href: '/course/cs-db#assignment-second',
    });
    const third = todo({
      id: 'third',
      title: '第三件',
      dueAt: now.getTime() + 86_400_000,
      href: '/course/cs-db#assignment-third',
    });
    const page = view({ todos: [first, second, third] });
    expect(within(screen.getByTestId('next-action')).getByText('先到期')).toBeTruthy();
    // The card's task is finished: the next one moves up and the list does not
    // briefly show the finished task as a leaving row.
    page.rerender(todayElement({ todos: [second, third] }));
    const list = screen.getByTestId('today-work-list');
    expect(within(screen.getByTestId('next-action')).getByText('第二件')).toBeTruthy();
    expect(within(list).queryByText('先到期')).toBeNull();
    expect(within(list).queryByText('第二件')).toBeNull();
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    // A task finished from the list leaves through its own exit.
    page.rerender(todayElement({ todos: [second] }));
    const leaving = within(list).getByText('第三件').closest('li')!;
    expect(leaving.className).toContain(styles.exiting);
    expect(leaving.getAttribute('aria-hidden')).toBe('true');
  } finally {
    Reflect.deleteProperty(Element.prototype, 'getAnimations');
    vi.unstubAllGlobals();
  }
});

it('plays a row entrance on first appearance only, not again when Today remounts', () => {
  const item = todo({
    id: 'enter-once',
    title: '只進場一次',
    dueAt: now.getTime() + 86_400_000,
    href: '/course/cs-db#assignment-enter-once',
  });
  const lead = todo({
    id: 'enter-lead',
    title: '最先到期',
    dueAt: now.getTime() + 3_600_000,
    href: '/course/cs-db#assignment-enter-lead',
  });
  const first = view({ todos: [lead, item] });
  expect(screen.getByText('只進場一次').closest('li')?.className).toContain(styles.enter);
  first.unmount();
  view({ todos: [lead, item] });
  expect(screen.getByText('只進場一次').closest('li')?.className).not.toContain(styles.enter);
});

it('keeps loading and loaded content in the same next-action, time and work columns', () => {
  view({ skeleton: true });
  const skeleton = screen.getByTestId('today-skeleton');
  expect(skeleton.className).toContain(styles.boardColumns);
  expect(skeleton.querySelector(`.${styles.slotHero} > .${styles.hero}`)).toBeTruthy();
  expect(skeleton.querySelector(`.${styles.slotTime} > .${styles.section}`)).toBeTruthy();
  expect(skeleton.querySelector(`.${styles.slotWork} > .${styles.section}`)).toBeTruthy();
});

it('holds the 「下一件事」 card in place while a source is still being read', () => {
  const page = view({ refreshing: true, courseDataResolved: false });
  const card = screen.getByTestId('next-action');
  expect(card.textContent).toContain('正在確認下一件事…');
  expect(screen.queryByText(/沒有今天的排課或待交作業/)).toBeNull();
  page.rerender(todayElement({ refreshing: false, courseDataResolved: true }));
  // The same card now carries the confirmed summary, so nothing below moves.
  expect(screen.getByTestId('next-action')).toBe(card);
  expect(card.textContent).toContain('目前已讀取的課表與課程中，沒有今天的排課或待交作業。');
});
