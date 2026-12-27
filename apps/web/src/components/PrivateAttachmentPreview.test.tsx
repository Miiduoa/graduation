import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isPrivateFileObjectPath } from '@campus/shared/src/privateFileMedia';
import { PrivateAttachment } from './PrivateAttachment';

const api = vi.hoisted(() => ({
  resolve: vi.fn(), openPdf: vi.fn(), render: vi.fn(), auth: vi.fn(), unsubscribe: vi.fn(),
}));
vi.mock('@/lib/privateFiles', () => ({ isPrivateFileObjectPath, resolvePrivateMedia: api.resolve }));
vi.mock('@/lib/firebase', () => ({ getAuth: api.auth }));
vi.mock('./PrivateAttachmentPdf', () => ({ openStaticPdf: api.openPdf }));

const path = 'groups/g1/posts/p1/report.pdf';
const pdf = (body = '') => new Blob([`%PDF-1.7\n${body}\n%%EOF`], { type: 'application/pdf' });
const txt = (body: string) => new Blob([body], { type: 'text/plain;charset=UTF-8' });
const auth = { currentUser: { uid: 'alice' }, onAuthStateChanged: vi.fn<((fn: (user: null) => void) => () => void)>(() => api.unsubscribe) };
const originalShow = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true, value(this: HTMLDialogElement) { this.setAttribute('open', ''); },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true, value(this: HTMLDialogElement) { this.removeAttribute('open'); },
  });
  api.auth.mockReturnValue(auth);
  api.openPdf.mockResolvedValue({ count: 2, render: api.render.mockResolvedValue(undefined) });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  api.resolve.mockReset();
  if (originalShow) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShow);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  if (originalClose) Object.defineProperty(HTMLDialogElement.prototype, 'close', originalClose);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
});

async function press(name: RegExp | string) {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
}

describe('M71 private attachment preview', () => {
  it('reads on demand, paginates locally, zooms and closes without generating a download', async () => {
    const url = vi.spyOn(URL, 'createObjectURL');
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click');
    api.resolve.mockResolvedValue(pdf());
    render(<PrivateAttachment path={path} />);
    expect(api.resolve).not.toHaveBeenCalled();
    await press(/預覽/);
    expect(api.resolve).toHaveBeenCalledWith(path, expect.any(AbortSignal));
    expect(screen.getByRole('dialog', { name: '附件預覽' })).toBeTruthy();
    expect(screen.getByText('第 1 頁，共 2 頁')).toBeTruthy();
    expect(screen.getByRole('button', { name: '上一頁' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('img', { name: '文件第 1 頁' })).toBeTruthy();
    await press('放大');
    await press('符合寬度');
    await press('下一頁');
    expect(screen.getByText('第 2 頁，共 2 頁')).toBeTruthy();
    expect(screen.getByRole('button', { name: '下一頁' }).hasAttribute('disabled')).toBe(true);
    expect(api.render.mock.calls[0][2].aborted).toBe(true);
    expect(api.render.mock.calls[1][1]).toBe(2);
    await press('上一頁');
    expect(api.resolve).toHaveBeenCalledTimes(1);
    expect(document.querySelector('iframe, object, embed, a')).toBeNull();
    await press('關閉視窗');
    expect(api.resolve.mock.calls[0][1].aborted).toBe(true);
    expect(api.unsubscribe).toHaveBeenCalledOnce();
    expect(api.openPdf.mock.calls[0][1].aborted).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(click).not.toHaveBeenCalled();
    expect(url).not.toHaveBeenCalled();
  });

  it('fails closed when signed out and retries with a new authorized read', async () => {
    api.auth.mockReturnValueOnce(null);
    api.resolve.mockResolvedValue(txt('課程說明\n分組報告'));
    render(<PrivateAttachment path={path.replace('pdf', 'txt')} />);
    await press(/預覽/);
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(api.resolve).not.toHaveBeenCalled();
    await press('重試預覽');
    expect(screen.getByText(/分組報告/)).toBeTruthy();
    const [listener] = auth.onAuthStateChanged.mock.calls[0];
    act(() => listener(null));
    expect(screen.queryByText(/分組報告/)).toBeNull();
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it.each([
    [path, null],
    [path, 'https://example.test/private.pdf?token=secret'],
    [path, new Blob(['%PDF-1.7\n%%EOF'], { type: 'text/html' })],
    [path, new Blob(['<html>secret</html>'], { type: 'application/pdf' })],
    [path, pdf('/Java#53cript')],
    [path, pdf('/Launch')],
    [path.replace('pdf', 'txt'), txt('<svg>secret</svg>')],
    [path.replace('pdf', 'txt'), txt('secret\u0000binary')],
    [path.replace('pdf', 'txt'), txt('x'.repeat(1024 * 1024 + 1))],
  ])('rejects unsafe, oversized or unauthorized documents for %s', async (file, result) => {
    api.resolve.mockResolvedValue(result);
    render(<PrivateAttachment path={file} />);
    await press(/預覽/);
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(api.openPdf).not.toHaveBeenCalled();
    expect(screen.queryByText(/secret/)).toBeNull();
    expect(document.querySelector('iframe, object, embed, a, canvas, pre')).toBeNull();
  });

  it('drops delayed reads after switching attachments', async () => {
    const pending = Promise.withResolvers<Blob>();
    api.resolve.mockReturnValue(pending.promise);
    const view = render(<PrivateAttachment path={path} />);
    await press(/預覽/);
    const signal = api.resolve.mock.calls[0][1] as AbortSignal;
    expect(signal.aborted).toBe(false);
    view.rerender(<PrivateAttachment path={path.replace('report', 'other')} />);
    expect(signal.aborted).toBe(true);
    await act(async () => pending.resolve(pdf()));
    expect(api.openPdf).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
