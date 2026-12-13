import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ClubAnnouncementComposer } from './ClubAnnouncementComposer';

function fill() {
  fireEvent.change(screen.getByLabelText(/公告標題/), { target: { value: '本週社課' } });
  fireEvent.change(screen.getByLabelText(/公告內容/), { target: { value: '請帶相機' } });
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
}

describe('ClubAnnouncementComposer', () => {
  it('requires the check, then shows 已發布 only after publish resolves', async () => {
    const publish = vi.fn().mockResolvedValue(undefined);
    render(<ClubAnnouncementComposer schoolName="靜宜大學" clubName="攝影社" publish={publish} />);
    fill();
    expect(screen.getByRole('heading', { name: '確認發布社團公告' })).toBeTruthy();
    const confirm = screen.getByRole('button', { name: '發布社團公告' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: '我已核對內容' }));
    fireEvent.click(confirm);
    expect(await screen.findByRole('heading', { name: '社團公告已發布' })).toBeTruthy();
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({ title: '本週社課', body: '請帶相機', operationId: expect.any(String) }),
    );
  });

  it('keeps the draft and the same operation id when the server did not answer', async () => {
    const publish = vi.fn().mockRejectedValue(new Error('伺服器尚未確認，請重試'));
    render(<ClubAnnouncementComposer schoolName="靜宜大學" clubName="攝影社" publish={publish} />);
    fill();
    fireEvent.click(screen.getByRole('checkbox', { name: '我已核對內容' }));
    fireEvent.click(screen.getByRole('button', { name: '發布社團公告' }));
    expect(await screen.findByRole('heading', { name: '尚未確認公告是否已發布' })).toBeTruthy();
    expect(screen.queryByText('社團公告已發布')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '返回修改' }));
    expect((screen.getByLabelText(/公告標題/) as HTMLInputElement).value).toBe('本週社課');
    fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '我已核對內容' }));
    fireEvent.click(screen.getByRole('button', { name: '發布社團公告' }));
    await screen.findByRole('heading', { name: '尚未確認公告是否已發布' });
    expect(publish.mock.calls[0][0].operationId).toBe(publish.mock.calls[1][0].operationId);
  });

  it('shows 發布社團公告未完成 when the club portal refuses the write', async () => {
    const refused = Object.assign(new Error('公告標題太長'), { status: 400 });
    render(
      <ClubAnnouncementComposer schoolName="靜宜大學" clubName="攝影社" publish={vi.fn().mockRejectedValue(refused)} />,
    );
    fill();
    fireEvent.click(screen.getByRole('checkbox', { name: '我已核對內容' }));
    fireEvent.click(screen.getByRole('button', { name: '發布社團公告' }));
    expect(await screen.findByRole('heading', { name: '發布社團公告未完成' })).toBeTruthy();
    expect(screen.getByText('公告標題太長')).toBeTruthy();
  });

  it('shows the permission state separately', async () => {
    const denied = Object.assign(new Error('no'), { status: 403 });
    render(
      <ClubAnnouncementComposer schoolName="靜宜大學" clubName="攝影社" publish={vi.fn().mockRejectedValue(denied)} />,
    );
    fill();
    fireEvent.click(screen.getByRole('checkbox', { name: '我已核對內容' }));
    fireEvent.click(screen.getByRole('button', { name: '發布社團公告' }));
    expect(await screen.findByTestId('write-denied')).toBeTruthy();
  });
});
