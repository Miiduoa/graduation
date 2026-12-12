import React, { useState } from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import {
  DormAnnouncementComposer,
  type DormAnnounceOutcome,
} from '../components/dorm/DormAnnouncementComposer';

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

async function publishWith(outcome: DormAnnounceOutcome, onFinished = jest.fn()) {
  const view = render(<Harness publish={async () => outcome} onFinished={onFinished} />);
  fireEvent.press(view.getByText('確認內容'));
  expect(view.getByText('僅本棟住宿名冊內的人')).toBeTruthy();
  const confirm = view.getByRole('button', { name: '確認發布本棟公告' });
  expect(confirm.props.accessibilityState.disabled).toBe(true);
  fireEvent.press(view.getByLabelText('我已核對內容'));
  fireEvent.press(view.getByRole('button', { name: '確認發布本棟公告' }));
  return view;
}

it('shows the receipt only after the server confirms the publication', async () => {
  const onFinished = jest.fn();
  const view = await publishWith('done', onFinished);
  expect(await view.findByRole('header', { name: '本棟公告已發布' })).toBeTruthy();
  expect(onFinished).toHaveBeenCalledTimes(1);
});

it('keeps the draft when the write fails', async () => {
  const view = await publishWith('failed');
  expect(await view.findByText('發布本棟公告未完成')).toBeTruthy();
  expect(view.getByText('資料未確認儲存，已保留本次填寫內容。')).toBeTruthy();
  expect(view.getByLabelText('公告標題').props.value).toBe('12/15 設備檢查');
  expect(view.queryByText('本棟公告已發布')).toBeNull();
});

it('shows push-pending separately from a finished publication', async () => {
  const view = await publishWith('pushPending');
  expect(await view.findByText('公告已發布，推播待完成')).toBeTruthy();
  expect(view.getByText('尚有待傳送項目')).toBeTruthy();
});
