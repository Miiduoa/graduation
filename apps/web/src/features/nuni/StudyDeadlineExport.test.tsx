import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NuniStudyTask } from '@campus/shared/src/nuniStudyAgenda';
import { studyCalendarKey } from '@campus/shared/src/studyAgendaCalendar';
import type { StudyDeadlineSource } from '@campus/shared/src/studyDeadlineConflicts';
import type { TronClassHomeworkItem } from '@/lib/tronClassIntegrationTypes';
import { StudyDeadlineExport } from './StudyDeadlineExport';
import { classroomTasks, type ClassroomTask } from './unifiedCoursework';

const task = (overrides: Partial<NuniStudyTask> = {}): NuniStudyTask => ({
  id: 'a',
  courseId: 'c',
  courseTitle: '資料庫',
  title: '期末報告',
  kind: 'assignment',
  state: 'open',
  dueAt: '2026-11-02T00:30:00+08:00',
  submittedAt: null,
  feedback: null,
  reviewedAt: null,
  ...overrides,
});
const schoolTask = (overrides: Partial<TronClassHomeworkItem> = {}): ClassroomTask => ({
  source: 'school', revision: 'a'.repeat(32), key: 'school:pu:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:41:homework:1', courseKey: 'school:pu:41',
  task: {
    id: 1, courseId: 41, courseName: '校方資料庫', title: '校方報告', submitted: false,
    deadline: '2026-11-02T00:30:00+08:00', deadlineLabel: '',
    description: '學號A12345678 grade=99', href: 'https://tronclass.example/secret?token=secret',
    ...overrides,
  },
});
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
it('requires a selection and preview; preserves choices after failure and downloads the selected snapshot', () => {
  const retry = vi.fn();
  const create = vi
    .fn()
    .mockImplementationOnce(() => {
      throw new Error('failed');
    })
    .mockReturnValue('blob:ics');
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  render(
    <StudyDeadlineExport
      tasks={classroomTasks([
        task(),
        task({ id: 'submitted', title: '已交', submittedAt: '2026-11-01T00:00:00Z' }),
      ], null)}
      partial
      retry={retry}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: '匯出未繳期限 ICS' }));
  expect(screen.getByText(/部分課程讀取失敗或達到來源上限/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '預覽已選 0 項' }).hasAttribute('disabled')).toBe(true);
  expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  fireEvent.click(screen.getByRole('checkbox'));
  expect(screen.queryByRole('button', { name: '下載 ICS' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '預覽已選 1 項' }));
  expect(screen.getByLabelText('期限匯出預覽').textContent).toContain('2026/11/2 上午12:30');
  fireEvent.click(screen.getByRole('button', { name: '下載 ICS' }));
  expect(screen.getByText(/下載未能開始/)).toBeTruthy();
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
  expect(screen.getByRole('button', { name: '正在下載…' }).hasAttribute('disabled')).toBe(true);
  act(() => {
    vi.advanceTimersByTime(1_000);
  });
  fireEvent.click(screen.getByRole('button', { name: '下載 ICS' }));
  expect(click).toHaveBeenCalledTimes(1);
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '正在下載…' }).hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '正在下載…' }));
  expect(click).toHaveBeenCalledTimes(1);
  act(() => {
    vi.advanceTimersByTime(999);
  });
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:ics');
  fireEvent.click(screen.getByRole('button', { name: '更新待辦資料' }));
  expect(retry).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('checkbox'));
  expect(screen.queryByRole('button', { name: '下載 ICS' })).toBeNull();
});
it('gives an actionable empty state and revalidates eligibility after a submission', () => {
  const view = render(<StudyDeadlineExport tasks={classroomTasks([task()], null)} partial={false} retry={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '匯出未繳期限 ICS' }));
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: '預覽已選 1 項' }));
  view.rerender(
    <StudyDeadlineExport
      tasks={classroomTasks([task({ submittedAt: '2026-11-01T00:00:00Z' })], null)}
      partial={false}
      retry={vi.fn()}
    />,
  );
  expect(screen.queryByRole('button', { name: '下載 ICS' })).toBeNull();
  expect(screen.getByText(/目前沒有可匯出的未繳期限/)).toBeTruthy();
});
it('keeps conflict copy, grades and student identifiers out of the downloaded ICS', async () => {
  vi.useRealTimers();
  const blobs: Blob[] = [];
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: (blob: Blob) => {
      blobs.push(blob);
      return 'blob:ics';
    },
  });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const conflictSources: StudyDeadlineSource[] = [
    {
      kind: 'events',
      schoolId: 's',
      termKey: '115|1',
      start: '2026-11-01',
      end: '2026-11-30',
      status: 'complete',
      records: [
        {
          id: 'secret',
          batchId: 'b',
          importedAt: '',
          kind: 'events',
          title: '學號A12345678的補考',
          schoolId: 's',
          academicYear: '115',
          semester: '1',
          grade: '99',
          source: { type: 'paste', line: 1, rawText: '學號A12345678 grade=99' },
          date: '2026-11-02',
          startTime: '00:00',
          endTime: '01:00',
        },
      ],
    },
  ];
  render(
    <StudyDeadlineExport
      tasks={classroomTasks([task()], null)}
      partial={false}
      retry={vi.fn()}
      conflictSources={conflictSources}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: '匯出未繳期限 ICS' }));
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: '預覽已選 1 項' }));
  expect(screen.getByLabelText('期限匯出預覽').textContent).toContain(
    '與個人事件衝突：學號A12345678的補考',
  );
  fireEvent.click(screen.getByRole('button', { name: '下載 ICS' }));
  expect(blobs).toHaveLength(1);
  const content = await blobs[0].text();
  expect(content).toContain(`UID:study-${studyCalendarKey(task())}@nuni.tw`);
  expect(content).toContain('DTSTART:20261101T163000Z');
  expect(content).toContain('DTEND:20261101T163000Z');
  expect(content).not.toMatch(/學號A12345678|grade=99|衝突|未知|\b99\b/);
});

it('downloads both sources only after selection and preview, with school status exclusions and internal destinations', async () => {
  const blobs: Blob[] = [];
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn((blob: Blob) => { blobs.push(blob); return 'blob:ics'; }),
  });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  render(<StudyDeadlineExport tasks={[
    ...classroomTasks([task()], null),
    schoolTask(),
    schoolTask({ id: 2, title: '狀態待確認', submitted: null }),
    schoolTask({ id: 3, title: '校方已繳', submitted: true }),
    schoolTask({ id: 4, title: '只有日期', deadline: '2026-11-02' }),
  ]} partial={false} retry={vi.fn()} />);
  expect(click).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '匯出未繳期限 ICS' }));
  const choices = screen.getAllByRole('checkbox');
  expect(choices).toHaveLength(2);
  expect(screen.getByRole('checkbox', { name: /nuni · 資料庫/ })).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: /靜宜大學 TronClass · 校方資料庫/ })).toBeTruthy();
  for (const choice of choices) fireEvent.click(choice);
  expect(click).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '預覽已選 2 項' }));
  expect(screen.getByLabelText('期限匯出預覽').textContent).toContain('靜宜大學 TronClass');
  expect(click).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '下載 ICS' }));
  expect(click).toHaveBeenCalledTimes(1);
  const content = (await blobs[0].text()).replace(/\r\n /g, '');
  expect(content.match(/BEGIN:VEVENT/g)).toHaveLength(2);
  expect(content).toContain('UID:study-c:assignment:a@nuni.tw');
  expect(content).toContain('UID:study-school:pu:41:homework:1@nuni.tw');
  expect(content).not.toMatch(/UID:study-school:pu:[a-f0-9]{32}:/);
  expect(content).toContain('URL:https://nuni.tw/classroom/school/41?campus=pu&homework=1&revision=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  expect(content).not.toMatch(/學號A12345678|grade=99|token=secret|tronclass\.example|狀態待確認|校方已繳|只有日期/);
});

it('requires a new preview when a selected school deadline changes and removes an uncertain submission', () => {
  const view = render(<StudyDeadlineExport tasks={[schoolTask()]} partial={false} retry={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '匯出未繳期限 ICS' }));
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: '預覽已選 1 項' }));
  expect(screen.getByRole('button', { name: '下載 ICS' })).toBeTruthy();
  view.rerender(<StudyDeadlineExport tasks={[schoolTask({ deadline: '2026-11-03T12:00:00+08:00' })]} partial={false} retry={vi.fn()} />);
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
  expect(screen.queryByRole('button', { name: '下載 ICS' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '預覽已選 1 項' }));
  expect(screen.getByLabelText('期限匯出預覽').textContent).toContain('2026/11/3 下午12:00');
  view.rerender(<StudyDeadlineExport tasks={[schoolTask({ submitted: null })]} partial retry={vi.fn()} />);
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByRole('button', { name: '下載 ICS' })).toBeNull();
  expect(screen.getByRole('button', { name: '預覽已選 0 項' }).hasAttribute('disabled')).toBe(true);
});

it('drops a school selection after rebind and still exports the shipped calendar UID', async () => {
  const blobs: Blob[] = [];
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn((blob: Blob) => { blobs.push(blob); return 'blob:ics'; }),
  });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const rebound = {
    ...schoolTask(),
    revision: 'b'.repeat(32),
    key: `school:pu:${'b'.repeat(32)}:41:homework:1`,
  };
  const view = render(<StudyDeadlineExport tasks={[schoolTask()]} partial={false} retry={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '匯出未繳期限 ICS' }));
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: '預覽已選 1 項' }));
  expect(screen.getByRole('button', { name: '下載 ICS' })).toBeTruthy();
  view.rerender(<StudyDeadlineExport tasks={[rebound]} partial={false} retry={vi.fn()} />);
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  expect(screen.queryByRole('button', { name: '下載 ICS' })).toBeNull();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: '預覽已選 1 項' }));
  fireEvent.click(screen.getByRole('button', { name: '下載 ICS' }));
  const content = (await blobs[0].text()).replace(/\r\n /g, '');
  expect(content).toContain('UID:study-school:pu:41:homework:1@nuni.tw');
  expect(content).not.toMatch(/UID:study-school:pu:[a-f0-9]{32}:/);
  expect(content).toContain(`URL:https://nuni.tw/classroom/school/41?campus=pu&homework=1&revision=${'b'.repeat(32)}`);
});

it('does not revive a school selection or approved export after an uncertain task becomes pending again', () => {
  const view = render(<StudyDeadlineExport tasks={[schoolTask()]} partial={false} retry={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '匯出未繳期限 ICS' }));
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: '預覽已選 1 項' }));
  view.rerender(<StudyDeadlineExport tasks={[schoolTask({ submitted: null })]} partial retry={vi.fn()} />);
  expect(screen.queryByRole('button', { name: '下載 ICS' })).toBeNull();
  view.rerender(<StudyDeadlineExport tasks={[schoolTask()]} partial={false} retry={vi.fn()} />);
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  expect(screen.queryByRole('button', { name: '下載 ICS' })).toBeNull();
});
