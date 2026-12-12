import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TronClassCourseActivities } from './TronClassCourseActivities';
import type { TronClassClient } from '@/lib/tronClassIntegrationClient';
import type { TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';

const client: Pick<TronClassClient, 'courseGrades'> = {
  courseGrades: vi.fn<TronClassClient['courseGrades']>(async ({ courseId, revision }) => ({
    source: 'tronclass', schoolId: 'pu', courseId, revision,
    fetchedAt: '2026-12-06T00:00:00.000Z',
    totalScore: { state: 'published', score: 0 },
    rawScore: { state: 'unpublished', score: null },
  })),
};
const props = { courseId: 10, courseName: '程式設計', revision: 'a'.repeat(32),
  snapshot: null, loading: false, readError: '', onRefresh: vi.fn(),
  client, onConnectionChanged: vi.fn() };
const snapshot: TronClassSnapshot = {
  revision: props.revision, fetchedAt: '2026-12-06T00:00:00.000Z',
  courses: [{ id: props.courseId, name: props.courseName, code: '', teachers: [],
    semester: null, status: 'ongoing', href: 'https://tronclass.pu.edu.tw/course/10/content' }],
  homework: [], announcements: [], materials: [], errors: [], partial: false,
  otherActivities: [],
};
const score = () => screen.getByRole('link', { name: '查看 程式設計 的課程成績（校方頁面，另開分頁）' });
const activities = () => screen.getByRole('link', { name: '開啟 程式設計 的課程活動（校方頁面，另開分頁）' });

describe('school course activity handoff', () => {
  it('opens exact current course destinations and announces the school page before leaving', () => {
    render(<TronClassCourseActivities {...props} />);
    expect(score().getAttribute('href')).toBe('https://tronclass.pu.edu.tw/course/10/score#/');
    expect(activities().getAttribute('href')).toBe('https://tronclass.pu.edu.tw/course/10/content');
    for (const link of [score(), activities()]) {
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    }
    expect(screen.queryByText('已返回課程。')).toBeNull();
  });

  it('refreshes once after a user-opened school visit returns and does not infer completion', () => {
    const onReturn = vi.fn();
    render(<TronClassCourseActivities {...props} onReturn={onReturn} />);
    fireEvent.blur(window);
    fireEvent.focus(window);
    expect(onReturn).not.toHaveBeenCalled();
    fireEvent.click(activities());
    fireEvent.focus(window);
    expect(onReturn).not.toHaveBeenCalled();
    fireEvent.blur(window);
    fireEvent.focus(window);
    fireEvent(document, new Event('visibilitychange'));
    expect(onReturn).toHaveBeenCalledTimes(1);
    expect(screen.getByText('已返回課程。').getAttribute('role')).toBe('status');
    expect(screen.queryByText(/已完成|已繳交|已點名|成功/)).toBeNull();
    fireEvent.focus(window);
    expect(onReturn).toHaveBeenCalledTimes(1);
  });

  it('retires an old course or binding visit before its late return can refresh another scope', () => {
    const oldReturn = vi.fn();
    const nextReturn = vi.fn();
    const view = render(<TronClassCourseActivities {...props} onReturn={oldReturn} />);
    fireEvent.click(score());
    fireEvent.blur(window);
    view.rerender(<TronClassCourseActivities {...props} revision={'b'.repeat(32)} courseId={20}
      courseName="研究方法" onReturn={nextReturn} />);
    fireEvent.focus(window);
    expect(oldReturn).not.toHaveBeenCalled();
    expect(nextReturn).not.toHaveBeenCalled();
    expect(screen.queryByText('已返回課程。')).toBeNull();
    const nextScore = screen.getByRole('link', { name: '查看 研究方法 的課程成績（校方頁面，另開分頁）' });
    expect(nextScore.getAttribute('href')).toBe('https://tronclass.pu.edu.tw/course/20/score#/');
    fireEvent.click(nextScore);
    fireEvent.blur(window);
    fireEvent.focus(window);
    expect(nextReturn).toHaveBeenCalledTimes(1);
  });

  it('ends the pending return listener when leaving the workspace', () => {
    const onReturn = vi.fn();
    const view = render(<TronClassCourseActivities {...props} onReturn={onReturn} />);
    fireEvent.click(activities());
    fireEvent.blur(window);
    view.unmount();
    fireEvent.focus(window);
    expect(onReturn).not.toHaveBeenCalled();
  });

  it('retires a pending learner visit when the verified course role changes', () => {
    const onReturn = vi.fn();
    const view = render(<TronClassCourseActivities {...props} courseRole="student" onReturn={onReturn} />);
    fireEvent.click(score());
    fireEvent.blur(window);
    view.rerender(<TronClassCourseActivities {...props} courseRole="teacher" onReturn={onReturn} />);
    fireEvent.focus(window);
    expect(onReturn).not.toHaveBeenCalled();
    expect(screen.queryByText('已返回課程。')).toBeNull();
  });

  it.each([0, -1, 1.5, NaN, Infinity])('does not offer a school action for invalid course id %s', courseId => {
    render(<TronClassCourseActivities {...props} courseId={courseId} />);
    expect(screen.getByRole('alert').textContent).toContain('無法確認這門課');
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('lists supported source activities in an accessible region without inventing item-specific routes or completion', () => {
    const types = ['attendance', 'survey', 'forum', 'discussion', 'classroom', 'live'] as const;
    render(<TronClassCourseActivities {...props} snapshot={{ ...snapshot,
      otherActivities: types.map((type, index) => ({ id: index + 1, courseId: 10,
        title: `課程活動 ${index + 1}`, type, href: 'https://tronclass.pu.edu.tw/course/10/content' })),
    }} />);
    const region = screen.getByRole('region', { name: '活動清單' });
    const list = within(region).getByRole('list', { name: '其他活動清單' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(6);
    expect(within(list).getByText('點名')).toBeTruthy();
    expect(within(list).getByText('問卷')).toBeTruthy();
    expect(within(list).getAllByText('討論')).toHaveLength(2);
    expect(within(list).getByText('課堂活動')).toBeTruthy();
    expect(within(list).getByText('直播活動')).toBeTruthy();
    expect(within(region).getByText('請在校方課程中選擇要操作的活動。')).toBeTruthy();
    for (const [index, link] of within(list).getAllByRole('link').entries()) {
      expect(link.getAttribute('aria-label')).toBe(`到校方課程查看：課程活動 ${index + 1}（另開分頁）`);
      expect(link.getAttribute('href')).toBe('https://tronclass.pu.edu.tw/course/10/content');
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    }
    expect(within(region).queryByText(/已完成|已點名|已送出|已繳交/)).toBeNull();
  });

  it.each<[string, TronClassSnapshot | null]>([
    ['not read', null],
    ['legacy feature absent', { ...snapshot, otherActivities: undefined }],
    ['old binding', { ...snapshot, revision: 'b'.repeat(32) }],
    ['another course', { ...snapshot, courses: [{ ...snapshot.courses[0], id: 20 }] }],
    ['changed role', { ...snapshot, courses: [{ ...snapshot.courses[0], courseRole: 'student' as const }] }],
  ])('keeps %s unknown rather than asserting an empty course', (_name, value) => {
    render(<TronClassCourseActivities {...props} snapshot={value} />);
    const region = screen.getByRole('region', { name: '活動清單' });
    expect(within(region).getByText(/目前無法確認這門課的其他活動/)).toBeTruthy();
    expect(within(region).queryByText('這次同步沒有列出其他活動。完整內容請到校方課程查看。')).toBeNull();
    expect(within(region).queryByRole('list')).toBeNull();
    expect((within(region).getByRole('button', { name: '重新讀取活動清單' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('accepts a confirmed empty activity feed even when an independent material read failed', () => {
    render(<TronClassCourseActivities {...props} snapshot={{ ...snapshot, partial: true,
      errors: [{ courseId: 10, area: 'materials', message: '教材尚未完整讀取' }],
    }} />);
    expect(screen.getByText('這次同步沒有列出其他活動。完整內容請到校方課程查看。')).toBeTruthy();
    expect(screen.queryByText(/目前無法確認這門課的其他活動/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows scoped source failures for an absent activity feed while preserving independently read grades', async () => {
    render(<TronClassCourseActivities {...props} courseRole="student" snapshot={{ ...snapshot,
      courses: [{ ...snapshot.courses[0], courseRole: 'student' }],
      otherActivities: undefined, partial: true,
      errors: [
        { courseId: 10, area: 'materials', message: '本課教材來源未完整讀取' },
        { courseId: 10, area: 'announcements', message: '本課公告來源未完整讀取' },
        { courseId: 20, area: 'materials', message: '另一門課的來源失敗' },
        { courseId: 10, area: 'homework', message: '本課作業來源失敗' },
      ],
    }} />);
    const region = screen.getByRole('region', { name: '活動清單' });
    const alert = within(region).getByRole('alert');
    expect(alert.textContent).toContain('部分課程來源未完整讀取，活動清單仍無法確認。');
    expect(within(alert).getByText('本課教材來源未完整讀取')).toBeTruthy();
    expect(within(alert).getByText('本課公告來源未完整讀取')).toBeTruthy();
    expect(within(region).queryByText('另一門課的來源失敗')).toBeNull();
    expect(within(region).queryByText('本課作業來源失敗')).toBeNull();
    expect(within(region).queryByText('這次同步沒有列出其他活動。完整內容請到校方課程查看。')).toBeNull();
    expect(within(region).queryByRole('list', { name: '其他活動清單' })).toBeNull();
    expect((within(region).getByRole('button', { name: '重新讀取活動清單' }) as HTMLButtonElement).disabled).toBe(false);
    expect(await screen.findByText('0 分')).toBeTruthy();
  });

  it('does not attribute another course or a homework-only failure to the missing activity feed', () => {
    render(<TronClassCourseActivities {...props} snapshot={{ ...snapshot, otherActivities: undefined, partial: true,
      errors: [
        { courseId: 20, area: 'materials', message: '另一門課的來源失敗' },
        { courseId: 10, area: 'homework', message: '本課作業來源失敗' },
      ],
    }} />);
    expect(screen.getByText(/目前無法確認這門課的其他活動/)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps a valid activity list usable when an independent courseware source failed', () => {
    render(<TronClassCourseActivities {...props} snapshot={{ ...snapshot, partial: true,
      errors: [{ courseId: 10, area: 'materials', message: '教材來源未完整讀取' }],
      otherActivities: [{ id: 94, courseId: 10, title: '已讀取的課程問卷', type: 'survey',
        href: 'https://tronclass.pu.edu.tw/course/10/content' }],
    }} />);
    const region = screen.getByRole('region', { name: '活動清單' });
    expect(within(region).getByRole('link', { name: '到校方課程查看：已讀取的課程問卷（另開分頁）' }).getAttribute('href'))
      .toBe('https://tronclass.pu.edu.tw/course/10/content');
    expect(within(region).queryByRole('alert')).toBeNull();
  });

  it('hides old activity rows while refreshing or failed, preserves independent grades, and permits a retry', async () => {
    const onRefresh = vi.fn();
    const current: TronClassSnapshot = { ...snapshot,
      courses: [{ ...snapshot.courses[0], courseRole: 'student' }],
      otherActivities: [{ id: 1, courseId: 10, title: '本週問卷', type: 'survey',
        href: 'https://tronclass.pu.edu.tw/course/10/content' }],
    };
    const view = render(<TronClassCourseActivities {...props} courseRole="student" snapshot={current} onRefresh={onRefresh} />);
    expect(await screen.findByText('0 分')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '本週問卷' })).toBeTruthy();
    view.rerender(<TronClassCourseActivities {...props} courseRole="student" snapshot={current} loading onRefresh={onRefresh} />);
    expect(screen.getByRole('region', { name: '活動清單' }).getAttribute('aria-busy')).toBe('true');
    expect((screen.getByRole('button', { name: '重新讀取活動清單' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('heading', { name: '本週問卷' })).toBeNull();
    expect(screen.getByText('0 分')).toBeTruthy();
    view.rerender(<TronClassCourseActivities {...props} courseRole="student" snapshot={current}
      readError="來源暫時無法回應" onRefresh={onRefresh} />);
    expect(screen.getByRole('alert').textContent).toContain('活動清單讀取失敗');
    expect(screen.queryByRole('heading', { name: '本週問卷' })).toBeNull();
    expect(screen.queryByText('這次同步沒有列出其他活動。完整內容請到校方課程查看。')).toBeNull();
    expect(screen.getByText('0 分')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重新讀取活動清單' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('rejects a foreign-course array instead of filtering it into known empty (mixed: %s)', mixed => {
    render(<TronClassCourseActivities {...props} snapshot={{ ...snapshot,
      courses: [...snapshot.courses, { ...snapshot.courses[0], id: 20, name: '研究方法' }],
      otherActivities: [
        ...(mixed ? [{ id: 1, courseId: 10, title: '本課討論', type: 'forum' as const, href: 'https://tronclass.pu.edu.tw/course/10/content' }] : []),
        { id: 2, courseId: 20, title: '另一門課的問卷', type: 'survey', href: 'https://tronclass.pu.edu.tw/course/20/content' },
      ],
    }} />);
    expect(screen.queryByRole('list', { name: '其他活動清單' })).toBeNull();
    expect(screen.queryByText('這次同步沒有列出其他活動。完整內容請到校方課程查看。')).toBeNull();
    expect(screen.getByText(/目前無法確認這門課的其他活動/)).toBeTruthy();
  });

  it('rechecks only after returning from a user-opened activity link', () => {
    const onReturn = vi.fn();
    render(<TronClassCourseActivities {...props} onReturn={onReturn} snapshot={{ ...snapshot,
      otherActivities: [
        { id: 1, courseId: 10, title: '本課討論', type: 'forum', href: 'https://tronclass.pu.edu.tw/course/10/content' },
      ],
    }} />);
    fireEvent.click(screen.getByRole('link', { name: '到校方課程查看：本課討論（另開分頁）' }));
    fireEvent.focus(window);
    expect(onReturn).not.toHaveBeenCalled();
    fireEvent.blur(window);
    fireEvent.focus(window);
    fireEvent.focus(window);
    expect(onReturn).toHaveBeenCalledTimes(1);
    expect(screen.getByText('已返回課程。')).toBeTruthy();
  });
});

it('opens the school source only for verified discussion activities in the selected course and distinguishes a missing source', () => {
  const current = { ...snapshot, courses: [{ ...snapshot.courses[0], courseRole: 'student' as const }], otherActivities: [
    { id: 1, courseId: 10, title: '本課討論', type: 'forum' as const, href: 'https://tronclass.pu.edu.tw/course/10/content' },
    { id: 2, courseId: 10, title: '本課問卷', type: 'survey' as const, href: 'https://tronclass.pu.edu.tw/course/10/content' },
  ] };
  const v = render(<TronClassCourseActivities {...props} courseRole="student" snapshot={current} />);
  fireEvent.click(screen.getByRole('button', { name: '課程討論' }));
  expect(screen.getByRole('link', { name: /本課討論/ })).toHaveProperty('href', current.otherActivities[0].href);
  expect(screen.queryByText('本課問卷')).toBeNull();
  v.rerender(<TronClassCourseActivities {...props} courseRole="student" snapshot={null} />);
  expect(screen.getByText('課程討論尚未連接，請查看校方課程來源。')).toBeTruthy();
  expect(screen.queryByRole('link', { name: /本課討論/ })).toBeNull();
});
