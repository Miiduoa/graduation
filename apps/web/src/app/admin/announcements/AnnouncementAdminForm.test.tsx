import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { AnnouncementAdminForm } from './AnnouncementAdminForm';
import { upsertSchoolAnnouncement } from '@/lib/schoolAnnouncementsAdmin';

vi.mock('@/lib/schoolAnnouncementsAdmin', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/schoolAnnouncementsAdmin')>();
  return {
    ...actual,
    upsertSchoolAnnouncement: vi.fn(),
  };
});

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

/** 確認內容 → 我已核對內容 → submit (發布公告 / 儲存變更). */
function reviewAndSubmit(submitLabel: '發布公告' | '儲存變更') {
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  const submit = screen.getByRole('button', { name: submitLabel }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(submit);
}

it('blocks submit without a title and does not call the API', async () => {
  const onSaved = vi.fn();
  render(
    <AnnouncementAdminForm
      schoolId="pu"
      schoolName="靜宜大學"
      editing={null}
      onCancelEdit={() => undefined}
      onSaved={onSaved}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  expect((await screen.findByRole('alert')).textContent).toBe('請輸入標題');
  expect(screen.queryByLabelText('我已核對內容')).toBeNull();
  expect(upsertSchoolAnnouncement).not.toHaveBeenCalled();
  expect(onSaved).not.toHaveBeenCalled();
});

it('creates an announcement and shows the public detail link', async () => {
  vi.mocked(upsertSchoolAnnouncement).mockResolvedValue({
    success: true,
    announcementId: 'ann-new',
  });
  const onSaved = vi.fn();
  render(
    <AnnouncementAdminForm
      schoolId="pu"
      schoolName="靜宜大學"
      editing={null}
      onCancelEdit={() => undefined}
      onSaved={onSaved}
    />,
  );
  fireEvent.change(screen.getByLabelText('標題 *'), { target: { value: '週會改期' } });
  fireEvent.change(screen.getByLabelText('內容'), { target: { value: '改到週三' } });
  fireEvent.change(screen.getByLabelText('來源'), { target: { value: '教務處' } });
  fireEvent.click(screen.getByLabelText('置頂公告'));
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  expect(screen.getByRole('heading', { name: '確認發布校園公告' })).toBeTruthy();
  expect(screen.getByText('週會改期')).toBeTruthy();
  expect(screen.getByText('pu')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '發布公告' }));
  expect((screen.getByRole('button', { name: '儲存中…' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  await waitFor(() =>
    expect(upsertSchoolAnnouncement).toHaveBeenCalledWith({
      schoolId: 'pu',
      announcementId: null,
      title: '週會改期',
      body: '改到週三',
      source: '教務處',
      pinned: true,
    }),
  );
  expect((await screen.findByRole('status')).textContent).toContain('校園公告已發布');
  expect(screen.getByRole('link', { name: '查看公告' }).getAttribute('href')).toBe(
    '/announcements/ann-new?schoolId=pu&campus=pu',
  );
  expect(onSaved).toHaveBeenCalledWith('ann-new', 'create');
  fireEvent.click(screen.getByRole('button', { name: '發布另一則' }));
  expect((screen.getByLabelText('標題 *') as HTMLInputElement).value).toBe('');
});

it('edits an existing announcement and surfaces API failures', async () => {
  vi.mocked(upsertSchoolAnnouncement).mockRejectedValueOnce(new Error('網路中斷'));
  const onCancelEdit = vi.fn();
  render(
    <AnnouncementAdminForm
      schoolId="pu"
      schoolName="靜宜大學"
      editing={{
        id: 'ann-9',
        title: '舊標題',
        body: '舊內容',
        publishedAt: '2026-11-01T00:00:00.000Z',
        source: '學務處',
        pinned: false,
        schoolId: 'pu',
      }}
      onCancelEdit={onCancelEdit}
      onSaved={vi.fn()}
    />,
  );
  expect(screen.getByDisplayValue('舊標題')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('標題 *'), { target: { value: '新標題' } });
  reviewAndSubmit('儲存變更');
  const alert = await screen.findByRole('alert', { name: '校園公告變更未完成' });
  expect(alert.textContent).toContain('網路中斷');
  expect(alert.textContent).toContain('資料未確認儲存，已保留本次填寫內容。');
  expect(alert.textContent).not.toContain('已更新');
  // The draft stays for the next attempt.
  expect((screen.getByLabelText('標題 *') as HTMLInputElement).value).toBe('新標題');
  expect(upsertSchoolAnnouncement).toHaveBeenCalledWith(
    expect.objectContaining({ schoolId: 'pu', announcementId: 'ann-9', title: '新標題' }),
  );
  fireEvent.click(screen.getByRole('button', { name: '取消編輯' }));
  expect(onCancelEdit).toHaveBeenCalled();
});

it('saves the scheduled lecture in Taiwan time and refuses an incomplete interval', async () => {
  vi.mocked(upsertSchoolAnnouncement).mockResolvedValue({ success: true, announcementId: 'lecture' });
  render(<AnnouncementAdminForm schoolId="pu" editing={null} onCancelEdit={vi.fn()} onSaved={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('標題 *'), { target: { value: 'AI 公開講座' } });
  fireEvent.change(screen.getByLabelText('講座開始'), { target: { value: '2026-12-09T14:00' } });
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  const timeAlert = await screen.findByRole('alert');
  expect(timeAlert.textContent).toContain('請確認公告時間');
  expect(timeAlert.textContent).toContain('結束時間需晚於開始，且在 24 小時內');
  expect(upsertSchoolAnnouncement).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('講座結束'), { target: { value: '2026-12-09T15:30' } });
  reviewAndSubmit('發布公告');
  await waitFor(() => expect(upsertSchoolAnnouncement).toHaveBeenCalledWith(expect.objectContaining({
    startsAt: '2026-12-09T14:00:00+08:00', endsAt: '2026-12-09T15:30:00+08:00',
  })));
});

it('preserves an untouched stored time and clears only after both controls are emptied', async () => {
  vi.mocked(upsertSchoolAnnouncement).mockResolvedValue({ success: true, announcementId: 'lecture' });
  const editing = { id:'lecture', title:'演講', body:'', publishedAt:'', startsAt:'2026-12-09T06:00:00Z', endsAt:'2026-12-09T07:30:00Z' };
  const onCancelEdit = vi.fn();
  const view = render(<AnnouncementAdminForm schoolId="pu" editing={editing} onCancelEdit={onCancelEdit} onSaved={vi.fn()} />);
  const submit = () => reviewAndSubmit('儲存變更');
  expect((screen.getByLabelText('講座開始') as HTMLInputElement).value).toBe('2026-12-09T14:00');
  submit();
  await screen.findByRole('status');
  expect(vi.mocked(upsertSchoolAnnouncement).mock.calls[0][0]).not.toHaveProperty('startsAt');
  fireEvent.click(screen.getByRole('button', { name: '完成' }));
  expect(onCancelEdit).toHaveBeenCalled();
  view.unmount();
  render(<AnnouncementAdminForm schoolId="pu" editing={editing} onCancelEdit={vi.fn()} onSaved={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('講座開始'), { target:{ value:'' } });
  fireEvent.change(screen.getByLabelText('講座結束'), { target:{ value:'' } });
  submit();
  await waitFor(() => expect(upsertSchoolAnnouncement).toHaveBeenLastCalledWith(expect.objectContaining({ startsAt:null, endsAt:null })));
});

it('never shows a receipt when the server returns no announcement id', async () => {
  vi.mocked(upsertSchoolAnnouncement).mockResolvedValue({ success: true, announcementId: '' });
  const onSaved = vi.fn();
  render(<AnnouncementAdminForm schoolId="pu" editing={null} onCancelEdit={vi.fn()} onSaved={onSaved} />);
  fireEvent.change(screen.getByLabelText('標題 *'), { target: { value: '期末教室開放時間' } });
  reviewAndSubmit('發布公告');
  expect(await screen.findByRole('alert', { name: '校園公告變更未完成' })).toBeTruthy();
  expect(screen.queryByText('校園公告已發布')).toBeNull();
  expect(onSaved).not.toHaveBeenCalled();
});

it('returns from review to the draft without writing', () => {
  render(<AnnouncementAdminForm schoolId="pu" editing={null} onCancelEdit={vi.fn()} onSaved={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('標題 *'), { target: { value: '草稿' } });
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  fireEvent.click(screen.getByRole('button', { name: '返回修改' }));
  expect((screen.getByLabelText('標題 *') as HTMLInputElement).value).toBe('草稿');
  expect(upsertSchoolAnnouncement).not.toHaveBeenCalled();
});

it('holds an unconfirmed save for a reread instead of resending', async () => {
  vi.mocked(upsertSchoolAnnouncement).mockRejectedValueOnce(
    Object.assign(new Error('deadline'), { code: 'functions/deadline-exceeded' }),
  );
  const onReread = vi.fn();
  const onSaved = vi.fn();
  render(
    <AnnouncementAdminForm
      schoolId="pu"
      schoolName="靜宜大學"
      editing={null}
      onCancelEdit={vi.fn()}
      onSaved={onSaved}
      onReread={onReread}
    />,
  );
  fireEvent.change(screen.getByLabelText('標題 *'), { target: { value: '停電通知' } });
  reviewAndSubmit('發布公告');
  expect(await screen.findByText('公告儲存結果待確認')).toBeTruthy();
  expect(screen.queryByText('校園公告已發布')).toBeNull();
  expect(onSaved).not.toHaveBeenCalled();
  expect((screen.getByRole('button', { name: '確認內容' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByDisplayValue('停電通知')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重新讀取公告' }));
  expect(onReread).toHaveBeenCalledOnce();
  expect(upsertSchoolAnnouncement).toHaveBeenCalledTimes(1);
});
