import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DormAnnouncementComposer, type DormAnnounceOutcome } from './DormAnnouncementComposer';

function Harness({ publish, onFinished = () => {} }: { publish: () => Promise<DormAnnounceOutcome>; onFinished?: () => void }) {
  const [values, setValues] = useState({ announceBuilding: '善牧樓', announceTitle: '12/15 設備檢查', announceBody: '10:00–12:00' });
  return (
    <DormAnnouncementComposer
      building={values.announceBuilding}
      title={values.announceTitle}
      body={values.announceBody}
      onChange={(key, value) => setValues((old) => ({ ...old, [key]: value }))}
      busy={false}
      pushPending={false}
      publish={publish}
      onRefresh={() => {}}
      onFinished={onFinished}
    />
  );
}

function toConfirm() {
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  expect(screen.getByText('僅本棟住宿名冊內的人')).toBeTruthy();
}

it('requires the review checkbox before publishing, then shows the receipt', async () => {
  const publish = vi.fn(async () => 'done' as const);
  const onFinished = vi.fn();
  render(<Harness publish={publish} onFinished={onFinished} />);
  toConfirm();
  const confirm = screen.getByRole('button', { name: '確認發布本棟公告' }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(confirm);
  expect(await screen.findByRole('heading', { name: '本棟公告已發布' })).toBeTruthy();
  expect(publish).toHaveBeenCalledTimes(1);
  expect(onFinished).toHaveBeenCalledTimes(1);
});

it('keeps the draft after a failed write and never claims success', async () => {
  render(<Harness publish={async () => 'failed'} />);
  toConfirm();
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '確認發布本棟公告' }));
  expect(await screen.findByRole('heading', { name: '發布本棟公告未完成' })).toBeTruthy();
  expect(screen.getByText('資料未確認儲存，已保留本次填寫內容。')).toBeTruthy();
  expect((screen.getByLabelText('公告標題') as HTMLInputElement).value).toBe('12/15 設備檢查');
  expect(screen.queryByText('本棟公告已發布')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '返回修改' }));
  expect(screen.getByRole('heading', { name: '發布本棟公告' })).toBeTruthy();
});

it('separates a confirmed publication with pushes left from a finished one', async () => {
  render(<Harness publish={async () => 'pushPending'} />);
  toConfirm();
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '確認發布本棟公告' }));
  expect(await screen.findByRole('heading', { name: '公告已發布，推播待完成' })).toBeTruthy();
  expect(screen.getByText('尚有待傳送項目')).toBeTruthy();
  expect(screen.getByRole('button', { name: '繼續傳送待處理的推播' })).toBeTruthy();
});
