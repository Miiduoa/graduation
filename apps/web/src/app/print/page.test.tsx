import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PrintPage from './page';

const api = vi.hoisted(() => ({
  user: 'alice', school: 'pu', context: 'a', pdf: vi.fn(), paint: vi.fn(),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ title, children }: { title: string; children: React.ReactNode }) =>
    <main><h1>{title}</h1>{children}</main>,
}));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => ({ user: { uid: api.user } }) }));
vi.mock('@/features/nuni/Session', () => ({
  useOptionalNuniSession: () => ({ session: { platformAccountId: 'nuni', context: api.context } }),
}));
vi.mock('@/lib/useCampusBrowseContext', () => ({
  useCampusBrowseContext: () => ({ schoolId: api.school, schoolSearch: '?campus=' + api.school, status: 'ready' }),
}));
vi.mock('@/components/PrivateAttachmentPdf', () => ({ openStaticPdf: api.pdf }));

const image = (name = '筆記.png') => new File(
  [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], name, { type: 'image/png' },
);
const pdf = () => new File(['%PDF-1.7\nreport\n%%EOF'], '報告.pdf', { type: 'application/pdf' });
const input = () => screen.getByLabelText('選取本機檔案');
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const select = (file: File) => fireEvent.change(input(), { target: { files: [file] } });
const heading = (name: string) => screen.findByRole('heading', { name, level: 1 });
const downloads: string[] = [];
const print = vi.fn();
const share = vi.fn();
const canShare = vi.fn();

beforeEach(() => {
  api.user = 'alice';
  api.school = 'pu';
  api.context = 'a';
  api.pdf.mockResolvedValue({ count: 2, render: api.paint.mockResolvedValue(undefined) });
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:print-' + Math.random());
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    expect(this.href).toMatch(/^blob:/);
    downloads.push(this.download);
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => callback(new Blob(['page'])));
  const append = document.body.append.bind(document.body);
  vi.spyOn(document.body, 'append').mockImplementation((...nodes) => {
    append(...nodes);
    for (const node of nodes) if (node instanceof HTMLIFrameElement) {
      const host = node.contentWindow as Window & typeof globalThis;
      host.HTMLImageElement.prototype.decode = async () => {};
      host.print = () => print(host);
    }
  });
  vi.stubGlobal('fetch', vi.fn());
  vi.stubGlobal('navigator', Object.create(navigator, { share: { value: share }, canShare: { value: canShare } }));
  canShare.mockReturnValue(true);
  share.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  downloads.length = 0;
});

it('keeps a replacement cancellation local, preserves the original, and removes it only after confirmation', async () => {
  render(<PrintPage />);
  expect(screen.getByRole('link', { name: '返回校園' }).getAttribute('href')).toBe('/explore?campus=pu');
  select(image());
  const preview = await screen.findByRole('img', { name: '筆記.png' });
  const url = preview.getAttribute('src');
  fireEvent(input(), new Event('cancel'));
  expect(screen.getByText('已取消選擇文件。')).toBeTruthy();
  click('移除文件');
  await heading('移除目前文件？');
  click('保留文件');
  expect(screen.getByRole('img', { name: '筆記.png' }).getAttribute('src')).toBe(url);
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  click('移除文件');
  click('移除文件');
  await heading('文件與列印');
  expect(URL.revokeObjectURL).toHaveBeenCalledWith(url);
  expect(screen.queryByText('筆記.png')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it.each(['type', 'markup', 'large', 'empty', 'truncated'])('rejects %s input before opening it, without throwing away the last document', async reason => {
  render(<PrintPage />);
  select(image());
  await heading('文件預覽');
  const invalid = reason === 'type' ? new File(['%PDF-1.7'], '錯誤.pdf', { type: 'text/html' })
    : reason === 'markup' ? new File(['<html><script>alert(0)</script></html>'], '偽裝.png', { type: 'image/png' })
      : reason === 'empty' ? new File([], '空白.pdf')
        : reason === 'truncated' ? new File(['%PDF-1.7\nno end'], '錯誤.pdf') : image();
  if (reason === 'large') Object.defineProperty(invalid, 'size', { value: 25 * 1024 ** 2 + 1 });
  select(invalid);
  await heading('文件無法處理');
  expect(screen.getByRole('alert').textContent).toMatch(reason === 'large' ? /25 MB/ : /請/);
  expect(api.pdf).not.toHaveBeenCalled();
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  expect(document.querySelector('iframe, embed, object')).toBeNull();
  click('返回文件');
  expect(screen.getByRole('img', { name: '筆記.png' })).toBeTruthy();
});

it('uses the original Word file for sharing and browser download without rendering its contents', async () => {
  const file = new File([new Uint8Array([80, 75, 3, 4, 1])], '講義.docx', {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
  render(<PrintPage />);
  select(file);
  await heading('用其他 App 開啟 Word 文件');
  expect(screen.queryByRole('button', { name: '預覽並列印' })).toBeNull();
  click('用其他 App 開啟或分享');
  await heading('系統分享選單');
  expect(share).toHaveBeenCalledWith({ files: [file], title: file.name });
  click('回到文件');
  click('下載檔案');
  await heading('檔案已交由瀏覽器下載');
  expect(downloads).toEqual([file.name]);
  expect(document.querySelector('a[download]')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it.each(['unsupported', 'cancelled', 'denied'])('retains download access when sharing is %s', async reason => {
  if (reason === 'unsupported') canShare.mockReturnValue(false);
  else share.mockRejectedValue(new DOMException('unavailable', reason === 'cancelled' ? 'AbortError' : 'NotAllowedError'));
  render(<PrintPage />);
  select(image());
  await heading('文件預覽');
  click('用其他 App 開啟或分享');
  await screen.findByText(reason === 'cancelled' ? /已取消分享/ : /請先下載/);
  expect(share).toHaveBeenCalledTimes(reason === 'unsupported' ? 0 : 1);
  expect(screen.queryByText('系統分享選單')).toBeNull();
  click('下載檔案');
  expect(downloads).toEqual(['筆記.png']);
});

it('previews a PDF locally and prints the original page order in an isolated image-only document after confirmation', async () => {
  render(<PrintPage />);
  select(pdf());
  await screen.findByRole('img', { name: '文件第 1 頁' });
  click('下一頁');
  await screen.findByRole('img', { name: '文件第 2 頁' });
  click('預覽並列印');
  await heading('準備開啟列印');
  await waitFor(() => expect(screen.getByRole('button', { name: '開啟系統列印' }).hasAttribute('disabled')).toBe(false));
  expect(api.paint.mock.calls.map(args => args[1])).toEqual([1, 2, 1, 2]);
  expect(print).not.toHaveBeenCalled();
  const frame = document.querySelector('iframe')!;
  expect(frame.contentDocument!.body.querySelectorAll('img')).toHaveLength(2);
  expect(frame.contentDocument!.body.textContent).toBe('');
  expect(frame.hasAttribute('srcdoc')).toBe(false);
  print.mockImplementationOnce((host: Window) => host.dispatchEvent(new Event('beforeprint')));
  click('開啟系統列印');
  await heading('列印視窗已開啟');
  expect(print).toHaveBeenCalledOnce();
  click('回到文件');
  expect(document.querySelector('iframe')).toBeNull();
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  expect(fetch).not.toHaveBeenCalled();
});

it.each(['unavailable', 'ignored', 'cancel'])('never reports an unobserved print window as open when it is %s', async condition => {
  render(<PrintPage />);
  select(image());
  await heading('文件預覽');
  click('預覽並列印');
  await waitFor(() => expect(screen.getByRole('button', { name: '開啟系統列印' }).hasAttribute('disabled')).toBe(false));
  if (condition === 'cancel') {
    click('取消');
    expect(document.querySelector('iframe')).toBeNull();
    expect(print).not.toHaveBeenCalled();
  } else {
    if (condition === 'unavailable') print.mockImplementationOnce(() => { throw new Error('unavailable'); });
    click('開啟系統列印');
    expect(screen.queryByText('列印視窗已開啟')).toBeNull();
    click('下載檔案');
    expect(downloads).toEqual(['筆記.png']);
  }
});

it('offers only safe fallback actions if the static PDF reader rejects an interactive or unsupported PDF', async () => {
  api.pdf.mockRejectedValueOnce(new Error('Interactive PDF'));
  render(<PrintPage />);
  select(pdf());
  await screen.findByText(/無法在此預覽/);
  expect(screen.queryByRole('button', { name: '預覽並列印' })).toBeNull();
  expect(document.querySelector('iframe, embed, object, canvas')).toBeNull();
  click('下載檔案');
  expect(downloads).toEqual(['報告.pdf']);
});

it.each(['user', 'school', 'context'] as const)('discards a document and a late share result on %s change', async key => {
  let resolve!: () => void;
  share.mockImplementation(() => new Promise<void>(done => { resolve = done; }));
  const view = render(<PrintPage />);
  select(image());
  const url = (await screen.findByRole('img', { name: '筆記.png' })).getAttribute('src');
  click('用其他 App 開啟或分享');
  api[key] = 'other';
  view.rerender(<PrintPage />);
  await heading('文件範圍已改變');
  await act(async () => resolve());
  expect(screen.queryByText('系統分享選單')).toBeNull();
  expect(screen.queryByText('筆記.png')).toBeNull();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith(url);
  select(image('新文件.png'));
  await screen.findByRole('img', { name: '新文件.png' });
});

it('releases a pending PDF worker and ignores stale pages when switching campuses', async () => {
  let finish!: (value: unknown) => void;
  api.pdf.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const view = render(<PrintPage />);
  select(pdf());
  await waitFor(() => expect(api.pdf).toHaveBeenCalledOnce());
  api.school = 'another';
  view.rerender(<PrintPage />);
  expect(api.pdf.mock.calls[0][1].aborted).toBe(true);
  await act(async () => finish({ count: 1, render: api.paint }));
  expect(api.paint).not.toHaveBeenCalled();
  expect(screen.queryByText('報告.pdf')).toBeNull();
});
