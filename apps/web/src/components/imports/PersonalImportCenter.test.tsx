import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  PERSONAL_IMPORT_IMAGE_UNREADABLE,
  personalImportPreviewNotice,
  personalImportSavedNotice,
  personalImportUndoBody,
  personalImportUndoneNotice,
  parsePersonalImport,
} from '@campus/shared';
import { readPersonalImportDocumentFile } from '@/lib/personalImportDocuments';
import { createPersonalImportImagePreview } from '@/lib/personalImportImagePreview';
import { recognizePersonalImportImage } from '@/lib/personalImportOcr';
import {
  deletePersonalImportAiModelCache,
  getPersonalImportAiAvailability,
  runPersonalImportAi,
} from '@/lib/personalImportAi';
import type { PersonalImportDocument } from '@campus/shared';
import { PersonalImportCenter } from './PersonalImportCenter';
import {
  personalImportsStorageKey,
  readPersonalImports,
  savePersonalImportBatch,
  changePersonalImport,
} from '@/lib/personalImports';
import { serializePersonalImportBackup, type PersonalImportRecord } from '@campus/shared';
import { browserRequest } from '@/features/nuni/Session';
import {
  personalImportDraftKey,
  personalImportPartialDraftKey,
  readPersonalImportDraft,
  readPersonalImportPartialDraft,
} from '@/lib/personalImportDrafts';
const originalShow = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');
const context = vi.hoisted(() => ({
  owner: 'guest',
  schoolId: 'pu',
  loading: false,
  session: null as {
    platformAccountId: string;
    context: string;
    isPlatformOperator: boolean;
  } | null,
}));
vi.mock('@/lib/usePersonalImports', async (actual) => ({
  ...(await actual<typeof import('@/lib/usePersonalImports')>()),
  usePersonalImportScope: () => ({
    scope: { owner: context.owner, schoolId: context.schoolId },
    scopeKey: `${context.owner}:${context.schoolId}`,
    loading: context.loading,
    schoolName: '靜宜大學',
  }),
}));
vi.mock('@/features/nuni/Session', () => ({
  useOptionalNuniSession: () => (context.session ? { session: context.session } : null),
  browserRequest: vi.fn(),
}));
vi.mock('@/lib/personalImportDocuments', () => ({ readPersonalImportDocumentFile: vi.fn() }));
vi.mock('@/lib/personalImportOcr', () => ({ recognizePersonalImportImage: vi.fn() }));
vi.mock('@/lib/personalImportAi', () => ({
  getPersonalImportAiAvailability: vi.fn(),
  runPersonalImportAi: vi.fn(),
  deletePersonalImportAiModelCache: vi.fn(),
}));
vi.mock('@/lib/personalImportImagePreview', () => ({ createPersonalImportImagePreview: vi.fn() }));
beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  vi.mocked(readPersonalImportDocumentFile).mockReset();
  vi.mocked(recognizePersonalImportImage).mockReset();
  vi.mocked(getPersonalImportAiAvailability).mockReset().mockReturnValue({
    available: true,
    downloadLabel: '約 1.0 GB',
  });
  vi.mocked(runPersonalImportAi).mockReset();
  vi.mocked(deletePersonalImportAiModelCache).mockReset().mockResolvedValue(undefined);
  vi.mocked(createPersonalImportImagePreview)
    .mockReset()
    .mockResolvedValue(new Blob(['safe pixels'], { type: 'image/png' }));
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
  sessionStorage.clear();
  context.owner = 'guest';
  context.session = null;
  vi.mocked(browserRequest).mockReset();
  context.schoolId = 'pu';
  context.loading = false;
  window.history.replaceState(null, '', '/import?kind=grades');
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: (
        _key: string,
        options: LockOptions | (() => unknown),
        callback?: () => unknown,
      ) => Promise.resolve().then(typeof options === 'function' ? options : callback),
    },
  });
  Element.prototype.scrollIntoView = vi.fn();
  // jsdom checks the application's undo lifecycle. Native modality and keyboard
  // containment are verified by the shared dialog's browser tests.
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    writable: true,
    value: vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    }),
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    writable: true,
    value: vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute('open');
    }),
  });
});
afterEach(() => {
  cleanup();
  if (originalShow) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShow);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  if (originalClose) Object.defineProperty(HTMLDialogElement.prototype, 'close', originalClose);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  document.body.style.removeProperty('overflow');
  document.documentElement.removeAttribute('data-reduced-motion');
});

it('uses the current motion preference each time an import preview is revealed', async () => {
  render(<PersonalImportCenter />);
  for (const reduced of [false, true, false]) {
    document.documentElement.dataset.reducedMotion = String(reduced);
    vi.mocked(Element.prototype.scrollIntoView).mockClear();
    await prepare();
    await waitFor(() => {
      expect(Element.prototype.scrollIntoView).toHaveBeenLastCalledWith({
        block: 'start',
        behavior: reduced ? 'instant' : 'smooth',
      });
    });
    expect(readPersonalImports(context)).toHaveLength(0);
    expect((screen.getByLabelText('成績') as HTMLInputElement).value).toBe('85');
    fireEvent.click(screen.getByRole('button', { name: '取消這份草稿' }));
  }
});
it('restores reviewed edits and excluded rows after returning to the same tab without importing them', async () => {
  const view = render(<PersonalImportCenter />);
  await prepare('課程名稱,學分,成績\n資料庫,3,85\n英文,2,90');
  fireEvent.change(screen.getAllByLabelText('成績')[0], { target: { value: '88' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /第 2 筆/ }));
  view.unmount();
  render(<PersonalImportCenter />);
  expect((screen.getAllByLabelText('成績')[0] as HTMLInputElement).value).toBe('88');
  expect((screen.getByRole('checkbox', { name: /第 2 筆/ }) as HTMLInputElement).checked).toBe(
    false,
  );
  expect(readPersonalImports(context)).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
  await screen.findByText(personalImportSavedNotice(1));
  expect(readPersonalImports(context)[0].grade).toBe('88');
  await waitFor(() => expect(sessionStorage.getItem(personalImportDraftKey(context))).toBeNull());
});

it('preserves structural parse errors when restoring a draft', async () => {
  const view = render(<PersonalImportCenter />);
  await prepare('課程名稱,學分,成績\n資料庫,3,85,錯位欄位');
  view.unmount();
  render(<PersonalImportCenter />);
  expect(
    (screen.getByRole('button', { name: '確認匯入 1 筆' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect(screen.getByText(/欄位數與標題不同/)).toBeTruthy();
});

it('keeps saved drafts isolated by account and school while allowing the original owner to resume', async () => {
  const view = render(<PersonalImportCenter />);
  await prepare();
  context.owner = 'platform:two';
  view.rerender(<PersonalImportCenter />);
  expect(screen.queryByLabelText('成績')).toBeNull();
  context.owner = 'guest';
  context.schoolId = 'ntu';
  view.rerender(<PersonalImportCenter />);
  expect(screen.queryByLabelText('成績')).toBeNull();
  context.schoolId = 'pu';
  view.rerender(<PersonalImportCenter />);
  expect((screen.getByLabelText('成績') as HTMLInputElement).value).toBe('85');
});

it('keeps a damaged stored draft until the user explicitly clears it', async () => {
  const key = personalImportDraftKey(context);
  sessionStorage.setItem(key, '{damaged');
  render(<PersonalImportCenter />);
  expect(screen.getByText(/上次的暫存草稿無法還原/)).toBeTruthy();
  await prepare();
  expect(sessionStorage.getItem(key)).toBe('{damaged');
  fireEvent.click(screen.getByRole('button', { name: '清除暫存草稿' }));
  fireEvent.click(screen.getByRole('button', { name: '繼續核對' }));
  expect(sessionStorage.getItem(key)).toBe('{damaged');
  fireEvent.click(screen.getByRole('button', { name: '清除暫存草稿' }));
  fireEvent.click(screen.getByRole('button', { name: '確認清除草稿' }));
  expect(sessionStorage.getItem(key)).toBeNull();
  expect((screen.getByLabelText('原始文字') as HTMLTextAreaElement).value).toBe('');
});

it('warns when draft storage fails and preserves edits for a later successful retry', async () => {
  render(<PersonalImportCenter />);
  const write = vi
    .spyOn(Object.getPrototypeOf(sessionStorage), 'setItem')
    .mockImplementation(() => {
      throw new Error('quota');
    });
  await prepare();
  expect(screen.getByText(/草稿暫存沒有成功/)).toBeTruthy();
  expect((screen.getByLabelText('成績') as HTMLInputElement).value).toBe('85');
  write.mockRestore();
  fireEvent.change(screen.getByLabelText('成績'), { target: { value: '88' } });
  expect(screen.queryByText(/草稿暫存沒有成功/)).toBeNull();
  expect(sessionStorage.getItem(personalImportDraftKey(context))).toContain('88');
});

it('keeps the reviewed draft when saving the actual records fails', async () => {
  render(<PersonalImportCenter />);
  await prepare();
  const draftKey = personalImportDraftKey(context);
  const originalDraft = sessionStorage.getItem(draftKey);
  const setItem = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
    if (this === localStorage && key === personalImportsStorageKey(context))
      throw new DOMException('Full', 'QuotaExceededError');
    setItem.call(this, key, value);
  });
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
  await screen.findByText(/這次沒有存成/);
  expect(readPersonalImports(context)).toHaveLength(0);
  expect(sessionStorage.getItem(draftKey)).toBe(originalDraft);
  expect((screen.getByLabelText('成績') as HTMLInputElement).value).toBe('85');
});

it('does not discard an unreadable previous draft after saving newly entered records', async () => {
  const draftKey = personalImportDraftKey(context);
  sessionStorage.setItem(draftKey, '{damaged');
  render(<PersonalImportCenter />);
  await prepare();
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
  await screen.findByText(personalImportSavedNotice(1));
  expect(readPersonalImports(context)).toHaveLength(1);
  expect(sessionStorage.getItem(draftKey)).toBe('{damaged');
});
async function prepare(text = '課程名稱,學分,成績\n資料庫,3,85') {
  fireEvent.change(screen.getByLabelText('這份資料的學年度'), { target: { value: '115' } });
  fireEvent.change(screen.getByLabelText('學期'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('原始文字'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: '整理成待確認清單' }));
}
async function confirmUndo() {
  fireEvent.click(screen.getByRole('button', { name: '撤銷上次匯入' }));
  fireEvent.click(screen.getByRole('button', { name: '撤銷' }));
}
async function savedRecordsForEditing() {
  const parsed = parsePersonalImport('課程名稱,學分,成績\n資料庫,3,85\n英文,2,90', {
    kind: 'grades', schoolId: context.schoolId, academicYear: '115', semester: '1',
  });
  await savePersonalImportBatch(context, parsed.rows);
  return readPersonalImports(context);
}

function holdRecordWrite() {
  return holdPersonalImportLock();
}

it('opens saved-record editing at the first field and restores its opener on a clean cancel', async () => {
  await savedRecordsForEditing();
  render(<PersonalImportCenter />);
  const opener = await screen.findByRole('button', { name: '編輯 資料庫' });
  fireEvent.click(opener);
  const dialog = screen.queryByRole('dialog', { name: '編輯 資料庫' })!;
  expect(dialog).not.toBeNull();
  expect(dialog.tagName).toBe('DIALOG');
  expect(document.activeElement).toBe(within(dialog).getByLabelText('名稱'));
  const unload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(unload);
  expect(unload.defaultPrevented).toBe(false);
  fireEvent.click(within(dialog).getByRole('button', { name: '取消編輯' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(opener);
});

it('reveals the saved-record name when a long dialog heading puts initial focus outside its viewport', async () => {
  const original = (await savedRecordsForEditing())[0];
  const title = '資料庫管理與資訊應用'.repeat(6);
  await changePersonalImport(context, original, { ...original, title });
  render(<PersonalImportCenter />);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
    return this.tagName === 'DIALOG' ? 180 : 0;
  });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.tagName === 'DIALOG'
      ? new DOMRect(10, 20, 300, 180)
      : new DOMRect(30, 260, 240, 44);
  });
  fireEvent.click(await screen.findByRole('button', { name: `編輯 ${title}` }));
  const field = within(screen.getByRole('dialog')).getByLabelText('名稱');
  expect(document.activeElement).toBe(field);
  expect(Element.prototype.scrollIntoView).toHaveBeenLastCalledWith({ behavior: 'instant', block: 'nearest' });
  expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(field);
});

it('keeps dirty saved-record changes through another edit request and an Escape cancellation', async () => {
  await savedRecordsForEditing();
  render(<PersonalImportCenter />);
  const opener = await screen.findByRole('button', { name: '編輯 資料庫' });
  const other = screen.getByRole('button', { name: '編輯 英文' });
  fireEvent.click(opener);
  const dialog = screen.getByRole('dialog', { name: '編輯 資料庫' });
  const grade = within(dialog).getByLabelText('成績') as HTMLInputElement;
  fireEvent.change(grade, { target: { value: '88' } });
  fireEvent.click(other);
  expect(grade.value).toBe('88');
  expect(screen.queryByRole('dialog', { name: '編輯 英文' })).toBeNull();
  const unload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(unload);
  expect(unload.defaultPrevented).toBe(true);
  grade.focus();
  fireEvent(dialog, new Event('cancel', { cancelable: true }));
  const confirmation = screen.getByRole('dialog', { name: '放棄這筆修改？' });
  fireEvent.click(within(confirmation).getByRole('button', { name: '繼續編輯' }));
  expect(grade.value).toBe('88');
  expect(document.activeElement).toBe(grade);
  fireEvent.click(within(dialog).getByRole('button', { name: '取消編輯' }));
  fireEvent.click(screen.getByRole('button', { name: '放棄修改' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(opener);
  expect(readPersonalImports(context)[0].grade).toBe('85');
  const after = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(after);
  expect(after.defaultPrevented).toBe(false);
});

it('validates saved-record form submission, focuses the invalid field, and saves through Enter semantics', async () => {
  await savedRecordsForEditing();
  render(<PersonalImportCenter />);
  fireEvent.click(await screen.findByRole('button', { name: '編輯 資料庫' }));
  const dialog = screen.getByRole('dialog', { name: '編輯 資料庫' });
  const form = within(dialog).getByRole('form', { name: '修改個人紀錄' });
  const name = within(dialog).getByLabelText('名稱') as HTMLInputElement;
  fireEvent.change(name, { target: { value: '' } });
  fireEvent.submit(form);
  expect(within(dialog).getByRole('alert').textContent).toContain('請先修正');
  expect(document.activeElement).toBe(name);
  expect(readPersonalImports(context)[0].title).toBe('資料庫');
  fireEvent.change(name, { target: { value: '資料庫管理' } });
  fireEvent.submit(form);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(readPersonalImports(context).find((row) => row.title === '資料庫管理')).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '編輯 資料庫管理' }));
});

it('does not rewrite an unchanged imported record when the editor is submitted with Enter', async () => {
  const [original] = await savedRecordsForEditing();
  render(<PersonalImportCenter />);
  fireEvent.click(await screen.findByRole('button', { name: '編輯 資料庫' }));
  const dialog = screen.getByRole('dialog', { name: '編輯 資料庫' });
  const form = within(dialog).getByRole('form', { name: '修改個人紀錄' });
  fireEvent.submit(form);
  expect(screen.getByRole('dialog', { name: '編輯 資料庫' })).toBe(dialog);
  const kept = readPersonalImports(context).find((row) => row.id === original.id);
  expect(kept).toEqual(original);
  expect(kept?.batchId).toBe(original.batchId);
  expect(kept?.importedAt).toBe(original.importedAt);
  expect((within(dialog).getByRole('button', { name: '儲存修改' }) as HTMLButtonElement).disabled).toBe(false);
});

it('validates an unchanged imported record when the editor is submitted with Enter', async () => {
  const first = (await savedRecordsForEditing())[0];
  await changePersonalImport(context, first, { ...first, linkedCourseId: 'course-not-joined' });
  const original = readPersonalImports(context).find((row) => row.id === first.id)!;
  render(<PersonalImportCenter />);
  fireEvent.click(await screen.findByRole('button', { name: '編輯 資料庫' }));
  const dialog = screen.getByRole('dialog', { name: '編輯 資料庫' });
  const form = within(dialog).getByRole('form', { name: '修改個人紀錄' });
  expect((within(dialog).getByRole('button', { name: '儲存修改' }) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.submit(form);
  expect(within(dialog).getByRole('alert').textContent).toContain('課程連結尚未確認');
  const kept = readPersonalImports(context).find((row) => row.id === original.id);
  expect(kept).toEqual(original);
  expect(kept?.batchId).toBe(original.batchId);
  expect(kept?.importedAt).toBe(original.importedAt);
});

it('keeps a failed saved-record save and its error inside the editor', async () => {
  await savedRecordsForEditing();
  render(<PersonalImportCenter />);
  fireEvent.click(await screen.findByRole('button', { name: '編輯 資料庫' }));
  const dialog = screen.getByRole('dialog', { name: '編輯 資料庫' });
  const grade = within(dialog).getByLabelText('成績') as HTMLInputElement;
  fireEvent.change(grade, { target: { value: '88' } });
  const storageMethods = Object.hasOwn(localStorage, 'setItem') ? localStorage : Object.getPrototypeOf(localStorage);
  vi.spyOn(storageMethods, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  fireEvent.submit(within(dialog).getByRole('form', { name: '修改個人紀錄' }));
  await waitFor(() => expect(within(dialog).getByRole('alert').textContent).toContain('沒有存成'));
  expect(grade.value).toBe('88');
  expect(grade.disabled).toBe(false);
  expect(readPersonalImports(context)[0].grade).toBe('85');
});

it('blocks duplicate saved-record writes and closing while a storage lock is pending', async () => {
  const original = (await savedRecordsForEditing())[0];
  render(<PersonalImportCenter />);
  fireEvent.click(await screen.findByRole('button', { name: '編輯 資料庫' }));
  const dialog = screen.getByRole('dialog', { name: '編輯 資料庫' });
  const grade = within(dialog).getByLabelText('成績') as HTMLInputElement;
  fireEvent.change(grade, { target: { value: '88' } });
  const lock = holdRecordWrite();
  const form = within(dialog).getByRole('form', { name: '修改個人紀錄' });
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(lock.request).toHaveBeenCalledOnce();
  expect((grade.closest('fieldset') as HTMLFieldSetElement).disabled).toBe(true);
  expect(within(dialog).queryByRole('button', { name: '關閉視窗' })).toBeNull();
  fireEvent(dialog, new Event('cancel', { cancelable: true }));
  fireEvent.click(within(dialog).getByRole('button', { name: '取消編輯' }));
  expect(screen.getAllByRole('dialog')).toEqual([dialog]);
  expect(readPersonalImports(context).find((row) => row.id === original.id)?.grade).toBe('85');
  await act(async () => { lock.release(); });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(readPersonalImports(context).find((row) => row.id === original.id)?.grade).toBe('88');
});

it('restores saved-record search focus when a saved rename no longer matches the filter', async () => {
  await savedRecordsForEditing();
  render(<PersonalImportCenter />);
  const search = screen.getByRole('searchbox', { name: '搜尋個人紀錄' });
  fireEvent.change(search, { target: { value: '資料庫' } });
  fireEvent.click(await screen.findByRole('button', { name: '編輯 資料庫' }));
  const editor = screen.getByRole('dialog', { name: '編輯 資料庫' });
  fireEvent.change(within(editor).getByLabelText('名稱'), { target: { value: '資訊管理' } });
  fireEvent.submit(within(editor).getByRole('form', { name: '修改個人紀錄' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.queryByRole('button', { name: '編輯 資訊管理' })).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(search));
  expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(search);
  expect(readPersonalImports(context).some((row) => row.title === '資訊管理')).toBe(true);
});

it('reveals an unconfirmed saved-record course link when form validation needs it', async () => {
  const original = (await savedRecordsForEditing())[0];
  await changePersonalImport(context, original, { ...original, linkedCourseId: 'course-not-joined' });
  render(<PersonalImportCenter />);
  fireEvent.click(await screen.findByRole('button', { name: '編輯 資料庫' }));
  const editor = screen.getByRole('dialog', { name: '編輯 資料庫' });
  fireEvent.submit(within(editor).getByRole('form', { name: '修改個人紀錄' }));
  const link = within(editor).getByRole('combobox', { name: '連結我的課程' });
  expect(within(editor).getByRole('alert').textContent).toContain('課程連結尚未確認');
  expect(document.activeElement).toBe(link);
  expect((link.closest('details') as HTMLDetailsElement).open).toBe(true);
});

it('reopens a manually collapsed saved-record section before focusing its invalid field', async () => {
  await savedRecordsForEditing();
  render(<PersonalImportCenter />);
  fireEvent.click(await screen.findByRole('button', { name: '編輯 資料庫' }));
  const editor = screen.getByRole('dialog', { name: '編輯 資料庫' });
  const year = within(editor).getByLabelText('學年度');
  fireEvent.change(year, { target: { value: '' } });
  const section = year.closest('details')!;
  section.open = false;
  fireEvent(section, new Event('toggle'));
  expect(section.open).toBe(false);
  fireEvent.submit(within(editor).getByRole('form', { name: '修改個人紀錄' }));
  expect(section.open).toBe(true);
  expect(document.activeElement).toBe(year);
});

it('keeps the original saved-record snapshot when another tab updates the ledger', async () => {
  const original = (await savedRecordsForEditing())[0];
  render(<PersonalImportCenter />);
  fireEvent.click(await screen.findByRole('button', { name: '編輯 資料庫' }));
  const dialog = screen.getByRole('dialog', { name: '編輯 資料庫' });
  const grade = within(dialog).getByLabelText('成績') as HTMLInputElement;
  fireEvent.change(grade, { target: { value: '88' } });
  await act(async () => { await changePersonalImport(context, original, { ...original, grade: '91' }); });
  expect(grade.value).toBe('88');
  fireEvent.submit(within(dialog).getByRole('form', { name: '修改個人紀錄' }));
  await waitFor(() => expect(within(dialog).getByRole('alert').textContent).toContain('另一個頁面'));
  expect(readPersonalImports(context).find((row) => row.id === original.id)?.grade).toBe('91');
  expect(grade.value).toBe('88');
});

it('hides the saved-record portal while identity is paused, resumes the same scope, and clears another account', async () => {
  await savedRecordsForEditing();
  const view = render(<PersonalImportCenter />);
  fireEvent.click(await screen.findByRole('button', { name: '編輯 資料庫' }));
  fireEvent.change(within(screen.getByRole('dialog')).getByLabelText('成績'), { target: { value: '88' } });
  context.loading = true;
  view.rerender(<PersonalImportCenter />);
  expect(screen.queryByRole('dialog')).toBeNull();
  context.loading = false;
  view.rerender(<PersonalImportCenter />);
  expect((within(screen.getByRole('dialog')).getByLabelText('成績') as HTMLInputElement).value).toBe('88');
  context.owner = 'platform:another-owner';
  view.rerender(<PersonalImportCenter />);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('資料庫')).toBeNull();
});

it.each(['account', 'school', 'pause'] as const)(
  'rejects a queued saved-record write after a %s change without exposing the old editor',
  async (change) => {
    const originalScope = { owner: context.owner, schoolId: context.schoolId };
    const original = (await savedRecordsForEditing())[0];
    const view = render(<PersonalImportCenter />);
    fireEvent.click(await screen.findByRole('button', { name: '編輯 資料庫' }));
    const editor = screen.getByRole('dialog', { name: '編輯 資料庫' });
    fireEvent.change(within(editor).getByLabelText('成績'), { target: { value: '88' } });
    const lock = holdRecordWrite();
    fireEvent.submit(within(editor).getByRole('form', { name: '修改個人紀錄' }));
    if (change === 'account') context.owner = 'platform:another-owner';
    else if (change === 'school') context.schoolId = 'ntu';
    else context.loading = true;
    view.rerender(<PersonalImportCenter />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(lock.request.mock.calls[0][1].signal?.aborted).toBe(true);
    await act(async () => { lock.release(); });
    expect(readPersonalImports(originalScope).find((row) => row.id === original.id)?.grade).toBe('85');
    if (change === 'pause') {
      context.loading = false;
      view.rerender(<PersonalImportCenter />);
      const resumed = screen.getByRole('dialog', { name: '編輯 資料庫' });
      expect((within(resumed).getByLabelText('成績') as HTMLInputElement).value).toBe('88');
      expect(within(resumed).getByRole('alert').textContent).toBe('正在確認帳號與校園，這次等待已停止。');
    } else {
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(readPersonalImports(context)).toHaveLength(0);
    }
  },
);

it('confirms saved-record removal by name and returns focus to record search after deletion', async () => {
  const original = (await savedRecordsForEditing())[0];
  render(<PersonalImportCenter />);
  fireEvent.click(await screen.findByRole('button', { name: '編輯 資料庫' }));
  const editor = screen.getByRole('dialog', { name: '編輯 資料庫' });
  fireEvent.click(within(editor).getByRole('button', { name: '移除這筆' }));
  const confirmation = screen.getByRole('dialog', { name: '移除「資料庫」？' });
  expect(document.activeElement).toBe(within(confirmation).getByRole('button', { name: '保留紀錄' }));
  expect(readPersonalImports(context).some((row) => row.id === original.id)).toBe(true);
  fireEvent.click(within(confirmation).getByRole('button', { name: '確認移除' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(readPersonalImports(context).some((row) => row.id === original.id)).toBe(false);
  const search = screen.getByRole('searchbox', { name: '搜尋個人紀錄' });
  await waitFor(() => expect(document.activeElement).toBe(search));
  expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(search);
});

it('keeps saved-record removal pending until one storage write completes', async () => {
  const original = (await savedRecordsForEditing())[0];
  render(<PersonalImportCenter />);
  fireEvent.click(await screen.findByRole('button', { name: '編輯 資料庫' }));
  const editor = screen.getByRole('dialog', { name: '編輯 資料庫' });
  fireEvent.click(within(editor).getByRole('button', { name: '移除這筆' }));
  const confirmation = screen.getByRole('dialog', { name: '移除「資料庫」？' });
  const confirm = within(confirmation).getByRole('button', { name: '確認移除' });
  const lock = holdRecordWrite();
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  fireEvent(confirmation, new Event('cancel', { cancelable: true }));
  fireEvent.click(within(confirmation).getByRole('button', { name: '保留紀錄' }));
  expect(lock.request).toHaveBeenCalledOnce();
  expect(screen.getByRole('dialog', { name: '移除「資料庫」？' })).toBe(confirmation);
  expect((within(editor).getByLabelText('名稱').closest('fieldset') as HTMLFieldSetElement).disabled).toBe(true);
  const unload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(unload);
  expect(unload.defaultPrevented).toBe(true);
  expect(readPersonalImports(context).some((row) => row.id === original.id)).toBe(true);
  await act(async () => { lock.release(); });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(readPersonalImports(context).some((row) => row.id === original.id)).toBe(false);
});

it('keeps a failed saved-record removal open with an error and retains the stored record', async () => {
  const original = (await savedRecordsForEditing())[0];
  render(<PersonalImportCenter />);
  fireEvent.click(await screen.findByRole('button', { name: '編輯 資料庫' }));
  const editor = screen.getByRole('dialog', { name: '編輯 資料庫' });
  fireEvent.click(within(editor).getByRole('button', { name: '移除這筆' }));
  const confirmation = screen.getByRole('dialog', { name: '移除「資料庫」？' });
  const storageMethods = Object.hasOwn(localStorage, 'setItem') ? localStorage : Object.getPrototypeOf(localStorage);
  vi.spyOn(storageMethods, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  fireEvent.click(within(confirmation).getByRole('button', { name: '確認移除' }));
  await waitFor(() => expect(within(confirmation).getByRole('alert')).toBeTruthy());
  expect(confirmation.textContent).toContain('沒有存成');
  expect(readPersonalImports(context).some((row) => row.id === original.id)).toBe(true);
  fireEvent.click(within(confirmation).getByRole('button', { name: '保留紀錄' }));
  expect(screen.queryByRole('dialog', { name: '移除「資料庫」？' })).toBeNull();
  expect(within(editor).getByRole('alert').textContent).toContain('沒有存成');
});

it('reviews edits before persistence, reimport dedupes, undo only reverses the new batch', async () => {
  render(<PersonalImportCenter />);
  await prepare();
  expect(screen.getByText(personalImportPreviewNotice(1))).toBeTruthy();
  expect(readPersonalImports(context)).toHaveLength(0);
  fireEvent.change(screen.getByLabelText('成績'), { target: { value: '88' } });
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
  await screen.findByText(personalImportSavedNotice(1));
  expect(readPersonalImports(context)[0].grade).toBe('88');
  await prepare('課程名稱,學分,成績\n資料庫,3,88');
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
  await screen.findByText(personalImportSavedNotice(0));
  await confirmUndo();
  await screen.findByText(personalImportUndoneNotice(1));
  await waitFor(() => expect(readPersonalImports(context)).toHaveLength(0));
});
it('blocks malformed table rows despite otherwise valid fields', async () => {
  render(<PersonalImportCenter />);
  await prepare('課程名稱,學分,成績\n資料庫,3,85,錯位欄位');
  expect(
    (screen.getByRole('button', { name: '確認匯入 1 筆' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect(screen.getByText(/欄位數與標題不同/)).toBeTruthy();
  expect(readPersonalImports(context)).toHaveLength(0);
});
it('clears draft and private records synchronously on account change', async () => {
  const view = render(<PersonalImportCenter />);
  await prepare();
  context.owner = 'platform:two';
  view.rerender(<PersonalImportCenter />);
  expect(screen.queryByRole('button', { name: '確認匯入 1 筆' })).toBeNull();
  expect((screen.getByLabelText('原始文字') as HTMLTextAreaElement).value).toBe('');
});
it('starts new pasted data without inheriting the previous screenshot source', async () => {
  const { recognizePersonalImportImage } = await import('@/lib/personalImportOcr');
  vi.mocked(recognizePersonalImportImage).mockResolvedValue('課程名稱,學分,成績\n資料庫,3,85');
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
  render(<PersonalImportCenter />);
  fireEvent.change(screen.getByLabelText('這份資料的學年度'), { target: { value: '115' } });
  fireEvent.change(screen.getByLabelText('學期'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('選擇截圖或檔案'), {
    target: { files: [new File(['test'], 'grades.png', { type: 'image/png' })] },
  });
  await screen.findByRole('button', { name: '確認匯入 1 筆' });
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
  await screen.findByText(personalImportSavedNotice(1));
  await prepare('課程名稱,學分,成績\n英文,2,90');
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
  await waitFor(() => expect(readPersonalImports(context)).toHaveLength(2));
  expect(readPersonalImports(context)[0].source).toMatchObject({
    type: 'screenshot',
    name: 'grades.png',
  });
  expect(readPersonalImports(context)[1].source).toMatchObject({ type: 'paste' });
  expect(readPersonalImports(context)[1].source.name).toBeUndefined();
});
it('imports an all-day event and keeps academic fields optional', async () => {
  window.history.replaceState(null, '', '/import?kind=events');
  render(<PersonalImportCenter />);
  fireEvent.change(screen.getByLabelText('原始文字'), {
    target: { value: '活動名稱,日期,全天\n校慶,2026-10-24,是' },
  });
  fireEvent.click(screen.getByRole('button', { name: '整理成待確認清單' }));
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
  await waitFor(() => expect(readPersonalImports(context)).toHaveLength(1));
  expect(readPersonalImports(context)[0]).toMatchObject({
    title: '校慶',
    allDay: true,
    date: '2026-10-24',
  });
});
it('ignores OCR completion after switching accounts', async () => {
  const { recognizePersonalImportImage } = await import('@/lib/personalImportOcr');
  let resolve!: (text: string) => void;
  vi.mocked(recognizePersonalImportImage).mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
  const view = render(<PersonalImportCenter />);
  fireEvent.change(screen.getByLabelText('選擇截圖或檔案'), {
    target: { files: [new File(['test'], 'grades.png', { type: 'image/png' })] },
  });
  await waitFor(() => expect(recognizePersonalImportImage).toHaveBeenCalledOnce());
  context.owner = 'platform:two';
  view.rerender(<PersonalImportCenter />);
  await act(async () => resolve('課程名稱,學分,成績\n舊帳號秘密,3,90'));
  expect(screen.queryByText(/舊帳號秘密/)).toBeNull();
  expect((screen.getByLabelText('原始文字') as HTMLTextAreaElement).value).toBe('');
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview');
});
it('keeps a same-account draft hidden while the session revalidates', async () => {
  const view = render(<PersonalImportCenter />);
  await prepare();
  context.loading = true;
  view.rerender(<PersonalImportCenter />);
  expect(screen.queryByRole('button', { name: '確認匯入 1 筆' })).toBeNull();
  context.loading = false;
  view.rerender(<PersonalImportCenter />);
  expect(screen.getByRole('button', { name: '確認匯入 1 筆' })).toBeTruthy();
  expect((screen.getByLabelText('名稱') as HTMLInputElement).value).toBe('資料庫');
});
it('allows a corrected OCR field without dismissing unrelated structural errors', async () => {
  window.history.replaceState(null, '', '/import?kind=timetable');
  render(<PersonalImportCenter />);
  await prepare('課程名稱,星期,開始節次,結束節次\n資料庫,星期一上午,3,4');
  expect(
    (screen.getByRole('button', { name: '確認匯入 1 筆' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent.change(screen.getByLabelText('星期'), { target: { value: '1' } });
  expect(
    (screen.getByRole('button', { name: '確認匯入 1 筆' }) as HTMLButtonElement).disabled,
  ).toBe(false);
});
it('cannot flatten a recurring ICS event into one confirmed personal record', async () => {
  window.history.replaceState(null, '', '/import?kind=events');
  render(<PersonalImportCenter />);
  fireEvent.change(screen.getByLabelText('原始文字'), {
    target: {
      value:
        'BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nSUMMARY:每週讀書\nDTSTART;TZID=Asia/Taipei:20261020T180000\nDTEND;TZID=Asia/Taipei:20261020T190000\nRRULE:FREQ=WEEKLY;COUNT=10\nEND:VEVENT\nEND:VCALENDAR',
    },
  });
  fireEvent.click(screen.getByRole('button', { name: '整理成待確認清單' }));
  expect(
    (screen.getByRole('button', { name: '確認匯入 1 筆' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect(readPersonalImports(context)).toHaveLength(0);
});

it('saves only an explicitly selected accessible class as a personal link without granting membership', async () => {
  const platformAccountId = 'pa_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const linkedWorkspaceId = 'cw_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const archivedId = 'cw_bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';
  context.owner = `platform:${platformAccountId}`;
  context.session = {
    platformAccountId,
    context: 'verified-account-context',
    isPlatformOperator: false,
  };
  vi.mocked(browserRequest).mockResolvedValue({
    workspaces: [
      { id: linkedWorkspaceId, title: '資料庫', state: 'active', memberRole: 'student' },
      { id: archivedId, title: '上學期資料庫', state: 'archived', memberRole: 'student' },
    ],
  });
  render(<PersonalImportCenter />);
  await prepare();
  const selector = screen.getByLabelText('連結我的課程') as HTMLSelectElement;
  await waitFor(() =>
    expect(Array.from(selector.options, (option) => option.value)).toEqual(['', linkedWorkspaceId]),
  );
  // A same-name course does not auto-link; the user must choose from the returned active list.
  expect(selector.value).toBe('');
  expect(readPersonalImports(context)).toHaveLength(0);
  fireEvent.change(selector, { target: { value: linkedWorkspaceId } });
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
  await screen.findByText(personalImportSavedNotice(1));
  expect(readPersonalImports(context)).toEqual([
    expect.objectContaining({
      kind: 'grades',
      title: '資料庫',
      linkedCourseId: linkedWorkspaceId,
      grade: '85',
      credits: 3,
    }),
  ]);
  expect(readPersonalImports({ owner: 'guest', schoolId: 'pu' })).toHaveLength(0);
  expect(screen.getByRole('link', { name: '開啟連結的課程 →' }).getAttribute('href')).toBe(
    `/classroom/course/${linkedWorkspaceId}`,
  );
  // The only server call is the accessible-list GET; import never submits membership/role changes.
  expect(vi.mocked(browserRequest).mock.calls).toEqual([
    ['class-workspaces', 'verified-account-context', undefined],
  ]);
});

it('with sync enabled, saving only reports the local add and does not claim the account already has it', async () => {
  const platformAccountId = 'pa_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  context.owner = `platform:${platformAccountId}`;
  context.session = {
    platformAccountId,
    context: 'verified-account-context',
    isPlatformOperator: false,
  };
  vi.mocked(browserRequest).mockResolvedValue({ workspaces: [] });
  localStorage.setItem(
    personalImportsStorageKey({ owner: context.owner, schoolId: 'pu' }),
    JSON.stringify({ version: 1, records: [], sync: { enabled: true, base: null } }),
  );
  render(<PersonalImportCenter />);
  await prepare();
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
  await screen.findByText(personalImportSavedNotice(1, true));
  expect(screen.queryByText(/還沒同步到你的帳號，同步狀態請看下方/)).toBeNull();
  expect(screen.queryByText(/資料只存在這台裝置/)).toBeNull();
});

it('asks before undoing and keeps records when the person chooses not to', async () => {
  render(<PersonalImportCenter />);
  await prepare();
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
  await screen.findByText(personalImportSavedNotice(1));
  fireEvent.click(screen.getByRole('button', { name: '撤銷上次匯入' }));
  const dialog = screen.getByRole('dialog', { name: '撤銷上次匯入？' });
  expect(dialog).toBeTruthy();
  expect(screen.getByText(personalImportUndoBody(1))).toBeTruthy();
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '先不要' })),
  );
  fireEvent.click(screen.getByRole('button', { name: '先不要' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(readPersonalImports(context)).toHaveLength(1);
});

it.each(['escape', 'backdrop'] as const)(
  'returns to the undo opener on %s without deleting records',
  async (dismiss) => {
    render(<PersonalImportCenter />);
    await prepare();
    fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
    await screen.findByText(personalImportSavedNotice(1));
    const opener = screen.getByRole('button', { name: '撤銷上次匯入' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: '撤銷上次匯入？' });
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: '先不要' }));
    expect(document.getElementById(dialog.getAttribute('aria-describedby')!)?.textContent).toBe(
      personalImportUndoBody(1),
    );
    if (dismiss === 'escape') {
      fireEvent(dialog, new Event('cancel', { cancelable: true }));
    } else {
      fireEvent(
        dialog,
        new MouseEvent('pointerdown', { bubbles: true, clientX: -10, clientY: -10 }),
      );
      fireEvent.click(dialog, { clientX: -10, clientY: -10 });
    }
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(document.body.style.overflow).toBe('');
    expect(readPersonalImports(context)).toHaveLength(1);
  },
);

function holdPersonalImportLock() {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const request = vi.fn((_key: string, { signal }: LockOptions, action: () => unknown) =>
    new Promise((resolve, reject) => {
      const cancel = () => reject(signal?.reason);
      signal?.addEventListener('abort', cancel, { once: true });
      void gate.then(() => {
        signal?.removeEventListener('abort', cancel);
        if (!signal?.aborted) resolve(action());
      }).catch(reject);
    }),
  );
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } });
  return { release, request };
}

it.each(['release', 'cancel'] as const)(
  'closes the undo modal while waiting for the lock (%s)',
  async (outcome) => {
    render(<PersonalImportCenter />);
    await prepare();
    fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
    await screen.findByText(personalImportSavedNotice(1));
    const lock = holdPersonalImportLock();
    await confirmUndo();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body.style.overflow).toBe('');
    expect(lock.request).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: '撤銷上次匯入' })).toHaveProperty('disabled', true);
    expect(readPersonalImports(context)).toHaveLength(1);
    expect(screen.queryByText(personalImportUndoneNotice(1))).toBeNull();
    const search = screen.getByRole('searchbox', { name: '搜尋個人紀錄' });
    fireEvent.change(search, { target: { value: '查無這門課' } });
    expect(screen.getByText('還沒有符合的個人紀錄。')).toBeTruthy();
    fireEvent.change(search, { target: { value: '資料庫' } });
    expect(screen.getByRole('button', { name: '編輯 資料庫' })).toBeTruthy();

    if (outcome === 'cancel') {
      fireEvent.click(screen.getByRole('button', { name: '取消等待' }));
      await screen.findByText('已取消等待，這次操作未變更個人紀錄。');
      expect(lock.request.mock.calls[0][1].signal?.aborted).toBe(true);
    }
    await act(async () => lock.release());
    if (outcome === 'release') {
      await screen.findByText(personalImportUndoneNotice(1));
      expect(readPersonalImports(context)).toHaveLength(0);
    } else {
      expect(readPersonalImports(context)).toHaveLength(1);
      expect(screen.getByRole('button', { name: '撤銷上次匯入' })).toHaveProperty('disabled', false);
    }
    expect(screen.queryByRole('button', { name: '取消等待' })).toBeNull();
  },
);

it('reports an unsuccessful undo on the page and preserves the batch for a later retry', async () => {
  render(<PersonalImportCenter />);
  await prepare();
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
  await screen.findByText(personalImportSavedNotice(1));
  const setItem = Storage.prototype.setItem;
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
    this: Storage,
    key,
    value,
  ) {
    if (this === localStorage && key === personalImportsStorageKey(context))
      throw new DOMException('Full', 'QuotaExceededError');
    setItem.call(this, key, value);
  });
  await confirmUndo();
  expect(screen.queryByRole('dialog')).toBeNull();
  await screen.findByText(/這次沒有存成/);
  expect(readPersonalImports(context)).toHaveLength(1);
  expect(screen.queryByText(personalImportUndoneNotice(1))).toBeNull();
  write.mockRestore();
  await confirmUndo();
  await screen.findByText(personalImportUndoneNotice(1));
  expect(readPersonalImports(context)).toHaveLength(0);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('hides the portalled confirmation while the account scope is being revalidated', async () => {
  const view = render(<PersonalImportCenter />);
  await prepare();
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
  await screen.findByText(personalImportSavedNotice(1));
  fireEvent.click(screen.getByRole('button', { name: '撤銷上次匯入' }));
  expect(screen.getByRole('dialog', { name: '撤銷上次匯入？' })).toBeTruthy();
  context.loading = true;
  view.rerender(<PersonalImportCenter />);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.body.style.overflow).toBe('');
  expect(screen.getByText('正在確認資料儲存位置…')).toBeTruthy();
  context.loading = false;
  view.rerender(<PersonalImportCenter />);
  expect(screen.getByRole('dialog', { name: '撤銷上次匯入？' })).toBeTruthy();
  expect(readPersonalImports(context)).toHaveLength(1);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '先不要' }));
});

it.each(['owner', 'schoolId'] as const)(
  'does not complete an old undo after the %s changes',
  async (field) => {
    const view = render(<PersonalImportCenter />);
    await prepare();
    fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
    await screen.findByText(personalImportSavedNotice(1));
    const originalScope = { owner: context.owner, schoolId: context.schoolId };
    const lock = holdPersonalImportLock();
    await confirmUndo();
    context[field] = field === 'owner' ? 'platform:another' : 'nthu';
    view.rerender(<PersonalImportCenter />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(lock.request.mock.calls[0][1].signal?.aborted).toBe(true);
    await act(async () => lock.release());
    expect(readPersonalImports(originalScope)).toHaveLength(1);
    expect(readPersonalImports(context)).toHaveLength(0);
    expect(screen.queryByText(personalImportUndoneNotice(1))).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  },
);

it('shows a Chinese notice when the screenshot file cannot be opened', async () => {
  const { recognizePersonalImportImage } = await import('@/lib/personalImportOcr');
  vi.mocked(recognizePersonalImportImage).mockRejectedValue(
    new Error('The source image could not be decoded.'),
  );
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
  render(<PersonalImportCenter />);
  fireEvent.change(screen.getByLabelText('選擇截圖或檔案'), {
    target: { files: [new File(['test'], 'broken.png', { type: 'image/png' })] },
  });
  await screen.findByText(PERSONAL_IMPORT_IMAGE_UNREADABLE);
  expect(screen.queryByText(/could not be decoded/i)).toBeNull();
  expect(screen.queryByAltText('你選擇的資料截圖，僅供核對')).toBeNull();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview');
});

it('previews only the encoded PNG, keeps the original file for OCR, and releases it after saving', async () => {
  const original = new File(['original JPEG'], 'grades.jpg', { type: 'image/jpeg' });
  const png = new Blob(['encoded PNG'], { type: 'image/png' });
  vi.mocked(createPersonalImportImagePreview).mockResolvedValue(png);
  vi.mocked(recognizePersonalImportImage).mockResolvedValue('課程名稱,學分,成績\n資料庫,3,85');
  const view = render(<PersonalImportCenter />);
  fireEvent.change(screen.getByLabelText('這份資料的學年度'), { target: { value: '115' } });
  fireEvent.change(screen.getByLabelText('學期'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('選擇截圖或檔案'), { target: { files: [original] } });
  await screen.findByRole('button', { name: '確認匯入 1 筆' });
  expect(URL.createObjectURL).toHaveBeenCalledExactlyOnceWith(png);
  expect(URL.createObjectURL).not.toHaveBeenCalledWith(original);
  expect(recognizePersonalImportImage).toHaveBeenCalledWith(
    original,
    expect.any(AbortSignal),
    expect.any(Function),
    'grades',
  );
  expect(screen.getByAltText('你選擇的資料截圖，僅供核對').getAttribute('src')).toBe(
    'blob:preview',
  );
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
  await screen.findByText(personalImportSavedNotice(1));
  expect(screen.queryByAltText('你選擇的資料截圖，僅供核對')).toBeNull();
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:preview');
  view.unmount();
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
});

it('rejects a failed image preview without exposing the file or losing existing draft text', async () => {
  vi.mocked(createPersonalImportImagePreview).mockRejectedValue(
    new Error('請選 PNG、JPEG 或 WebP 圖片。'),
  );
  render(<PersonalImportCenter />);
  fireEvent.change(screen.getByLabelText('原始文字'), { target: { value: '尚未整理的原始文字' } });
  fireEvent.change(screen.getByLabelText('選擇截圖或檔案'), {
    target: {
      files: [new File(['<svg onload="alert(1)"></svg>'], 'unsafe.svg', { type: 'image/svg+xml' })],
    },
  });
  await screen.findByText('請選 PNG、JPEG 或 WebP 圖片。');
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  expect(recognizePersonalImportImage).not.toHaveBeenCalled();
  expect(screen.queryByAltText('你選擇的資料截圖，僅供核對')).toBeNull();
  expect((screen.getByLabelText('原始文字') as HTMLTextAreaElement).value).toBe(
    '尚未整理的原始文字',
  );
});

it.each(['cancel', 'account', 'school', 'paused'] as const)(
  'discards a late preview after %s without starting OCR or creating a URL',
  async (change) => {
    let finish!: (blob: Blob) => void;
    vi.mocked(createPersonalImportImagePreview).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = render(<PersonalImportCenter />);
    fireEvent.change(screen.getByLabelText('選擇截圖或檔案'), {
      target: { files: [new File(['pixels'], 'grades.png', { type: 'image/png' })] },
    });
    expect(createPersonalImportImagePreview).toHaveBeenCalledOnce();
    if (change === 'cancel') fireEvent.click(screen.getByRole('button', { name: '取消讀取' }));
    else {
      if (change === 'account') context.owner = 'platform:two';
      if (change === 'school') context.schoolId = 'nthu';
      if (change === 'paused') context.loading = true;
      view.rerender(<PersonalImportCenter />);
    }
    await act(async () => finish(new Blob(['late pixels'], { type: 'image/png' })));
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(recognizePersonalImportImage).not.toHaveBeenCalled();
    expect(screen.queryByAltText('你選擇的資料截圖，僅供核對')).toBeNull();
  },
);

it.each(['cancel', 'unmount'] as const)(
  'revokes an installed preview on %s and ignores late OCR data',
  async (change) => {
    let finish!: (text: string) => void;
    vi.mocked(recognizePersonalImportImage).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = render(<PersonalImportCenter />);
    fireEvent.change(screen.getByLabelText('選擇截圖或檔案'), {
      target: { files: [new File(['pixels'], 'grades.png', { type: 'image/png' })] },
    });
    await screen.findByAltText('你選擇的資料截圖，僅供核對');
    if (change === 'cancel') fireEvent.click(screen.getByRole('button', { name: '取消讀取' }));
    else view.unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:preview');
    await act(async () => finish('課程名稱,學分,成績\n舊檔案內容,3,85'));
    expect(screen.queryByAltText('你選擇的資料截圖，僅供核對')).toBeNull();
    expect(readPersonalImports(context)).toHaveLength(0);
    if (change === 'cancel') {
      expect((screen.getByLabelText('原始文字') as HTMLTextAreaElement).value).toBe('');
      view.unmount();
    }
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
  },
);

it('keeps course application and personal-import controls in the same timetable review', async () => {
  window.history.replaceState(null, '', '/import?kind=timetable');
  context.owner = 'platform:pa_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  context.session = {
    platformAccountId: 'pa_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    context: 'course-integration-test',
    isPlatformOperator: false,
  };
  vi.mocked(browserRequest).mockResolvedValue({ workspaces: [] });
  render(<PersonalImportCenter />);
  await prepare('課程名稱,星期,開始節次,結束節次,教師,課號\n資料庫,一,3,4,王老師,CS301');
  expect(screen.getByText('查找課班與申請加入')).toBeTruthy();
  expect(screen.getByLabelText('連結我的課程')).toBeTruthy();
  expect(
    (screen.getByRole('button', { name: '確認匯入 1 筆' }) as HTMLButtonElement).disabled,
  ).toBe(false);
  expect(readPersonalImports(context)).toHaveLength(0);
});

function backupRecords(): PersonalImportRecord[] {
  const base = {
    schoolId: 'pu',
    academicYear: '115',
    semester: '1',
    batchId: 'old-batch',
    importedAt: '2026-10-12T12:00:00.000Z',
    source: { type: 'screenshot' as const, name: '成績.png', line: 2, rawText: '原始學校文字' },
  };
  return [
    {
      ...base,
      id: 'old-grade',
      kind: 'grades',
      title: '備份成績',
      credits: 3,
      grade: '85',
      linkedCourseId: 'old-course-reference',
    },
    {
      ...base,
      id: 'old-course',
      kind: 'timetable',
      title: '備份課表',
      dayOfWeek: 1,
      startPeriod: 3,
      endPeriod: 4,
    },
    {
      ...base,
      id: 'old-event',
      kind: 'events',
      title: '備份活動',
      academicYear: '',
      semester: '',
      date: '2026-11-01',
      allDay: true,
    },
  ];
}
function uploadBackup(
  content = serializePersonalImportBackup(backupRecords(), { schoolId: 'pu' }),
) {
  const file = new File([content], 'campus-one-backup.json', { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: () => Promise.resolve(content) });
  fireEvent.change(screen.getByLabelText('選擇截圖或檔案'), { target: { files: [file] } });
}
it('restores all kinds and original terms only after review, without adopting a file class link', async () => {
  render(<PersonalImportCenter />);
  uploadBackup();
  await screen.findByRole('button', { name: '確認匯入 3 筆' });
  expect(readPersonalImports(context)).toEqual([]);
  expect(
    screen
      .getAllByLabelText('連結我的課程')
      .every((node) => (node as HTMLSelectElement).value === ''),
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 3 筆' }));
  await screen.findByText(personalImportSavedNotice(3));
  const saved = readPersonalImports(context);
  expect(saved.map((row) => row.kind)).toEqual(['grades', 'timetable', 'events']);
  expect(saved[0]).toMatchObject({
    academicYear: '115',
    semester: '1',
    source: backupRecords()[0].source,
  });
  expect(
    saved.every(
      (row) => row.batchId !== 'old-batch' && !row.id.startsWith('old-') && !row.linkedCourseId,
    ),
  ).toBe(true);
  uploadBackup();
  await screen.findByRole('button', { name: '確認匯入 3 筆' });
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 3 筆' }));
  await screen.findByText(personalImportSavedNotice(0));
  expect(readPersonalImports(context)).toHaveLength(3);
});
it('cancels a queued backup restore and keeps the reviewed draft for retry', async () => {
  render(<PersonalImportCenter />);
  uploadBackup();
  const confirm = await screen.findByRole('button', { name: '確認匯入 3 筆' });
  const lock = holdPersonalImportLock();
  fireEvent.click(confirm);
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '取消等待' }));
  await screen.findByText('已取消等待，這次操作未變更個人紀錄。');
  await act(async () => lock.release());
  expect(readPersonalImports(context)).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 3 筆' }));
  await screen.findByText(personalImportSavedNotice(3));
  expect(readPersonalImports(context)).toHaveLength(3);
});

it('cancels a queued removal and keeps the record open for editing', async () => {
  await savePersonalImportBatch(context, [backupRecords()[0]]);
  render(<PersonalImportCenter />);
  fireEvent.click(await screen.findByRole('button', { name: '編輯 備份成績' }));
  const editor = screen.getByRole('dialog', { name: '編輯 備份成績' });
  const lock = holdPersonalImportLock();
  fireEvent.click(within(editor).getByRole('button', { name: '移除這筆' }));
  const confirmation = screen.getByRole('dialog', { name: '移除「備份成績」？' });
  fireEvent.click(within(confirmation).getByRole('button', { name: '確認移除' }));
  fireEvent.click(within(confirmation).getByRole('button', { name: '取消等待' }));
  await within(editor).findByText('已取消等待，這次操作未變更個人紀錄。');
  await waitFor(() => expect(confirmation.textContent).toContain('已取消等待，這次操作未變更個人紀錄。'));
  expect(lock.request.mock.calls[0][1].signal?.aborted).toBe(true);
  await act(async () => lock.release());
  expect(readPersonalImports(context)).toHaveLength(1);
  expect(screen.getByRole('dialog', { name: '編輯 備份成績' })).toBe(editor);
  expect(screen.getByRole('dialog', { name: '移除「備份成績」？' })).toBe(confirmation);
  fireEvent.click(within(confirmation).getByRole('button', { name: '確認移除' }));
  await screen.findByText('已移除這筆個人紀錄。');
  expect(readPersonalImports(context)).toEqual([]);
});

it('cancels a queued record edit without losing the unsaved values or allowing a late write', async () => {
  const original = (await savedRecordsForEditing())[0];
  render(<PersonalImportCenter />);
  fireEvent.click(await screen.findByRole('button', { name: '編輯 資料庫' }));
  const editor = screen.getByRole('dialog', { name: '編輯 資料庫' });
  const grade = within(editor).getByLabelText('成績') as HTMLInputElement;
  fireEvent.change(grade, { target: { value: '88' } });
  const lock = holdPersonalImportLock();
  fireEvent.submit(within(editor).getByRole('form', { name: '修改個人紀錄' }));
  fireEvent.click(within(editor).getByRole('button', { name: '取消等待' }));
  await within(editor).findByText('已取消等待，這次操作未變更個人紀錄。');
  expect(lock.request.mock.calls[0][1].signal?.aborted).toBe(true);
  await act(async () => lock.release());
  expect(readPersonalImports(context)[0]).toEqual(original);
  expect(grade.value).toBe('88');
  expect((grade.closest('fieldset') as HTMLFieldSetElement).disabled).toBe(false);
  fireEvent.submit(within(editor).getByRole('form', { name: '修改個人紀錄' }));
  await screen.findByText('個人紀錄已更新。');
  expect(readPersonalImports(context).find((record) => record.id === original.id)?.grade).toBe('88');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('rejects a wrong-school or corrupt backup without replacing existing records', async () => {
  await savePersonalImportBatch(context, [backupRecords()[0]]);
  render(<PersonalImportCenter />);
  uploadBackup(
    serializePersonalImportBackup(
      backupRecords().map((row) => ({ ...row, schoolId: 'ntu' })),
      { schoolId: 'ntu' },
    ),
  );
  await screen.findByText(/這份備份屬於其他校園/);
  expect(screen.queryByRole('button', { name: /確認匯入 \d+ 筆/ })).toBeNull();
  uploadBackup('{broken');
  await waitFor(() => expect(screen.queryByText(/這份備份屬於其他校園/)).toBeNull());
  expect(readPersonalImports(context)).toHaveLength(1);
  expect(screen.queryByRole('button', { name: /確認匯入 \d+ 筆/ })).toBeNull();
});
it('ignores backup file completion after changing accounts', async () => {
  let resolve!: (text: string) => void;
  const file = new File([], 'backup.json');
  Object.defineProperty(file, 'text', {
    value: () =>
      new Promise<string>((done) => {
        resolve = done;
      }),
  });
  const view = render(<PersonalImportCenter />);
  fireEvent.change(screen.getByLabelText('選擇截圖或檔案'), { target: { files: [file] } });
  context.owner = 'platform:two';
  view.rerender(<PersonalImportCenter />);
  await act(async () =>
    resolve(serializePersonalImportBackup(backupRecords(), { schoolId: 'pu' })),
  );
  expect(screen.queryByRole('button', { name: '確認匯入 3 筆' })).toBeNull();
  expect(readPersonalImports(context)).toEqual([]);
});
it('keeps selection across backup pages and imports only checked rows', async () => {
  const records = Array.from({ length: 26 }, (_, index) => ({
    ...backupRecords()[0],
    id: `record-${index}`,
    title: `課程 ${index}`,
    linkedCourseId: undefined,
  }));
  render(<PersonalImportCenter />);
  uploadBackup(serializePersonalImportBackup(records, { schoolId: 'pu' }));
  await screen.findByRole('button', { name: '確認匯入 26 筆' });
  expect(screen.getAllByLabelText('名稱')).toHaveLength(25);
  fireEvent.click(screen.getByRole('button', { name: '全部取消勾選' }));
  fireEvent.click(screen.getByRole('button', { name: '下一頁' }));
  fireEvent.click(screen.getByRole('checkbox', { name: /第 26 筆/ }));
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
  await screen.findByText(personalImportSavedNotice(1));
  expect(readPersonalImports(context).map((row) => row.title)).toEqual(['課程 25']);
});
it('downloads the full current-school ledger even while a kind and search are selected', async () => {
  await savePersonalImportBatch(context, backupRecords());
  const otherSchool = { owner: context.owner, schoolId: 'ntu' };
  await savePersonalImportBatch(otherSchool, [{ ...backupRecords()[0], schoolId: 'ntu' }]);
  const blobs: Blob[] = [];
  URL.createObjectURL = vi.fn((blob: Blob) => {
    blobs.push(blob);
    return 'blob:backup';
  });
  URL.revokeObjectURL = vi.fn();
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  render(<PersonalImportCenter />);
  fireEvent.change(screen.getByLabelText('搜尋個人紀錄'), { target: { value: '找不到' } });
  fireEvent.click(screen.getByRole('button', { name: '下載完整備份' }));
  expect(click).toHaveBeenCalledTimes(1);
  const content = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(blobs[0]);
  });
  expect(JSON.parse(content).records).toHaveLength(3);
  expect(JSON.parse(content).schoolId).toBe('pu');
  expect(JSON.parse(content).owner).toBeUndefined();
  click.mockRestore();
});

const pdfDocument: PersonalImportDocument = {
  name: 'grades.pdf',
  format: 'pdf',
  warnings: [],
  sections: [
    {
      id: 'page-1',
      label: '第 1 頁',
      needsOcr: false,
      warnings: [],
      rows: [
        { line: 1, cells: ['課程名稱', '學分', '成績'] },
        { line: 2, cells: ['資料庫', '3', '85'] },
      ],
    },
  ],
};
it('restores document text, selected sheets and header rows without saving records or the source file', async () => {
  const document: PersonalImportDocument = {
    ...pdfDocument,
    name: 'grades.xlsx',
    format: 'xlsx',
    sections: [
      { ...pdfDocument.sections[0], id: 'sheet-1', label: '說明' },
      {
        ...pdfDocument.sections[0],
        id: 'sheet-2',
        label: '成績',
        rows: [
          { line: 1, cells: ['115 學年度成績'] },
          { line: 2, cells: ['課程名稱', '學分', '成績'] },
          { line: 3, cells: ['英文', '2', '90'] },
        ],
      },
    ],
  };
  vi.mocked(readPersonalImportDocumentFile).mockResolvedValue(document);
  const view = render(<PersonalImportCenter />);
  fireEvent.change(screen.getByLabelText('這份資料的學年度'), { target: { value: '115' } });
  fireEvent.change(screen.getByLabelText('學期'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('選擇截圖或檔案'), {
    target: { files: [new File(['private-source-bytes'], 'grades.xlsx')] },
  });
  await screen.findByText('grades.xlsx');
  fireEvent.click(screen.getByRole('checkbox', { name: '說明 · 2 列' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '成績 · 3 列' }));
  fireEvent.change(screen.getByLabelText('「成績」的標題列'), { target: { value: '2' } });
  view.unmount();
  const restoredView = render(<PersonalImportCenter />);
  expect((screen.getByRole('checkbox', { name: '說明 · 2 列' }) as HTMLInputElement).checked).toBe(
    false,
  );
  expect((screen.getByRole('checkbox', { name: '成績 · 3 列' }) as HTMLInputElement).checked).toBe(
    true,
  );
  expect((screen.getByLabelText('「成績」的標題列') as HTMLSelectElement).value).toBe('2');
  expect(readPersonalImports(context)).toHaveLength(0);
  expect(sessionStorage.getItem(personalImportDraftKey(context))).not.toContain(
    'private-source-bytes',
  );
  expect(readPersonalImportDocumentFile).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: '整理選取內容' }));
  const clearedDraft = vi.fn();
  const removeItem = Storage.prototype.removeItem;
  vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (
    this: Storage,
    key: string,
  ) {
    if (
      this === sessionStorage &&
      key === personalImportDraftKey(context) &&
      this.getItem(key) !== null
    ) {
      clearedDraft(
        readPersonalImports(context).length,
        !!screen.queryByText(personalImportSavedNotice(1)),
      );
    }
    removeItem.call(this, key);
  });
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
  await screen.findByText(personalImportSavedNotice(1));
  expect(readPersonalImports(context)[0]).toMatchObject({ title: '英文', grade: '90' });
  expect(clearedDraft).toHaveBeenCalledWith(1, false);
  expect(sessionStorage.getItem(personalImportDraftKey(context))).toBeNull();
  restoredView.unmount();
  render(<PersonalImportCenter />);
  expect(screen.queryByRole('button', { name: '確認匯入 1 筆' })).toBeNull();
  expect(screen.queryByText(/已找回這個分頁尚未匯入的草稿/)).toBeNull();
  expect(readPersonalImports(context)).toHaveLength(1);
});

it('restores PDF preview and requests the original file only when re-running OCR', async () => {
  vi.mocked(readPersonalImportDocumentFile).mockResolvedValue(pdfDocument);
  const view = render(<PersonalImportCenter />);
  fireEvent.change(screen.getByLabelText('選擇截圖或檔案'), {
    target: { files: [new File(['pdf'], 'grades.pdf', { type: 'application/pdf' })] },
  });
  await screen.findByText('grades.pdf');
  view.unmount();
  render(<PersonalImportCenter />);
  expect(screen.getByRole('cell', { name: '資料庫' })).toBeTruthy();
  const file = new File(['pdf'], 'grades.pdf', { type: 'application/pdf' });
  fireEvent.change(screen.getByLabelText('重新選擇原始 PDF'), { target: { files: [file] } });
  await waitFor(() =>
    expect(readPersonalImportDocumentFile).toHaveBeenLastCalledWith(file, expect.any(AbortSignal), {
      pdfMode: 'ocr',
    }),
  );
  expect(readPersonalImports(context)).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: '清除暫存草稿' }));
  fireEvent.click(screen.getByRole('button', { name: '確認清除草稿' }));
  expect(screen.queryByText('grades.pdf')).toBeNull();
  expect(sessionStorage.getItem(personalImportDraftKey(context))).toBeNull();
});

it('re-reads the same PDF locally and requires review before saving the recovered rows', async () => {
  vi.mocked(readPersonalImportDocumentFile)
    .mockResolvedValueOnce({
      ...pdfDocument,
      sections: [{ ...pdfDocument.sections[0], rows: [{ line: 1, cells: ['學期成績單'] }] }],
    })
    .mockResolvedValueOnce(pdfDocument);
  render(<PersonalImportCenter />);
  fireEvent.change(screen.getByLabelText('這份資料的學年度'), { target: { value: '115' } });
  fireEvent.change(screen.getByLabelText('學期'), { target: { value: '1' } });
  const file = new File(['pdf'], 'grades.pdf', { type: 'application/pdf' });
  fireEvent.change(screen.getByLabelText('選擇截圖或檔案'), { target: { files: [file] } });
  await screen.findByText('grades.pdf');
  expect(readPersonalImports(context)).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: '重新辨識 PDF 整頁' }));
  await waitFor(() =>
    expect(readPersonalImportDocumentFile).toHaveBeenCalledWith(file, expect.any(AbortSignal), {
      pdfMode: 'ocr',
    }),
  );
  await screen.findByRole('cell', { name: '資料庫' });
  fireEvent.click(screen.getByRole('button', { name: '整理選取內容' }));
  expect(readPersonalImports(context)).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
  await screen.findByText(personalImportSavedNotice(1));
  expect(readPersonalImports(context)[0]).toMatchObject({
    title: '資料庫',
    grade: '85',
    source: { name: 'grades.pdf · 第 1 頁' },
  });
});
it('preserves the existing PDF preview on re-read failure, then cancels and ignores a late result after a school change', async () => {
  let finish!: (value: PersonalImportDocument) => void;
  vi.mocked(readPersonalImportDocumentFile)
    .mockResolvedValueOnce(pdfDocument)
    .mockRejectedValueOnce(new Error('讀取失敗'))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
  const view = render(<PersonalImportCenter />);
  fireEvent.change(screen.getByLabelText('選擇截圖或檔案'), {
    target: { files: [new File(['pdf'], 'grades.pdf', { type: 'application/pdf' })] },
  });
  await screen.findByText('grades.pdf');
  fireEvent.click(screen.getByRole('button', { name: '重新辨識 PDF 整頁' }));
  await screen.findByText('讀取失敗');
  expect(screen.getByRole('cell', { name: '資料庫' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重新辨識 PDF 整頁' }));
  const signal = vi.mocked(readPersonalImportDocumentFile).mock.calls[2][1];
  fireEvent.click(screen.getByRole('button', { name: '取消讀取' }));
  expect(signal?.aborted).toBe(true);
  expect(screen.getByRole('cell', { name: '資料庫' })).toBeTruthy();
  context.schoolId = 'ncku';
  view.rerender(<PersonalImportCenter />);
  await act(async () => finish(pdfDocument));
  expect(screen.queryByText('grades.pdf')).toBeNull();
  expect(readPersonalImports(context)).toHaveLength(0);
});

it('selects a course-grade table saved from a school website before any record is written', async () => {
  render(<PersonalImportCenter />);
  fireEvent.change(screen.getByLabelText('這份資料的學年度'), { target: { value: '115' } });
  fireEvent.change(screen.getByLabelText('學期'), { target: { value: '1' } });
  const html =
    '<table><tr><th>課程名稱</th><th>學分</th><th>成績</th></tr>' +
    '<tr><td>統計學</td><td>3</td><td>89</td></tr></table>';
  const file = {
    name: 'academic.html',
    size: html.length,
    type: 'text/html',
    text: async () => html,
  };
  fireEvent.change(screen.getByLabelText('選擇截圖或檔案'), { target: { files: [file] } });
  await screen.findByText('從校務網頁取出資料');
  expect(readPersonalImports(context)).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: /表格 1 · 1 筆/ }));
  await waitFor(() =>
    expect((screen.getAllByLabelText('成績')[0] as HTMLInputElement).value).toBe('89'),
  );
  expect(readPersonalImports(context)).toHaveLength(0);
  expect((screen.getByLabelText('原始文字') as HTMLTextAreaElement).value).toContain('統計學');
  expect(screen.getByRole('button', { name: '確認匯入 1 筆' })).toBeTruthy();
});

it('accepts rich HTML tables copied from a school site without running its scripts', async () => {
  render(<PersonalImportCenter />);
  const html =
    '<table><tr><th>課程名稱</th><th>學分</th><th>成績</th></tr>' +
    '<tr><td>英文</td><td>2</td><td>90</td></tr></table><script>alert(1)</script>';
  fireEvent.paste(screen.getByLabelText('原始文字'), {
    clipboardData: {
      getData: (format: string) => (format === 'text/html' ? html : 'HTML not text'),
    },
  });
  await screen.findByText('從校務網頁取出資料');
  fireEvent.click(screen.getByRole('button', { name: /表格 1 · 1 筆/ }));
  expect((screen.getByLabelText('原始文字') as HTMLTextAreaElement).value).not.toContain('<script');
  expect((screen.getByLabelText('原始文字') as HTMLTextAreaElement).value).toContain('英文');
  expect(readPersonalImports(context)).toHaveLength(0);
});

it('applies the school HTML term to preview rows in the same click, not just to form inputs', async () => {
  window.history.replaceState(null, '', '/import?kind=grades');
  render(<PersonalImportCenter />);
  const html =
    '<h2>115 學年度 第 1 學期成績</h2>' +
    '<table><tr><th>課程名稱</th><th>學分</th><th>成績</th></tr>' +
    '<tr><td>統計學</td><td>3</td><td>89</td></tr></table>';
  const file = {
    name: 'grades.html',
    size: html.length,
    type: 'text/html',
    text: async () => html,
  };
  fireEvent.change(screen.getByLabelText('選擇截圖或檔案'), { target: { files: [file] } });
  await screen.findByText('從校務網頁取出資料');
  fireEvent.click(screen.getByRole('button', { name: /表格 1 · 1 筆/ }));
  expect((screen.getByLabelText('這份資料的學年度') as HTMLInputElement).value).toBe('115');
  expect(
    screen.getAllByLabelText('學期').every((field) => (field as HTMLInputElement).value === '1'),
  ).toBe(true);
  await waitFor(() =>
    expect(
      JSON.parse(sessionStorage.getItem(personalImportDraftKey(context)) || '{}').draft?.rows?.[0],
    ).toMatchObject({ title: '統計學', academicYear: '115', semester: '1' }),
  );
  expect(readPersonalImports(context)).toHaveLength(0);
});

function aiGradePreview(title = '資料庫') {
  return {
    rows: [
      {
        id: 'ai-grade-1',
        kind: 'grades' as const,
        title,
        schoolId: 'pu',
        academicYear: '115',
        semester: '1',
        credits: 3,
        grade: '85',
        source: {
          type: 'screenshot' as const,
          name: 'grades.png',
          line: 1,
          rawText: `${title} 3 85`,
        },
      },
    ],
    issues: [
      {
        code: 'ai-review-required',
        severity: 'warning' as const,
        rowId: 'ai-grade-1',
        message: '請與原始資料逐筆核對。',
      },
    ],
  };
}
function chooseAiScreenshot(name = 'grades.png') {
  const file = new File(['image'], name, { type: 'image/png' });
  fireEvent.change(screen.getByLabelText('這份資料的學年度'), { target: { value: '115' } });
  fireEvent.change(screen.getByLabelText('學期'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('選擇交給 AI 辨識的截圖'), { target: { files: [file] } });
  return file;
}

const unstructuredDocument: PersonalImportDocument = {
  name: 'semester.xlsx',
  format: 'xlsx',
  warnings: [],
  sections: [
    {
      id: 'instructions',
      label: '說明',
      needsOcr: false,
      warnings: [],
      rows: [{ line: 1, cells: ['未選取的其他資料'] }],
    },
    {
      id: 'results',
      label: '成績',
      needsOcr: false,
      warnings: [],
      rows: [
        { line: 1, cells: ['略過的頁首'] },
        { line: 2, cells: ['應修項目', '採計單位', '評定'] },
        { line: 3, cells: ['資料庫', '3', '85'] },
      ],
    },
  ],
};

async function chooseDocumentRanges(document = unstructuredDocument) {
  vi.mocked(readPersonalImportDocumentFile).mockResolvedValue(document);
  fireEvent.change(screen.getByLabelText('這份資料的學年度'), { target: { value: '115' } });
  fireEvent.change(screen.getByLabelText('學期'), { target: { value: '1' } });
  const file = new File(['private-document-bytes'], document.name);
  fireEvent.change(screen.getByLabelText('選擇截圖或檔案'), { target: { files: [file] } });
  await screen.findByRole('region', { name: '選擇文件內容' });
  fireEvent.click(screen.getByRole('checkbox', { name: '說明 · 1 列' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '成績 · 3 列' }));
  fireEvent.change(screen.getByLabelText('「成績」的標題列'), { target: { value: '2' } });
  return file;
}

function documentAiPreview(document = unstructuredDocument) {
  const preview = aiGradePreview();
  return {
    ...preview,
    rows: [
      {
        ...preview.rows[0],
        source: {
          type: 'file' as const,
          name: `${document.name} · 成績`,
          line: 3,
          rawText: '資料庫\t3\t85',
        },
      },
    ],
  };
}

it.each(['pdf', 'xlsx'] as const)(
  'organizes selected %s text with AI despite unknown headers and requires review before saving',
  async (format) => {
    const document = { ...unstructuredDocument, name: `semester.${format}`, format };
    vi.mocked(runPersonalImportAi).mockResolvedValue(documentAiPreview(document));
    render(<PersonalImportCenter />);
    await chooseDocumentRanges(document);
    expect(runPersonalImportAi).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '整理選取內容' }));
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '確認匯入 1 筆' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '用 AI 整理選取內容' }));
    const save = await screen.findByRole('button', { name: '確認匯入 1 筆' });
    expect(runPersonalImportAi).toHaveBeenCalledWith(
      expect.objectContaining({
        input: { text: '【成績】\n應修項目\t採計單位\t評定\n資料庫\t3\t85' },
        options: expect.objectContaining({
          kind: 'grades',
          schoolId: 'pu',
          academicYear: '115',
          semester: '1',
          source: { type: 'file', name: `semester.${format} · 成績` },
        }),
      }),
    );
    expect(screen.queryByRole('region', { name: '選擇文件內容' })).toBeNull();
    expect((screen.getByLabelText('原始文字') as HTMLTextAreaElement).value).toBe(
      '【成績】\n應修項目\t採計單位\t評定\n資料庫\t3\t85',
    );
    expect(screen.queryByRole('img')).toBeNull();
    expect(readPersonalImports(context)).toHaveLength(0);
    expect(save.hasAttribute('disabled')).toBe(true);
    fireEvent.click(
      screen.getByRole('checkbox', { name: '我已對照來源，逐筆核對這次 AI 整理的內容' }),
    );
    fireEvent.click(save);
    await waitFor(() => expect(readPersonalImports(context)).toHaveLength(1));
    expect(readPersonalImports(context)[0].source.name).toBe(`semester.${format} · 成績`);
  },
);

it.each(['failure', 'cancel'] as const)(
  'preserves the document and selected ranges after AI %s',
  async (outcome) => {
    let finish!: (value: ReturnType<typeof documentAiPreview>) => void;
    if (outcome === 'failure')
      vi.mocked(runPersonalImportAi).mockRejectedValue(new Error('模型目前無法載入。'));
    else
      vi.mocked(runPersonalImportAi).mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
    const view = render(<PersonalImportCenter />);
    await chooseDocumentRanges();
    fireEvent.click(screen.getByRole('button', { name: '用 AI 整理選取內容' }));
    await waitFor(() => expect(runPersonalImportAi).toHaveBeenCalledOnce());
    if (outcome === 'failure') await screen.findByText('模型目前無法載入。');
    else {
      expect(
        screen.getByRole('button', { name: '用 AI 整理選取內容' }).hasAttribute('disabled'),
      ).toBe(true);
      expect(screen.getByRole('checkbox', { name: '成績 · 3 列' }).matches(':disabled')).toBe(true);
      await act(async () =>
        vi.mocked(runPersonalImportAi).mock.calls[0][0].onPartial?.(documentAiPreview()),
      );
      fireEvent.click(screen.getByRole('button', { name: '取消讀取' }));
      expect(vi.mocked(runPersonalImportAi).mock.calls[0][0].signal.aborted).toBe(true);
      await act(async () => finish(documentAiPreview()));
    }
    expect(screen.getByRole('region', { name: '選擇文件內容' })).toBeTruthy();
    expect(
      (screen.getByRole('checkbox', { name: '說明 · 1 列' }) as HTMLInputElement).checked,
    ).toBe(false);
    expect(
      (screen.getByRole('checkbox', { name: '成績 · 3 列' }) as HTMLInputElement).checked,
    ).toBe(true);
    expect((screen.getByLabelText('「成績」的標題列') as HTMLSelectElement).value).toBe('2');
    expect(
      screen.getByRole('button', { name: '用 AI 整理選取內容' }).hasAttribute('disabled'),
    ).toBe(false);
    expect(screen.queryByRole('button', { name: '確認匯入 1 筆' })).toBeNull();
    expect(readPersonalImports(context)).toHaveLength(0);
    view.unmount();
    render(<PersonalImportCenter />);
    expect((screen.getByLabelText('「成績」的標題列') as HTMLSelectElement).value).toBe('2');
    expect(
      (screen.getByRole('checkbox', { name: '說明 · 1 列' }) as HTMLInputElement).checked,
    ).toBe(false);
  },
);

it('rejects oversized document AI input before downloading and allows a smaller selected range', async () => {
  const document: PersonalImportDocument = {
    ...unstructuredDocument,
    sections: [
      unstructuredDocument.sections[0],
      {
        ...unstructuredDocument.sections[1],
        rows: [
          unstructuredDocument.sections[1].rows[0],
          { line: 2, cells: ['長'.repeat(40_001)] },
          unstructuredDocument.sections[1].rows[2],
        ],
      },
    ],
  };
  vi.mocked(runPersonalImportAi).mockResolvedValue(documentAiPreview(document));
  render(<PersonalImportCenter />);
  await chooseDocumentRanges(document);
  fireEvent.click(screen.getByRole('button', { name: '用 AI 整理選取內容' }));
  expect(screen.getByText(/選取內容超過 40,000 字元/)).toBeTruthy();
  expect(runPersonalImportAi).not.toHaveBeenCalled();
  expect(screen.getByRole('region', { name: '選擇文件內容' })).toBeTruthy();
  expect((screen.getByLabelText('「成績」的標題列') as HTMLSelectElement).value).toBe('2');
  fireEvent.change(screen.getByLabelText('「成績」的標題列'), { target: { value: '3' } });
  fireEvent.click(screen.getByRole('button', { name: '用 AI 整理選取內容' }));
  await screen.findByRole('button', { name: '確認匯入 1 筆' });
  expect(runPersonalImportAi).toHaveBeenCalledOnce();
  expect(vi.mocked(runPersonalImportAi).mock.calls[0][0].input).toEqual({
    text: '【成績】\n資料庫\t3\t85',
  });
  expect(readPersonalImports(context)).toHaveLength(0);
});

it('shows clear source choices and never starts a model download without choosing AI', async () => {
  render(<PersonalImportCenter />);
  expect(screen.getByRole('group', { name: '選擇匯入方式' })).toBeTruthy();
  expect(screen.getByText(/首次下載約 1.0 GB/)).toBeTruthy();
  expect(runPersonalImportAi).not.toHaveBeenCalled();
  await prepare();
  expect(runPersonalImportAi).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '確認匯入 1 筆' }).hasAttribute('disabled')).toBe(
    false,
  );
});

it('keeps the local fallback download notice visible when cloud image consent is enabled', async () => {
  window.history.replaceState(null, '', '/import?kind=timetable');
  context.session = {
    platformAccountId: 'pa_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    context: 'verified-account-context',
    isPlatformOperator: false,
  };
  vi.mocked(browserRequest).mockResolvedValue({ workspaces: [] });
  render(<PersonalImportCenter />);
  fireEvent.click(screen.getByLabelText('同意上傳原始課表截圖給雲端視覺模型'));
  expect(screen.getByText(/你已選擇雲端看圖/)).toBeTruthy();
  expect(screen.getByText(/本機備援模型首次下載約 1.0 GB/)).toBeTruthy();
  expect(runPersonalImportAi).not.toHaveBeenCalled();
});

it('explains unsupported AI while preserving ordinary import paths', async () => {
  vi.mocked(getPersonalImportAiAvailability).mockReturnValue({
    available: false,
    downloadLabel: '約 1.0 GB',
    reason: '這個瀏覽器不支援 WebGPU。請使用一般檔案讀取。',
  });
  render(<PersonalImportCenter />);
  expect(screen.getByRole('button', { name: /AI 讀取截圖/ }).hasAttribute('disabled')).toBe(true);
  expect(screen.getByText(/這個瀏覽器不支援 WebGPU/)).toBeTruthy();
  await prepare();
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
  await waitFor(() => expect(readPersonalImports(context)).toHaveLength(1));
  expect(runPersonalImportAi).not.toHaveBeenCalled();
});

it('runs actual AI image integration only on request and requires source review before saving', async () => {
  vi.mocked(runPersonalImportAi).mockResolvedValue(aiGradePreview());
  render(<PersonalImportCenter />);
  const file = chooseAiScreenshot();
  const save = await screen.findByRole('button', { name: '確認匯入 1 筆' });
  expect(recognizePersonalImportImage).not.toHaveBeenCalled();
  expect(runPersonalImportAi).toHaveBeenCalledWith(
    expect.objectContaining({
      input: { image: file },
      options: expect.objectContaining({
        kind: 'grades',
        schoolId: 'pu',
        academicYear: '115',
        semester: '1',
      }),
      signal: expect.any(AbortSignal),
    }),
  );
  expect(screen.getByText('AI 辨讀的來源片段（請與原檔核對）')).toBeTruthy();
  expect(screen.getByRole('complementary', { name: '匯入來源對照' })).toBeTruthy();
  expect(readPersonalImports(context)).toHaveLength(0);
  expect(save.hasAttribute('disabled')).toBe(true);
  const reviewed = screen.getByRole('checkbox', {
    name: '我已對照來源，逐筆核對這次 AI 整理的內容',
  });
  fireEvent.click(screen.getByRole('button', { name: '標記第 1 筆已核對' }));
  expect((reviewed as HTMLInputElement).checked).toBe(false);
  expect(save.hasAttribute('disabled')).toBe(true);
  fireEvent.click(reviewed);
  expect(save.hasAttribute('disabled')).toBe(false);
  fireEvent.change(screen.getByLabelText('成績'), { target: { value: '88' } });
  expect((reviewed as HTMLInputElement).checked).toBe(false);
  expect(save.hasAttribute('disabled')).toBe(true);
  fireEvent.click(reviewed);
  fireEvent.click(save);
  await waitFor(() => expect(readPersonalImports(context)[0]?.grade).toBe('88'));
});

it('restores AI warnings but requires a fresh acknowledgement after returning to the draft', async () => {
  vi.mocked(runPersonalImportAi).mockResolvedValue(aiGradePreview());
  const view = render(<PersonalImportCenter />);
  chooseAiScreenshot();
  await screen.findByRole('button', { name: '確認匯入 1 筆' });
  fireEvent.click(
    screen.getByRole('checkbox', { name: '我已對照來源，逐筆核對這次 AI 整理的內容' }),
  );
  view.unmount();
  render(<PersonalImportCenter />);
  expect(screen.getByRole('button', { name: '確認匯入 1 筆' }).hasAttribute('disabled')).toBe(true);
  expect(
    (
      screen.getByRole('checkbox', {
        name: '我已對照來源，逐筆核對這次 AI 整理的內容',
      }) as HTMLInputElement
    ).checked,
  ).toBe(false);
  expect(screen.queryByRole('img')).toBeNull();
});

it('repairs screenshot text against the decoded preview when AI returns no rows', async () => {
  window.history.replaceState(null, '', '/import?kind=timetable');
  const sourceText = '課表 週一 資料庫 第3節';
  vi.mocked(runPersonalImportAi).mockResolvedValue({ rows: [], issues: [], sourceText });
  render(<PersonalImportCenter />);
  chooseAiScreenshot('timetable.png');

  const editor = await screen.findByDisplayValue(sourceText);
  await waitFor(() => expect(document.activeElement).toBe(editor));
  expect(screen.getByRole('img').getAttribute('src')).toBe('blob:preview');
  expect(URL.createObjectURL).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'image/png', size: new Blob(['safe pixels']).size }),
  );
  expect(readPersonalImportDraft(context)?.text).toBe(sourceText);
  expect(screen.queryByRole('button', { name: /確認匯入/ })).toBeNull();

  fireEvent.change(editor, {
    target: { value: '課程名稱,星期,開始節次,結束節次\n資料庫,一,3,3' },
  });
  fireEvent.click(screen.getByRole('button', { name: '整理成待確認清單' }));
  expect(screen.getByRole('button', { name: '修正星期一第3節 資料庫' })).toBeTruthy();
  expect(readPersonalImports(context)).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
  await waitFor(() => expect(readPersonalImports(context)).toHaveLength(1));
  expect(readPersonalImports(context)[0].source).toMatchObject({
    type: 'screenshot',
    name: 'timetable.png',
  });
  expect(runPersonalImportAi).toHaveBeenCalledTimes(1);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview');
});

it('focuses recovered screenshot text after enabling the editor when a frame precedes the commit', async () => {
  const frames: FrameRequestCallback[] = [];
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.push(callback);
    return frames.length;
  });
  let finish!: (result: Awaited<ReturnType<typeof runPersonalImportAi>>) => void;
  vi.mocked(runPersonalImportAi).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<PersonalImportCenter />);
  chooseAiScreenshot();
  await waitFor(() => expect(runPersonalImportAi).toHaveBeenCalledOnce());
  const editor = screen.getByLabelText('原始文字');
  expect(editor.matches(':disabled')).toBe(true);

  await act(async () => {
    finish({ rows: [], issues: [], sourceText: '需要校對的截圖文字' });
    await Promise.resolve();
    // A frame may run before React commits the result and enables this fieldset.
    expect(editor.matches(':disabled')).toBe(true);
    frames.splice(0).forEach((callback) => callback(performance.now()));
  });

  expect(editor.matches(':disabled')).toBe(false);
  expect(document.activeElement).toBe(editor);
  expect(screen.getByDisplayValue('需要校對的截圖文字')).toBe(editor);
  expect(readPersonalImports(context)).toHaveLength(0);
  const otherField = screen.getByLabelText('這份資料的學年度');
  otherField.focus();
  fireEvent.change(otherField, { target: { value: '116' } });
  expect(document.activeElement).toBe(otherField);
});

it('keeps unparsed text when another screenshot produces no rows', async () => {
  vi.mocked(runPersonalImportAi).mockResolvedValue({
    rows: [],
    issues: [],
    sourceText: '其他截圖文字',
  });
  render(<PersonalImportCenter />);
  fireEvent.change(screen.getByLabelText('原始文字'), { target: { value: '正在校對的原文' } });
  chooseAiScreenshot();
  await screen.findByText(/原本的草稿仍保留/);
  expect(screen.getByDisplayValue('正在校對的原文')).toBeTruthy();
  expect(screen.queryByDisplayValue('其他截圖文字')).toBeNull();
  expect(screen.queryByRole('img')).toBeNull();
  expect(readPersonalImportDraft(context)?.source.type).toBe('paste');
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview');
});

it('opens a blank weekly grid for manual placement when OCR loses the weekday columns', async () => {
  window.history.replaceState(null, '', '/import?kind=timetable');
  vi.mocked(runPersonalImportAi).mockResolvedValue({
    rows: [],
    issues: [
      { code: 'screenshot-grid-layout', severity: 'warning', message: '無法確認星期與節次。' },
    ],
    sourceText: '節次  星期一  星期二  星期三\n1  資料庫\nA301',
  });
  render(<PersonalImportCenter />);
  chooseAiScreenshot('timetable.png');
  const placement = await screen.findByRole('link', { name: '在週課表補上課程' });
  const grid = document.querySelector(placement.getAttribute('href')!);
  const cell = screen.getByRole('button', { name: '新增星期三第3節' });
  expect(grid?.contains(cell)).toBe(true);
  fireEvent.click(cell);
  fireEvent.change(screen.getByLabelText('名稱'), { target: { value: '資料庫' } });
  expect(screen.getByRole('button', { name: '修正星期三第3節 資料庫' })).toBeTruthy();
  expect(screen.getByRole('img').getAttribute('src')).toBe('blob:preview');
  expect(readPersonalImports(context)).toHaveLength(0);
});

it.each(['cancel', 'revalidate'] as const)(
  'discards a late empty-row screenshot result on %s',
  async (action) => {
    let finish!: (result: Awaited<ReturnType<typeof runPersonalImportAi>>) => void;
    vi.mocked(runPersonalImportAi).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = render(<PersonalImportCenter />);
    chooseAiScreenshot();
    await waitFor(() => expect(runPersonalImportAi).toHaveBeenCalledOnce());
    if (action === 'cancel') fireEvent.click(screen.getByRole('button', { name: '取消讀取' }));
    else {
      context.loading = true;
      view.rerender(<PersonalImportCenter />);
    }
    await act(async () => finish({ rows: [], issues: [], sourceText: '過期的截圖文字' }));
    context.loading = false;
    view.rerender(<PersonalImportCenter />);
    expect(screen.queryByDisplayValue('過期的截圖文字')).toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
    expect(readPersonalImportDraft(context)?.text ?? '').toBe('');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview');
  },
);

it('requires replacement confirmation and preserves existing edits when AI fails', async () => {
  vi.mocked(runPersonalImportAi).mockRejectedValue(new Error('模型目前無法載入。'));
  render(<PersonalImportCenter />);
  await prepare();
  fireEvent.change(screen.getByLabelText('成績'), { target: { value: '88' } });
  fireEvent.click(screen.getByRole('button', { name: 'AI 整理這段文字' }));
  expect(runPersonalImportAi).not.toHaveBeenCalled();
  expect(screen.getByRole('alertdialog', { name: '重新整理這份草稿？' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '保留目前草稿' }));
  expect(runPersonalImportAi).not.toHaveBeenCalled();
  expect((screen.getByLabelText('成績') as HTMLInputElement).value).toBe('88');
  fireEvent.click(screen.getByRole('button', { name: 'AI 整理這段文字' }));
  fireEvent.click(screen.getByRole('button', { name: '確認以 AI 重新整理' }));
  await waitFor(() => expect(runPersonalImportAi).toHaveBeenCalledOnce());
  await waitFor(() => expect(screen.queryByRole('button', { name: '取消讀取' })).toBeNull());
  expect((screen.getByLabelText('成績') as HTMLInputElement).value).toBe('88');
  expect(readPersonalImports(context)).toHaveLength(0);
});

it.each(['cancel', 'account', 'school'] as const)(
  'ignores a late AI response after %s',
  async (change) => {
    let finish!: (value: ReturnType<typeof aiGradePreview>) => void;
    vi.mocked(runPersonalImportAi).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = render(<PersonalImportCenter />);
    chooseAiScreenshot();
    await waitFor(() => expect(runPersonalImportAi).toHaveBeenCalledOnce());
    const signal = vi.mocked(runPersonalImportAi).mock.calls[0][0].signal;
    if (change === 'cancel') fireEvent.click(screen.getByRole('button', { name: '取消讀取' }));
    else {
      if (change === 'account') context.owner = 'platform:another';
      else context.schoolId = 'nthu';
      view.rerender(<PersonalImportCenter />);
    }
    expect(signal.aborted).toBe(true);
    await act(async () =>
      vi.mocked(runPersonalImportAi).mock.calls[0][0].onPartial?.(aiGradePreview('過期的部分結果')),
    );
    await act(async () => finish(aiGradePreview('舊來源的私人課程')));
    expect(screen.queryByDisplayValue('過期的部分結果')).toBeNull();
    expect(sessionStorage.getItem(personalImportPartialDraftKey(context))).toBeNull();
    expect(screen.queryByDisplayValue('舊來源的私人課程')).toBeNull();
    expect(screen.queryByRole('button', { name: '確認匯入 1 筆' })).toBeNull();
    expect(readPersonalImports(context)).toHaveLength(0);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview');
  },
);

it('keeps the previous draft editable after cancelling a pending AI replacement', async () => {
  let finish!: (value: ReturnType<typeof aiGradePreview>) => void;
  vi.mocked(runPersonalImportAi).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<PersonalImportCenter />);
  await prepare();
  fireEvent.change(screen.getByLabelText('成績'), { target: { value: '88' } });
  fireEvent.click(screen.getByRole('button', { name: 'AI 整理這段文字' }));
  fireEvent.click(screen.getByRole('button', { name: '確認以 AI 重新整理' }));
  await waitFor(() => expect(runPersonalImportAi).toHaveBeenCalledOnce());
  expect(screen.getByRole('button', { name: '確認匯入 1 筆' }).hasAttribute('disabled')).toBe(true);
  const request = vi.mocked(runPersonalImportAi).mock.calls[0][0];
  await act(async () => request.onPartial?.(aiGradePreview()));
  expect((screen.getByLabelText('成績') as HTMLInputElement).value).toBe('88');
  expect(readPersonalImportDraft(context)?.rows[0].grade).toBe('88');
  expect(readPersonalImportPartialDraft(context)?.rows[0].grade).toBe('85');
  fireEvent.click(screen.getByRole('button', { name: '取消讀取' }));
  await act(async () => request.onPartial?.(aiGradePreview('取消後的部分結果')));
  await act(async () => finish(aiGradePreview('不應取代')));
  expect((screen.getByLabelText('名稱') as HTMLInputElement).value).toBe('資料庫');
  expect((screen.getByLabelText('成績') as HTMLInputElement).value).toBe('88');
  expect(screen.getByRole('button', { name: '確認匯入 1 筆' }).hasAttribute('disabled')).toBe(
    false,
  );
  expect(readPersonalImportDraft(context)?.rows[0].grade).toBe('88');
  expect(readPersonalImportPartialDraft(context)?.rows[0].title).toBe('資料庫');
});

it.each(['cancel', 'failure'] as const)(
  'restores the edited draft and separate partial results after replacement %s',
  async (outcome) => {
    let fail!: (error: Error) => void;
    vi.mocked(runPersonalImportAi).mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
    );
    const view = render(<PersonalImportCenter />);
    await prepare();
    fireEvent.change(screen.getByLabelText('成績'), { target: { value: '88' } });
    fireEvent.click(screen.getByRole('button', { name: 'AI 整理這段文字' }));
    fireEvent.click(screen.getByRole('button', { name: '確認以 AI 重新整理' }));
    await waitFor(() => expect(runPersonalImportAi).toHaveBeenCalledOnce());
    await act(async () =>
      vi.mocked(runPersonalImportAi).mock.calls[0][0].onPartial?.(aiGradePreview('部分課程')),
    );
    if (outcome === 'cancel') fireEvent.click(screen.getByRole('button', { name: '取消讀取' }));
    else await act(async () => fail(new Error('稍後段落無法整理')));
    expect(readPersonalImportDraft(context)?.rows[0].grade).toBe('88');
    view.unmount();
    render(<PersonalImportCenter />);
    expect((screen.getByLabelText('成績') as HTMLInputElement).value).toBe('88');
    expect(screen.getByRole('region', { name: '另存的部分整理結果' })).toBeTruthy();
    expect(screen.queryByDisplayValue('部分課程')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '以部分結果取代目前草稿' }));
    expect(screen.getByDisplayValue('部分課程')).toBeTruthy();
    expect(readPersonalImportDraft(context)?.rows[0].title).toBe('部分課程');
    expect(readPersonalImportPartialDraft(context)).toBeNull();
    expect(readPersonalImports(context)).toHaveLength(0);
  },
);

it('keeps partial replacement results isolated from a different account or school', async () => {
  vi.mocked(runPersonalImportAi).mockImplementation(() => new Promise(() => {}));
  const view = render(<PersonalImportCenter />);
  await prepare();
  fireEvent.change(screen.getByLabelText('成績'), { target: { value: '88' } });
  fireEvent.click(screen.getByRole('button', { name: 'AI 整理這段文字' }));
  fireEvent.click(screen.getByRole('button', { name: '確認以 AI 重新整理' }));
  const request = vi.mocked(runPersonalImportAi).mock.calls[0][0];
  await act(async () => request.onPartial?.(aiGradePreview('原學校的部分結果')));
  context.owner = 'platform:another';
  context.schoolId = 'nthu';
  view.rerender(<PersonalImportCenter />);
  await act(async () => request.onPartial?.(aiGradePreview('過期的部分結果')));
  expect(screen.queryByRole('region', { name: '另存的部分整理結果' })).toBeNull();
  expect(readPersonalImportPartialDraft(context)).toBeNull();
  context.owner = 'guest';
  context.schoolId = 'pu';
  view.rerender(<PersonalImportCenter />);
  expect((screen.getByLabelText('成績') as HTMLInputElement).value).toBe('88');
  expect(readPersonalImportPartialDraft(context)?.rows[0].title).toBe('原學校的部分結果');
});

it('retains the edited original if storing a partial replacement fails', async () => {
  vi.mocked(runPersonalImportAi).mockImplementation(() => new Promise(() => {}));
  render(<PersonalImportCenter />);
  await prepare();
  fireEvent.change(screen.getByLabelText('成績'), { target: { value: '88' } });
  const write = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
    if (key === personalImportPartialDraftKey(context)) throw new Error('storage full');
    write.call(this, key, value);
  });
  fireEvent.click(screen.getByRole('button', { name: 'AI 整理這段文字' }));
  fireEvent.click(screen.getByRole('button', { name: '確認以 AI 重新整理' }));
  await act(async () =>
    vi.mocked(runPersonalImportAi).mock.calls[0][0].onPartial?.(aiGradePreview()),
  );
  fireEvent.click(screen.getByRole('button', { name: '取消讀取' }));
  expect(screen.getByRole('alert').textContent).toContain('部分結果：草稿暫存沒有成功');
  expect((screen.getByLabelText('成績') as HTMLInputElement).value).toBe('88');
  expect(readPersonalImportDraft(context)?.rows[0].grade).toBe('88');
  expect(readPersonalImportPartialDraft(context)).toBeNull();
});

it.each(['write', 'cleanup'] as const)(
  'keeps stored and displayed drafts consistent if adopting partial results encounters a %s error',
  async (failure) => {
    vi.mocked(runPersonalImportAi).mockImplementation(() => new Promise(() => {}));
    render(<PersonalImportCenter />);
    await prepare();
    fireEvent.change(screen.getByLabelText('成績'), { target: { value: '88' } });
    fireEvent.click(screen.getByRole('button', { name: 'AI 整理這段文字' }));
    fireEvent.click(screen.getByRole('button', { name: '確認以 AI 重新整理' }));
    await act(async () =>
      vi.mocked(runPersonalImportAi).mock.calls[0][0].onPartial?.(aiGradePreview()),
    );
    fireEvent.click(screen.getByRole('button', { name: '取消讀取' }));
    if (failure === 'write') {
      const write = Storage.prototype.setItem;
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
        this: Storage,
        key,
        value,
      ) {
        if (key === personalImportDraftKey(context)) throw new Error('storage full');
        write.call(this, key, value);
      });
    } else {
      const remove = Storage.prototype.removeItem;
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (this: Storage, key) {
        if (key === personalImportPartialDraftKey(context)) throw new Error('storage unavailable');
        remove.call(this, key);
      });
    }
    fireEvent.click(screen.getByRole('button', { name: '以部分結果取代目前草稿' }));
    const expectedGrade = failure === 'write' ? '88' : '85';
    expect((screen.getByLabelText('成績') as HTMLInputElement).value).toBe(expectedGrade);
    expect(readPersonalImportDraft(context)?.rows[0].grade).toBe(expectedGrade);
    expect(readPersonalImportPartialDraft(context)?.rows[0].grade).toBe('85');
    expect(screen.getByRole('alert')).toBeTruthy();
  },
);

it('filters and focuses incorrect rows without removing a field while it is being corrected', async () => {
  render(<PersonalImportCenter />);
  await prepare('課程名稱,學分,成績\n資料庫,3,85\n英文,2,');
  expect(screen.getByRole('button', { name: '待修正 1 筆' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '前往第一筆待修正' }));
  expect(screen.queryByRole('checkbox', { name: /第 1 筆/ })).toBeNull();
  const grade = screen.getByLabelText('成績');
  await waitFor(() => expect(document.activeElement).toBe(grade));
  expect(grade.getAttribute('aria-invalid')).toBe('true');
  fireEvent.change(grade, { target: { value: '90' } });
  expect(screen.getByLabelText('成績')).toBe(grade);
  expect(screen.getByRole('button', { name: '待修正 0 筆' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '全部 2 筆' }));
  expect(screen.getAllByLabelText('成績')).toHaveLength(2);
  expect(screen.getByRole('button', { name: '確認匯入 2 筆' }).hasAttribute('disabled')).toBe(
    false,
  );
});

it('only clears the recognition model cache after an explicit request and preserves the import draft', async () => {
  render(<PersonalImportCenter />);
  await prepare();
  expect(deletePersonalImportAiModelCache).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '移除下載模型' }));
  await screen.findByText('已移除本瀏覽器的辨識模型快取，下次使用會重新下載。');
  expect(deletePersonalImportAiModelCache).toHaveBeenCalledOnce();
  expect((screen.getByLabelText('成績') as HTMLInputElement).value).toBe('85');
  expect(readPersonalImports(context)).toHaveLength(0);
});

it('does not report model deletion success when browser cache removal fails', async () => {
  vi.mocked(deletePersonalImportAiModelCache).mockRejectedValue(
    new Error('辨識模型快取尚未移除，請稍後再試。'),
  );
  render(<PersonalImportCenter />);
  fireEvent.click(screen.getByRole('button', { name: '移除下載模型' }));
  await screen.findByText('辨識模型快取尚未移除，請稍後再試。');
  expect(screen.queryByText('已移除本瀏覽器的辨識模型快取，下次使用會重新下載。')).toBeNull();
});

it('releases the previous screenshot when switching to a saved school table', async () => {
  vi.mocked(runPersonalImportAi).mockResolvedValue(aiGradePreview());
  render(<PersonalImportCenter />);
  chooseAiScreenshot();
  await screen.findByRole('button', { name: '確認匯入 1 筆' });
  expect(screen.getByRole('button', { name: 'AI 重新讀取圖片' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '取消這份草稿' }));
  const html =
    '<table><tr><th>課程名稱</th><th>學分</th><th>成績</th></tr><tr><td>新來源英文</td><td>2</td><td>90</td></tr></table>';
  const file = new File([html], 'new-grades.html', { type: 'text/html' });
  Object.defineProperty(file, 'text', { value: async () => html });
  fireEvent.change(screen.getByLabelText('選擇截圖或檔案'), { target: { files: [file] } });
  await screen.findByRole('region', { name: '選擇校務網頁表格' });
  expect(screen.queryByRole('button', { name: 'AI 重新讀取圖片' })).toBeNull();
  expect(screen.queryByRole('img')).toBeNull();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview');
});

it('clears a stale screenshot when a new plain text file is read', async () => {
  vi.mocked(runPersonalImportAi).mockResolvedValue(aiGradePreview());
  render(<PersonalImportCenter />);
  chooseAiScreenshot();
  await screen.findByRole('button', { name: '確認匯入 1 筆' });
  fireEvent.click(screen.getByRole('button', { name: '取消這份草稿' }));
  const contents = `課程名稱,學分,成績
英文,2,90`;
  const file = new File([contents], 'new-grades.csv', { type: 'text/csv' });
  Object.defineProperty(file, 'text', { value: async () => contents });
  fireEvent.change(screen.getByLabelText('選擇截圖或檔案'), { target: { files: [file] } });
  await screen.findByRole('button', { name: '確認匯入 1 筆' });
  expect(screen.queryByRole('button', { name: 'AI 重新讀取圖片' })).toBeNull();
  expect(screen.queryByRole('img')).toBeNull();
  expect((screen.getByLabelText('名稱') as HTMLInputElement).value).toBe('英文');
});

it('copies the school capture bookmark only after the user requests it', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  render(<PersonalImportCenter />);
  expect(writeText).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('從已登入的學校網頁擷取'));
  expect(screen.getByText(/單次擷取，不會自動同步/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '複製擷取工具' }));
  await screen.findByText('工具網址已複製。請新增一個書籤，將網址替換成剛剛複製的內容。');
  expect(writeText).toHaveBeenCalledOnce();
  expect(writeText.mock.calls[0][0]).toMatch(/^javascript:/);
  expect(document.getElementById('campus-one-school-table-capture')).toBeNull();
  expect(readPersonalImports(context)).toHaveLength(0);
});

it('provides a selectable bookmark URL when automatic clipboard access is unavailable', async () => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  render(<PersonalImportCenter />);
  fireEvent.click(screen.getByText('從已登入的學校網頁擷取'));
  fireEvent.click(screen.getByRole('button', { name: '複製擷取工具' }));
  await screen.findByText(/瀏覽器未能自動複製/);
  const field = screen.getByLabelText('校務擷取書籤網址') as HTMLTextAreaElement;
  expect(field.readOnly).toBe(true);
  expect(field.value).toMatch(/^javascript:/);
  expect(field.closest('details')?.open).toBe(true);
});

it('checkpoints a completed image batch before navigation and retains its preview on cancel', async () => {
  vi.mocked(runPersonalImportAi).mockImplementation(() => new Promise(() => {}));
  const view = render(<PersonalImportCenter />);
  chooseAiScreenshot();
  await waitFor(() => expect(runPersonalImportAi).toHaveBeenCalledOnce());
  const request = vi.mocked(runPersonalImportAi).mock.calls[0][0];
  const sourceText = '課程名稱,學分,成績\n已完成課程,3,85\n待整理課程,2,90';
  await act(async () => request.onPartial?.({ ...aiGradePreview('已完成課程'), sourceText }));
  expect(screen.getByRole('complementary', { name: '匯入來源對照' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '取消讀取' }));
  expect(screen.getByDisplayValue('已完成課程')).toBeTruthy();
  expect(readPersonalImportDraft(context)?.text).toBe(sourceText);
  expect(URL.revokeObjectURL).not.toHaveBeenCalledWith('blob:preview');
  view.unmount();
  render(<PersonalImportCenter />);
  expect(await screen.findByDisplayValue('已完成課程')).toBeTruthy();
  expect((screen.getByLabelText('原始文字') as HTMLTextAreaElement).value).toBe(sourceText);
  expect(readPersonalImports(context)).toHaveLength(0);
});

it('removes failed-batch retry when the user discards the source', async () => {
  const completed = aiGradePreview();
  vi.mocked(runPersonalImportAi).mockResolvedValue({
    ...completed,
    retry: {
      completed,
      batches: [{ text: '英文,2,90', startLine: 3, columnContext: '課程名稱,學分,成績' }],
    },
  });
  render(<PersonalImportCenter />);
  chooseAiScreenshot();
  await screen.findByRole('button', { name: '重試未完成的 1 段' });
  fireEvent.click(screen.getByRole('button', { name: '清除暫存草稿' }));
  fireEvent.click(screen.getByRole('button', { name: '確認清除草稿' }));
  expect(screen.queryByRole('button', { name: '重試未完成的 1 段' })).toBeNull();
});

it('preserves edits to completed rows when retrying only the unfinished batch', async () => {
  const completed = aiGradePreview();
  vi.mocked(runPersonalImportAi)
    .mockResolvedValueOnce({
      ...completed,
      retry: {
        completed,
        batches: [{ text: '英文,2,90', startLine: 3, columnContext: '課程名稱,學分,成績' }],
      },
    })
    .mockImplementationOnce(async (request) => ({ ...request.retry!.completed }));
  render(<PersonalImportCenter />);
  chooseAiScreenshot();
  await screen.findByRole('button', { name: '重試未完成的 1 段' });
  fireEvent.change(screen.getByLabelText('成績'), { target: { value: '88' } });
  fireEvent.click(screen.getByRole('button', { name: '重試未完成的 1 段' }));
  await waitFor(() => expect(runPersonalImportAi).toHaveBeenCalledTimes(2));
  expect(vi.mocked(runPersonalImportAi).mock.calls[1][0].retry?.completed.rows[0].grade).toBe('88');
  expect((screen.getByLabelText('成績') as HTMLInputElement).value).toBe('88');
});

it('keeps a completed row excluded when retrying unfinished ranges', async () => {
  const completed = aiGradePreview();
  vi.mocked(runPersonalImportAi)
    .mockResolvedValueOnce({
      ...completed,
      retry: {
        completed,
        batches: [{ text: '英文,2,90', startLine: 3, columnContext: '課程名稱,學分,成績' }],
      },
    })
    .mockImplementationOnce(async (request) => ({ ...request.retry!.completed }));
  render(<PersonalImportCenter />);
  chooseAiScreenshot();
  await screen.findByRole('button', { name: '重試未完成的 1 段' });
  const selected = screen.getByRole('checkbox', { name: /第 1 筆/ }) as HTMLInputElement;
  fireEvent.click(selected);
  expect(selected.checked).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '重試未完成的 1 段' }));
  await waitFor(() => expect(runPersonalImportAi).toHaveBeenCalledTimes(2));
  expect((screen.getByRole('checkbox', { name: /第 1 筆/ }) as HTMLInputElement).checked).toBe(
    false,
  );
});

it('jumps from a questionable room to its field and invalidates the review mark after an edit', async () => {
  window.history.replaceState(null, '', '/import?kind=timetable');
  vi.mocked(recognizePersonalImportImage).mockResolvedValue(
    '課程名稱,星期,開始節次,結束節次,教室\n原型設計,一,1,2,資訊館20?',
  );
  render(<PersonalImportCenter />);
  fireEvent.change(screen.getByLabelText('這份資料的學年度'), { target: { value: '115' } });
  fireEvent.change(screen.getByLabelText('學期'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('選擇截圖或檔案'), {
    target: { files: [new File(['fixture'], 'review.png', { type: 'image/png' })] },
  });
  const checkRoom = await screen.findByRole('button', { name: '核對教室' });
  const source = screen.getByRole('link', { name: '原始檔' });
  expect(document.querySelector(source.getAttribute('href')!)).toBe(screen.getByRole('complementary', { name: '匯入來源對照' }));
  fireEvent.click(checkRoom);
  const room = screen.getByLabelText('教室／地點');
  await waitFor(() => expect(document.activeElement).toBe(room));
  fireEvent.change(room, { target: { value: '資訊館201' } });
  expect(screen.queryByRole('button', { name: '核對教室' })).toBeNull();
  const mark = screen.getByRole('button', { name: '標記第 1 筆已核對' });
  fireEvent.click(mark);
  expect(mark.getAttribute('aria-pressed')).toBe('true');
  fireEvent.change(room, { target: { value: '資訊館202' } });
  expect(mark.getAttribute('aria-pressed')).toBe('false');
  expect(readPersonalImports(context)).toHaveLength(0);
});

it('corrects screenshot cells, splits periods, adds a missing class and only imports the restored reviewed draft', async () => {
  window.history.replaceState(null, '', '/import?kind=timetable');
  vi.mocked(recognizePersonalImportImage).mockResolvedValue(
    '課程名稱,星期,開始節次,結束節次,教室\n錯字,一,1,2,錯教室\n誤讀,三,3,3,X',
  );
  const view = render(<PersonalImportCenter />);
  fireEvent.change(screen.getByLabelText('這份資料的學年度'), { target: { value: '115' } });
  fireEvent.change(screen.getByLabelText('學期'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('選擇截圖或檔案'), {
    target: { files: [new File(['fixture'], 'timetable.png', { type: 'image/png' })] },
  });
  await screen.findByRole('button', { name: '修正星期一第1節 錯字' });
  expect(screen.getByAltText('你選擇的資料截圖，僅供核對')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '修正星期一第1節 錯字' }));
  fireEvent.change(screen.getAllByLabelText('名稱')[0], { target: { value: '微積分' } });
  fireEvent.change(screen.getAllByLabelText('教室／地點')[0], { target: { value: 'B101' } });
  fireEvent.click(screen.getAllByRole('button', { name: '拆成單節課程' })[0]);
  fireEvent.click(screen.getAllByRole('button', { name: '與下一節同名課程合併' })[0]);
  expect(screen.getByRole('button', { name: '修正星期一第2節 微積分' })).toBeTruthy();
  fireEvent.click(screen.getAllByRole('button', { name: '拆成單節課程' })[0]);
  fireEvent.change(screen.getAllByLabelText('名稱')[1], { target: { value: '英文' } });
  fireEvent.change(screen.getAllByLabelText('星期')[1], { target: { value: '2' } });
  fireEvent.change(screen.getAllByLabelText('開始節次')[1], { target: { value: '4' } });
  fireEvent.change(screen.getAllByLabelText('結束節次')[1], { target: { value: '4' } });
  fireEvent.click(screen.getAllByRole('button', { name: '刪除此草稿課程' })[2]);
  fireEvent.click(screen.getByRole('button', { name: '新增星期五第5節' }));
  fireEvent.change(screen.getAllByLabelText('名稱')[2], { target: { value: '漏課' } });
  expect(readPersonalImports(context)).toHaveLength(0);
  view.unmount();
  render(<PersonalImportCenter />);
  expect(screen.getByRole('button', { name: '修正星期二第4節 英文' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /修正.*誤讀/ })).toBeNull();
  fireEvent.change(screen.getByLabelText('補上對照截圖（保留草稿）'), {
    target: { files: [new File(['reference'], 'reference.png', { type: 'image/png' })] },
  });
  await screen.findByText('已補上對照截圖，草稿內容沒有變更。');
  expect(screen.getByRole('button', { name: '修正星期二第4節 英文' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 3 筆' }));
  await waitFor(() => expect(readPersonalImports(context)).toHaveLength(3));
  expect(readPersonalImports(context)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        title: '微積分',
        dayOfWeek: 1,
        startPeriod: 1,
        endPeriod: 1,
        location: 'B101',
      }),
      expect.objectContaining({ title: '英文', dayOfWeek: 2, startPeriod: 4, endPeriod: 4 }),
      expect.objectContaining({ title: '漏課', dayOfWeek: 5, startPeriod: 5 }),
    ]),
  );
  fireEvent.click(screen.getByRole('button', { name: '新增星期一第1節' }));
  fireEvent.click(screen.getByRole('button', { name: '取消這份草稿' }));
  expect(readPersonalImports(context)).toHaveLength(3);
}, 30000);

it('finishes a timetable manually when screenshot reading fails and cancelling keeps saved courses', async () => {
  window.history.replaceState(null, '', '/import?kind=timetable');
  vi.mocked(recognizePersonalImportImage).mockRejectedValue(new Error('無法讀取截圖'));
  render(<PersonalImportCenter />);
  fireEvent.change(screen.getByLabelText('這份資料的學年度'), { target: { value: '115' } });
  fireEvent.change(screen.getByLabelText('學期'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('選擇截圖或檔案'), {
    target: { files: [new File(['fixture'], 'unreadable.png', { type: 'image/png' })] },
  });
  await screen.findByText('無法讀取截圖');
  fireEvent.click(screen.getByRole('button', { name: '新增星期二第3節' }));
  fireEvent.change(screen.getByLabelText('名稱'), { target: { value: '手動課程' } });
  expect(readPersonalImports(context)).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
  await waitFor(() => expect(readPersonalImports(context)).toHaveLength(1));
  expect(readPersonalImports(context)[0]).toMatchObject({
    title: '手動課程',
    dayOfWeek: 2,
    startPeriod: 3,
  });
  fireEvent.click(screen.getByRole('button', { name: '新增星期五第1節' }));
  fireEvent.click(screen.getByRole('button', { name: '取消這份草稿' }));
  expect(readPersonalImports(context)).toHaveLength(1);
}, 30000);

it('拆分未勾選課程後，所有單節仍排除於正式匯入', async () => {
  window.history.replaceState(null, '', '/import?kind=timetable');
  render(<PersonalImportCenter />);
  await prepare('課程名稱,星期,開始節次,結束節次\n排除課程,一,1,2\n保留課程,二,3,3');
  fireEvent.click(screen.getByRole('checkbox', { name: /第 1 筆/ }));
  fireEvent.click(screen.getAllByRole('button', { name: '拆成單節課程' })[0]);
  const boxes = screen.getAllByRole('checkbox', { name: /第 \d+ 筆/ }) as HTMLInputElement[];
  expect(boxes.filter((box) => !box.checked)).toHaveLength(2);
  expect(screen.queryByRole('button', { name: '修正星期一第2節 排除課程' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
  await waitFor(() => expect(readPersonalImports(context)).toHaveLength(1));
  expect(readPersonalImports(context)[0].title).toBe('保留課程');
});

it('未知學校拆分會說明限制，並保留手填時間供確認匯入', async () => {
  context.schoolId = 'unknown-school';
  window.history.replaceState(null, '', '/import?kind=timetable');
  render(<PersonalImportCenter />);
  await prepare('課程名稱,星期,開始節次,結束節次,開始時間,結束時間\n手填課程,一,1,2,09:00,10:50');
  fireEvent.click(screen.getByRole('button', { name: '拆成單節課程' }));
  expect(screen.getByText(/無法可靠拆分；已保留原課程與手填時間/)).toBeTruthy();
  expect(screen.getByLabelText('開始時間')).toHaveProperty('value', '09:00');
  expect(screen.getByLabelText('結束時間')).toHaveProperty('value', '10:50');
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }));
  await waitFor(() => expect(readPersonalImports(context)).toHaveLength(1));
  expect(readPersonalImports(context)[0]).toMatchObject({
    startPeriod: 1,
    endPeriod: 2,
    startTime: '09:00',
    endTime: '10:50',
  });
});

it('未勾選的前列不能合併已勾選的下一列，確認後仍保留第二節數學', async () => {
  window.history.replaceState(null, '', '/import?kind=timetable');
  render(<PersonalImportCenter />);
  await prepare(
    '課程名稱,星期,開始節次,結束節次,教室\n數學,一,1,1,A101\n數學,一,2,2,A101\n英文,二,3,3,B101',
  );
  fireEvent.click(screen.getByRole('checkbox', { name: /第 1 筆/ }));
  const merge = screen.getAllByRole('button', { name: '與下一節同名課程合併' })[0];
  expect(merge).toHaveProperty('disabled', true);
  fireEvent.click(merge);
  expect(screen.getByRole('button', { name: '修正星期一第2節 數學' })).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: /第 1 筆/ })).toHaveProperty('checked', false);
  expect(screen.getByRole('checkbox', { name: /第 2 筆/ })).toHaveProperty('checked', true);
  expect(readPersonalImports(context)).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: '確認匯入 2 筆' }));
  await waitFor(() => expect(readPersonalImports(context)).toHaveLength(2));
  expect(readPersonalImports(context)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ title: '數學', dayOfWeek: 1, startPeriod: 2, endPeriod: 2 }),
      expect.objectContaining({ title: '英文', dayOfWeek: 2, startPeriod: 3, endPeriod: 3 }),
    ]),
  );
});

it('keeps exclusions through retry progress, cancellation, restoration and late replies', async () => {
  const completed = aiGradePreview();
  const b = { ...completed.rows[0], id: 'completed-b', title: '英文' };
  const c = { ...completed.rows[0], id: 'new-c', title: '統計' };
  completed.rows.push(b);
  const partial = { ...completed, rows: [...completed.rows, c] };
  const retry = {
    completed,
    batches: [{ text: '英文,2,90', startLine: 3, columnContext: '課程名稱,學分,成績' }],
  };
  let finish!: (value: typeof completed) => void;
  vi.mocked(runPersonalImportAi)
    .mockResolvedValueOnce({ ...completed, retry })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
  const view = render(<PersonalImportCenter />);
  chooseAiScreenshot();
  await screen.findByRole('button', { name: '重試未完成的 1 段' });
  fireEvent.click(screen.getByRole('checkbox', { name: /第 2 筆/ }));
  fireEvent.click(screen.getByRole('button', { name: '重試未完成的 1 段' }));
  await waitFor(() => expect(runPersonalImportAi).toHaveBeenCalledTimes(2));
  const request = vi.mocked(runPersonalImportAi).mock.calls[1][0];
  await act(async () => request.onPartial?.({ ...partial, retry }));
  const check = () => {
    expect((screen.getByRole('checkbox', { name: /第 1 筆/ }) as HTMLInputElement).checked).toBe(
      true,
    );
    expect((screen.getByRole('checkbox', { name: /第 2 筆/ }) as HTMLInputElement).checked).toBe(
      false,
    );
    expect((screen.getByRole('checkbox', { name: /第 3 筆/ }) as HTMLInputElement).checked).toBe(
      true,
    );
    expect(screen.getByRole('button', { name: '確認匯入 2 筆' })).toBeTruthy();
  };
  expect((screen.getByRole('checkbox', { name: /第 2 筆/ }) as HTMLInputElement).checked).toBe(
    false,
  );
  expect(readPersonalImportPartialDraft(context)?.excluded).toEqual([b.id]);
  fireEvent.click(screen.getByRole('button', { name: '取消讀取' }));
  await act(async () => {
    request.onPartial?.(completed);
    finish(completed);
  });
  view.unmount();
  render(<PersonalImportCenter />);
  await screen.findByRole('button', { name: '以部分結果取代目前草稿' });
  fireEvent.click(screen.getByRole('button', { name: '以部分結果取代目前草稿' }));
  await waitFor(check);
});

it.each(['replace', 'append', 'empty', 'error'])(
  'preserves excluded source rows after retry %s and reload',
  async (mode) => {
    const first = aiGradePreview('合成課A');
    const a = first.rows[0];
    const b = {
      ...a,
      id: 'synthetic-b',
      title: '合成課B',
      source: { ...a.source, line: a.source.line + 1, rawText: '合成課B,2,90' },
    };
    const initial = { ...first, rows: [a, b] };
    vi.mocked(runPersonalImportAi)
      .mockResolvedValueOnce({
        ...initial,
        retry: {
          completed: initial,
          replaceRowIds: [a.id, b.id],
          batches: [
            {
              text: '合成課A,3,85\n合成課B,2,90',
              startLine: 1,
              columnContext: '課程名稱,學分,成績',
            },
          ],
        },
      })
      .mockImplementationOnce(async () => {
        if (mode === 'error') throw new Error('合成錯誤');
        return {
          ...first,
          rows:
            mode === 'empty'
              ? []
              : [
                  { ...a, id: 'replacement-a' },
                  { ...b, id: 'replacement-b' },
                  ...(mode === 'append'
                    ? [
                        {
                          ...a,
                          id: 'new-c',
                          title: '合成課C',
                          source: { ...a.source, line: 99, rawText: '合成課C,1,80' },
                        },
                      ]
                    : []),
                ],
        };
      });
    const view = render(<PersonalImportCenter />);
    chooseAiScreenshot();
    await screen.findByRole('button', { name: '重試未完成的 1 段' });
    fireEvent.click(screen.getByRole('checkbox', { name: /第 2 筆/ }));
    fireEvent.click(screen.getByRole('button', { name: '重試未完成的 1 段' }));
    await waitFor(() => expect(runPersonalImportAi).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect((screen.getByRole('checkbox', { name: /第 2 筆/ }) as HTMLInputElement).checked).toBe(
        false,
      ),
    );
    view.unmount();
    render(<PersonalImportCenter />);
    expect((screen.getByRole('checkbox', { name: /第 2 筆/ }) as HTMLInputElement).checked).toBe(
      false,
    );
  },
);
