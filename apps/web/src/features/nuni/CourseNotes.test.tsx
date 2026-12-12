import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CourseNotes } from './CourseNotes';
import {
  courseNotesStorageKey,
  listCourseNotes,
  saveCourseNote,
  type CourseNotesScope,
} from '@/lib/courseNotes';

vi.mock('@/lib/campusEventShortlistLock', () => ({
  withCampusEventShortlistLock: (_key: string, work: () => unknown) => work(),
}));
const scope: CourseNotesScope = {
  source: 'school-group',
  ownerId: 'alice',
  schoolId: 'pu',
  courseId: 'db',
};
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: /筆記內容/ }), { target: { value } });
function notebook(s: CourseNotesScope = scope) {
  return <CourseNotes scope={s} courseName="資料庫" onBack={() => {}} />;
}
const stored = (s: CourseNotesScope) =>
  JSON.parse(localStorage.getItem(courseNotesStorageKey(s)) ?? '[]');
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('creates from an empty book, filters hashtags, edits the original version and confirms deletion', async () => {
  render(notebook());
  fireEvent.click(await screen.findByRole('button', { name: '新增第一則筆記' }));
  click('儲存筆記');
  expect(screen.getByRole('alert').textContent).toContain('請輸入筆記內容');
  type('候選鍵\n#複習 #第六週');
  click('儲存筆記');
  await screen.findByRole('button', { name: /候選鍵/ });
  expect(stored(scope)).toHaveLength(1);
  const id = stored(scope)[0].id;
  click('新增筆記');
  type('交易隔離 #作業');
  click('儲存筆記');
  await screen.findByRole('button', { name: /交易隔離/ });
  click('標籤篩選');
  click('複習');
  expect(screen.queryByRole('button', { name: /交易隔離/ })).toBeNull();
  click('完成');
  click(/候選鍵/);
  type('修改候選鍵 #複習');
  click('儲存修改');
  await screen.findByRole('button', { name: /修改候選鍵/ });
  expect(stored(scope).find((n: { id: string }) => n.id === id).text).toBe('修改候選鍵 #複習');
  click(/修改候選鍵/);
  click('刪除筆記');
  expect(stored(scope)).toHaveLength(2);
  click('保留');
  click('刪除筆記');
  click('刪除筆記');
  await screen.findByRole('button', { name: /交易隔離/ });
  expect(stored(scope)).toHaveLength(1);
});

it('keeps dirty drafts through scoped remounts and discards only after explicit confirmation', async () => {
  const v = render(notebook());
  fireEvent.click(await screen.findByRole('button', { name: '新增第一則筆記' }));
  type('只給本帳號的文字');
  click('取消');
  expect(screen.getByRole('heading', { name: '保留筆記草稿' })).toBeTruthy();
  click('繼續編輯');
  expect(screen.getByLabelText('筆記內容')).toHaveProperty('value', '只給本帳號的文字');
  for (const s of [
    { ...scope, ownerId: 'bob' },
    { ...scope, schoolId: 'nthu' },
    { ...scope, source: 'nuni' as const },
    { ...scope, courseId: 'other' },
  ]) {
    v.rerender(notebook(s));
    await screen.findByText('尚未有課程筆記');
    expect(screen.queryByDisplayValue('只給本帳號的文字')).toBeNull();
  }
  v.rerender(notebook());
  await screen.findByDisplayValue('只給本帳號的文字');
  click('取消');
  click('放棄修改');
  await screen.findByText('尚未有課程筆記');
  v.unmount();
  render(notebook());
  await screen.findByText('尚未有課程筆記');
  expect(await listCourseNotes(scope)).toEqual([]);
});

it('retains uncommitted text on storage failure and supports backup sharing before retrying the same note', async () => {
  const share = vi.fn(async () => {});
  Object.defineProperty(navigator, 'share', { configurable: true, value: share });
  const actual = Storage.prototype.setItem;
  const quota = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
    this: Storage,
    key: string,
    value: string,
  ) {
    if (this === window.localStorage && key === courseNotesStorageKey(scope))
      throw new Error('quota');
    return actual.call(this, key, value);
  });
  try {
    render(notebook());
    fireEvent.click(await screen.findByRole('button', { name: '新增第一則筆記' }));
    type('留下草稿 #複習');
    click('儲存筆記');
    await screen.findByText('本機儲存未完成');
    click('分享文字備份');
    expect(screen.getByLabelText('分享內容')).toHaveProperty('value', '留下草稿 #複習');
    click('開啟分享選單');
    await waitFor(() => expect(share).toHaveBeenCalledWith({ text: '留下草稿 #複習' }));
    click('返回筆記');
    expect(screen.getByLabelText('筆記內容')).toHaveProperty('value', '留下草稿 #複習');
    quota.mockRestore();
    click('重新儲存');
    await screen.findByRole('button', { name: /留下草稿/ });
    expect(stored(scope)).toHaveLength(1);
    click('匯出筆記');
    expect(screen.getByLabelText('分享內容').getAttribute('readonly')).not.toBeNull();
    expect((screen.getByLabelText('分享內容') as HTMLTextAreaElement).value).toContain('資料庫');
  } finally {
    Reflect.deleteProperty(navigator, 'share');
  }
});
it('retains a conflicting edit and can save it as a second note without replacing the newer version', async () => {
  const [note] = await saveCourseNote(scope, { id: 'old', text: '原始', expectedUpdatedAt: null });
  render(notebook());
  fireEvent.click(await screen.findByRole('button', { name: /原始/ }));
  type('我的編輯');
  await act(async () => {
    await saveCourseNote(scope, {
      id: note.id,
      text: '其他分頁已更新',
      expectedUpdatedAt: note.updatedAt,
    });
  });
  click('儲存修改');
  await screen.findByText('本機儲存未完成');
  click('另存為新筆記');
  click('儲存筆記');
  await screen.findByRole('button', { name: /其他分頁已更新/ });
  expect(screen.getByRole('button', { name: /我的編輯/ })).toBeTruthy();
});
