import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import type { NuniStudyAgenda, NuniStudyTask } from '@campus/shared/src/nuniStudyAgenda';
import { StudyAgenda } from '../screens/nuni/StudyAgenda';
import { NuniDraftProvider } from '../state/nuniDrafts';

const mockImportScope = { owner: 'test', schoolId: 's' };
jest.mock('../state/personalImportScope', () => ({
  usePersonalImportScope: () => mockImportScope,
}));
jest.mock('../services/personalImports', () => ({
  personalImportStorageKey: (scope: { owner: string; schoolId: string }) =>
    `${scope.owner}:${scope.schoolId}`,
  subscribePersonalImports: () => () => {},
  loadPersonalImports: jest.fn(async () => ({
    records: [
      {
        id: 'e',
        kind: 'events',
        schoolId: 's',
        academicYear: '115',
        semester: '1',
        title: '本機活動',
        date: '2026-10-26',
        startTime: '18:00',
        endTime: '20:00',
      },
    ],
  })),
}));

jest.mock('../state/theme', () => ({ useTheme: () => require('../ui/theme').theme }));

const task = (id: string, overrides: Partial<NuniStudyTask> = {}): NuniStudyTask => ({
  id,
  courseId: 'course',
  courseTitle: '資料庫',
  title: `作業 ${id}`,
  kind: 'assignment',
  state: 'open',
  dueAt: null,
  submittedAt: null,
  feedback: null,
  reviewedAt: null,
  ...overrides,
});
const agenda = (
  tasks: NuniStudyTask[],
  overrides: Partial<NuniStudyAgenda> = {},
): NuniStudyAgenda => ({
  tasks,
  workspaces: [],
  studiedCourseCount: 1,
  failedCourseIds: [],
  limitedCourseIds: [],
  ...overrides,
});

it('opens overdue but still accepted work without falsely calling it closed', () => {
  const open = jest.fn();
  const view = render(
    <StudyAgenda
      data={agenda([task('past', { dueAt: '2020-01-01T00:00:00Z' })])}
      loading={false}
      error=""
      retry={jest.fn()}
      open={open}
    />,
  );
  expect(view.getByText('參考期限已過 · 仍可繳交')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: /^開啟作業：資料庫 · 作業 past，參考期限已過/ }));
  expect(open).toHaveBeenCalledWith('course', 'past');
});

it('separates closed work without a loaded receipt from confirmed submissions', () => {
  const view = render(
    <StudyAgenda
      data={agenda([
        task('closed', { state: 'closed' }),
        task('sent', { state: 'closed', submittedAt: '2026-10-20T00:00:00Z' }),
      ])}
      loading={false}
      error=""
      retry={jest.fn()}
      open={jest.fn()}
    />,
  );
  fireEvent.press(view.getByRole('button', { name: '已停止收件 1' }));
  expect(view.getByText('已停止收件 · 未見繳交紀錄')).toBeTruthy();
  expect(view.getByRole('button', { name: /作業 closed，已停止收件 · 未見繳交紀錄/ })).toBeTruthy();
  expect(view.queryByText('作業 sent')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '已有繳交紀錄 1' }));
  expect(view.getByText('作業 sent')).toBeTruthy();
  expect(view.queryByText('作業 closed')).toBeNull();
});

it('does not claim all work is done when a course request failed or reached its limit', () => {
  const retry = jest.fn();
  const view = render(
    <StudyAgenda
      data={agenda([], { failedCourseIds: ['course'], limitedCourseIds: ['course'] })}
      loading={false}
      error=""
      retry={retry}
      open={jest.fn()}
    />,
  );
  expect(view.getByText('已載入的內容中沒有這類項目，其他課程仍待確認。')).toBeTruthy();
  expect(view.queryByText('目前沒有待完成項目。可以從下方課程繼續閱讀教材。')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '重新讀取待辦' }));
  expect(retry).toHaveBeenCalledTimes(1);
});

it('limits the initial task list and reveals more without losing earlier rows', () => {
  const tasks = Array.from({ length: 10 }, (_, index) => task(String(index)));
  const view = render(
    <StudyAgenda
      data={agenda(tasks)}
      loading={false}
      error=""
      retry={jest.fn()}
      open={jest.fn()}
    />,
  );
  expect(view.getAllByRole('button', { name: /^開啟作業/ })).toHaveLength(8);
  fireEvent.press(view.getByRole('button', { name: '再顯示 2 項' }));
  expect(view.getAllByRole('button', { name: /^開啟作業/ })).toHaveLength(10);
  expect(view.queryByRole('button', { name: /^再顯示/ })).toBeNull();
});

it('identifies feedback from a previous submission instead of calling the revision reviewed', () => {
  const view = render(
    <StudyAgenda
      data={agenda([
        task('revision', {
          submittedAt: '2026-10-22T00:00:00Z',
          feedback: '請補充',
          reviewedAt: '2026-10-21T00:00:00Z',
        }),
      ])}
      loading={false}
      error=""
      retry={jest.fn()}
      open={jest.fn()}
    />,
  );
  fireEvent.press(view.getByRole('button', { name: '已有繳交紀錄 1' }));
  expect(view.getByText('已繳交 · 有較早版本的回饋')).toBeTruthy();
});

it('filters upcoming deadlines, overdue work, and teacher feedback without opening every course', () => {
  const now = Date.now();
  const view = render(
    <StudyAgenda
      data={agenda([
        task('soon', { dueAt: new Date(now + 2 * 86400000).toISOString() }),
        task('later', { dueAt: new Date(now + 12 * 86400000).toISOString() }),
        task('past', { dueAt: new Date(now - 2 * 86400000).toISOString() }),
        task('reviewed', {
          submittedAt: '2026-10-20T09:00:00Z',
          reviewedAt: '2026-10-21T09:00:00Z',
          feedback: '批閱完成',
        }),
      ])}
      loading={false}
      error=""
      retry={jest.fn()}
      open={jest.fn()}
    />,
  );
  fireEvent.press(view.getByRole('button', { name: '未來七天 1' }));
  expect(view.getByText('作業 soon')).toBeTruthy();
  expect(view.queryByText('作業 past')).toBeNull();
  expect(view.queryByText('作業 later')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '老師回饋 1' }));
  expect(view.getByText('作業 reviewed')).toBeTruthy();
  expect(view.queryByText('作業 soon')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '已過建議時間 1' }));
  expect(view.getByText('作業 past')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '全部 4' }));
  expect(view.getAllByRole('button', { name: /^開啟作業/ })).toHaveLength(4);
});

it('scopes partial counts and warnings to a selected course', () => {
  const workspaces = [
    { id: 'first', title: '資料庫', state: 'active', memberRole: 'student' },
    { id: 'second', title: '網路通訊', state: 'active', memberRole: 'student' },
  ] as NuniStudyAgenda['workspaces'];
  const view = render(
    <StudyAgenda
      data={agenda(
        [
          task('a', { courseId: 'first' }),
          task('b', { courseId: 'second', courseTitle: '網路通訊' }),
        ],
        { workspaces, studiedCourseCount: 2, failedCourseIds: ['first'] },
      )}
      loading={false}
      error=""
      retry={jest.fn()}
      open={jest.fn()}
    />,
  );
  expect(view.getByText('有 1 門課程尚未完整載入，以下保留已確認的項目。')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '篩選課程：網路通訊' }));
  expect(view.getByText('作業 b')).toBeTruthy();
  expect(view.queryByText('作業 a')).toBeNull();
  expect(view.queryByText(/門課程尚未完整載入/)).toBeNull();
  expect(view.getByRole('button', { name: '待完成 1' })).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '篩選課程：所有課程' }));
  expect(view.getByRole('button', { name: '待完成 2+' })).toBeTruthy();
});

it('keeps the course scope for same-title tasks and empty-filter recovery', () => {
  const workspaces: NuniStudyAgenda['workspaces'] = [
    { id: 'db', title: '資料庫', state: 'active', memberRole: 'student' },
    { id: 'net', title: '網路', state: 'active', memberRole: 'student' },
  ];
  const data = agenda(
    workspaces.map(({ id, title }) =>
      task('report-' + id, { courseId: id, courseTitle: title, title: '期中報告' }),
    ),
    { workspaces, studiedCourseCount: 2 },
  );
  const open = jest.fn();
  const view = render(
    <StudyAgenda data={data} open={open} loading={false} error="" retry={jest.fn()} />,
  );
  fireEvent.press(view.getByRole('button', { name: /^開啟作業：網路 · 期中報告，/ }));
  expect(open).toHaveBeenLastCalledWith('net', 'report-net');
  fireEvent.press(view.getByRole('button', { name: '篩選課程：資料庫' }));
  fireEvent.press(view.getByRole('button', { name: /^開啟作業：資料庫 · 期中報告，/ }));
  expect(open).toHaveBeenLastCalledWith('db', 'report-db');
  fireEvent.press(view.getByRole('button', { name: '篩選課程：網路' }));
  expect(view.getAllByRole('button', { name: /^開啟作業/ })).toHaveLength(1);
  fireEvent.press(view.getByRole('button', { name: '老師回饋 0' }));
  expect(view.queryByText('優先處理')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '查看這門課的全部項目' }));
  expect(view.getByRole('button', { name: '篩選課程：網路' })).toHaveAccessibilityState({
    selected: true,
  });
  expect(view.getAllByRole('button', { name: /^開啟作業/ })).toHaveLength(1);
});

it('keeps more tasks visible on return and resets the limit for a different filter', () => {
  const cache = new Map<string, unknown>();
  const data = agenda(Array.from({ length: 10 }, (_, index) => task(String(index))));
  const content = (
    <NuniDraftProvider cache={cache}>
      <StudyAgenda data={data} loading={false} error="" retry={jest.fn()} open={jest.fn()} />
    </NuniDraftProvider>
  );
  const first = render(content);
  fireEvent.press(first.getByRole('button', { name: '再顯示 2 項' }));
  first.unmount();
  const second = render(content);
  expect(second.getAllByRole('button', { name: /^開啟作業/ })).toHaveLength(10);
  fireEvent.press(second.getByRole('button', { name: '全部 10' }));
  expect(second.getAllByRole('button', { name: /^開啟作業/ })).toHaveLength(8);
});

it('only offers calendar export for the chosen progress and upcoming dates', () => {
  const data = agenda([
    task('soon', { dueAt: new Date(Date.now() + 86400000).toISOString() }),
    task('later', { dueAt: new Date(Date.now() + 20 * 86400000).toISOString() }),
  ]);
  const view = render(
    <StudyAgenda data={data} loading={false} error="" retry={jest.fn()} open={jest.fn()} />,
  );
  fireEvent.press(view.getByRole('button', { name: '未來七天 1' }));
  fireEvent.press(view.getByRole('button', { name: '匯出未繳期限 ICS' }));
  expect(view.getAllByRole('checkbox')).toHaveLength(1);
  expect(view.getByRole('checkbox', { name: /作業 soon/ })).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '老師回饋 0' }));
  expect(view.queryByRole('button', { name: '匯出未繳期限 ICS' })).toBeNull();
});

it('distinguishes closed unanswered quizzes from unsubmitted assignments', () => {
  const view = render(
    <StudyAgenda
      data={agenda([task('quiz', { kind: 'quiz', state: 'closed' })])}
      loading={false}
      error=""
      retry={jest.fn()}
      open={jest.fn()}
    />,
  );
  fireEvent.press(view.getByRole('button', { name: '已停止收件 1' }));
  expect(view.getByText('已結束 · 未見作答紀錄')).toBeTruthy();
});

it('preserves the selected agenda filter when navigating away and returning', () => {
  const cache = new Map<string, unknown>();
  const data = agenda([
    task('pending'),
    task('reviewed', {
      submittedAt: '2026-10-20T09:00:00Z',
      reviewedAt: '2026-10-21T09:00:00Z',
      feedback: '批閱完成',
    }),
  ]);
  const content = (
    <NuniDraftProvider cache={cache}>
      <StudyAgenda data={data} loading={false} error="" retry={jest.fn()} open={jest.fn()} />
    </NuniDraftProvider>
  );
  const first = render(content);
  fireEvent.press(first.getByRole('button', { name: '老師回饋 1' }));
  first.unmount();
  const second = render(content);
  expect(second.getByText('作業 reviewed')).toBeTruthy();
  expect(second.queryByText('作業 pending')).toBeNull();
});

it('does not call an overdue but still open quiz a submission', () => {
  const view = render(
    <StudyAgenda
      data={agenda([task('late-quiz', { kind: 'quiz', dueAt: '2020-01-01T00:00:00Z' })])}
      loading={false}
      error=""
      retry={jest.fn()}
      open={jest.fn()}
    />,
  );
  expect(view.getByText('參考期限已過 · 仍可作答')).toBeTruthy();
});

it('guides an empty account to join a course', () => {
  const view = render(
    <StudyAgenda
      data={agenda([], { studiedCourseCount: 0 })}
      loading={false}
      error=""
      retry={jest.fn()}
      open={jest.fn()}
    />,
  );
  expect(
    view.getByText('還沒加入 nuni 課程。請到下方課程區輸入邀請碼，加入後就能看到作業與測驗。'),
  ).toBeTruthy();
});

it('clears export selection while refreshing data and excludes confirmed submissions', () => {
  const props = { data: agenda([task('one', { dueAt: '2026-11-02T00:30:00+08:00' })]), loading: false, error: '', retry: jest.fn(), open: jest.fn() };
  const view = render(<StudyAgenda {...props} />);
  fireEvent.press(view.getByRole('button', { name: '匯出未繳期限 ICS' }));
  fireEvent.press(view.getByRole('checkbox'));
  fireEvent.press(view.getByRole('button', { name: '預覽已選 1 項' }));
  view.rerender(<StudyAgenda {...props} loading />);
  expect(view.queryByRole('checkbox')).toBeNull();
  view.rerender(<StudyAgenda {...props} />);
  fireEvent.press(view.getByRole('button', { name: '匯出未繳期限 ICS' }));
  expect(view.getByRole('button', { name: '預覽已選 0 項' }).props.accessibilityState.disabled).toBe(true);
});

it('keeps no separate coursework helper in the list: questions go to the screen\'s one 問 nuni entry', () => {
  const workspaces: NuniStudyAgenda['workspaces'] = [
    { id: 'db', title: '資料庫', state: 'active', memberRole: 'student' },
  ];
  const view = render(
    <StudyAgenda
      data={agenda([task('one', { courseId: 'db' })], { workspaces })}
      open={jest.fn()} loading={false} error="" retry={jest.fn()}
    />,
  );
  expect(view.queryByRole('button', { name: /課業助理/ })).toBeNull();
  expect(view.queryByLabelText('輸入課業問題')).toBeNull();
});

it('connects local event records to the deadline preview', async () => {
  const view = render(
    <StudyAgenda
      data={agenda([
        task('local', {
          dueAt: '2026-10-26T19:00:00+08:00',
        }),
      ])}
      loading={false}
      error=""
      retry={jest.fn()}
      open={jest.fn()}
    />,
  );
  await act(async () => {});
  fireEvent.press(view.getByText('匯出未繳期限 ICS'));
  fireEvent.press(view.getByRole('checkbox'));
  fireEvent.press(view.getByRole('button', { name: /預覽/ }));
  expect(view.getByText(/與個人事件衝突：本機活動/)).toBeTruthy();
  expect(view.getByText(/個人事件未知/)).toBeTruthy();
});

it('keeps a failed local read unknown instead of treating it as free', async () => {
  const { loadPersonalImports } = require('../services/personalImports');
  loadPersonalImports.mockRejectedValueOnce(new Error('本機讀取失敗'));
  const view = render(
    <StudyAgenda
      data={agenda([
        task('failed', {
          dueAt: '2026-10-26T19:00:00+08:00',
        }),
      ])}
      loading={false}
      error=""
      retry={jest.fn()}
      open={jest.fn()}
    />,
  );
  await act(async () => {});
  fireEvent.press(view.getByText('匯出未繳期限 ICS'));
  fireEvent.press(view.getByRole('checkbox'));
  fireEvent.press(view.getByRole('button', { name: /預覽/ }));
  expect(view.getByText(/個人事件未知/)).toBeTruthy();
  expect(view.queryByText(/與個人事件衝突/)).toBeNull();
});
