import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ClubAnnouncementComposer } from '../components/ClubAnnouncementComposer';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

function fill(view: ReturnType<typeof render>) {
  fireEvent.changeText(view.getByTestId('club-announcement-title'), '本週社課');
  fireEvent.changeText(view.getByTestId('club-announcement-body'), '請帶相機');
  fireEvent.press(view.getByTestId('club-announcement-review'));
}

describe('ClubAnnouncementComposer (mobile)', () => {
  it('needs the check and shows 已發布 only after the portal answers', async () => {
    const publish = jest.fn().mockResolvedValue(undefined);
    const view = render(<ClubAnnouncementComposer schoolName="靜宜大學" clubName="攝影社" publish={publish} />);
    fill(view);
    expect(view.getByText('確認發布社團公告')).toBeTruthy();
    fireEvent.press(view.getByTestId('write-confirm-submit'));
    expect(publish).not.toHaveBeenCalled();
    fireEvent.press(view.getByTestId('write-confirm-check'));
    fireEvent.press(view.getByTestId('write-confirm-submit'));
    await flush();
    expect(view.getByTestId('write-done')).toBeTruthy();
    expect(view.getAllByText('社團公告已發布').length).toBeGreaterThan(0);
  });

  it('keeps the draft when the portal did not answer and reuses the operation id', async () => {
    const publish = jest.fn().mockRejectedValue(new Error('伺服器尚未確認，請重試'));
    const view = render(<ClubAnnouncementComposer schoolName="靜宜大學" clubName="攝影社" publish={publish} />);
    fill(view);
    fireEvent.press(view.getByTestId('write-confirm-check'));
    fireEvent.press(view.getByTestId('write-confirm-submit'));
    await flush();
    expect(view.getByText('尚未確認公告是否已發布')).toBeTruthy();
    expect(view.queryByText('發布社團公告未完成')).toBeNull();
    expect(view.queryByText('社團公告已發布')).toBeNull();
    fireEvent.press(view.getByText('返回修改'));
    expect(view.getByTestId('club-announcement-title').props.value).toBe('本週社課');
    fireEvent.press(view.getByTestId('club-announcement-review'));
    fireEvent.press(view.getByTestId('write-confirm-check'));
    fireEvent.press(view.getByTestId('write-confirm-submit'));
    await flush();
    expect(publish.mock.calls[0][0].operationId).toBe(publish.mock.calls[1][0].operationId);
  });

  it('shows 發布社團公告未完成 when the portal refuses the write', async () => {
    const refused = Object.assign(new Error('公告標題太長'), { status: 400 });
    const view = render(
      <ClubAnnouncementComposer schoolName="靜宜大學" clubName="攝影社" publish={jest.fn().mockRejectedValue(refused)} />,
    );
    fill(view);
    fireEvent.press(view.getByTestId('write-confirm-check'));
    fireEvent.press(view.getByTestId('write-confirm-submit'));
    await flush();
    expect(view.getByTestId('write-failed')).toBeTruthy();
    expect(view.getByText('發布社團公告未完成')).toBeTruthy();
    expect(view.queryByText('查看紀錄')).toBeNull();
  });

  it('separates a permission refusal', async () => {
    const denied = Object.assign(new Error('no'), { status: 403 });
    const view = render(
      <ClubAnnouncementComposer schoolName="靜宜大學" clubName="攝影社" publish={jest.fn().mockRejectedValue(denied)} />,
    );
    fill(view);
    fireEvent.press(view.getByTestId('write-confirm-check'));
    fireEvent.press(view.getByTestId('write-confirm-submit'));
    await flush();
    expect(view.getByTestId('write-denied')).toBeTruthy();
  });
});
