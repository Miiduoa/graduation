import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Blob as NodeBlob } from 'node:buffer';
import { readPersonalImportDocumentFile } from '@/lib/personalImportDocuments';
import { TronClassRequestError, type TronClassClient } from '@/lib/tronClassIntegrationClient';
import { TronClassMaterialDownload } from './TronClassMaterialDownload';

vi.mock('@/lib/personalImportDocuments', () => ({ readPersonalImportDocumentFile: vi.fn() }));
const scope = { revision: 'a'.repeat(32), courseId: 12, activityId: 34, uploadKey: 'file-key' };
type Material = Awaited<ReturnType<TronClassClient['downloadMaterial']>>;
function material(name: string, type: string, bytes: string | Uint8Array): Material {
  return { filename: name, blob: new NodeBlob([bytes], { type }) as unknown as Blob };
}
function show(name: string, value: Material | Promise<Material>) {
  const client = { downloadMaterial: vi.fn<TronClassClient['downloadMaterial']>(async () => value) };
  const onConnectionChanged = vi.fn();
  const view = render(<TronClassMaterialDownload {...scope} client={client} name={name} onConnectionChanged={onConnectionChanged} />);
  return { client, view, onConnectionChanged };
}
afterEach(() => { vi.restoreAllMocks(); vi.mocked(readPersonalImportDocumentFile).mockReset(); });

it('reads a PDF with the existing local reader, pages through text and keeps the original download', async () => {
  vi.mocked(readPersonalImportDocumentFile).mockResolvedValue({
    name: '講義.pdf', format: 'pdf', warnings: [],
    sections: [{ id: 'p1', label: '第 1 頁', rows: [{ line: 1, cells: ['第一章', '概要'] }], warnings: [], needsOcr: false },
      { id: 'p2', label: '第 2 頁', rows: [], warnings: [], needsOcr: true }],
  });
  const { client } = show('講義.pdf', material('講義.pdf', 'application/pdf', '%PDF-1.5'));
  const createUrl = vi.spyOn(URL, 'createObjectURL');
  fireEvent.click(screen.getByRole('button', { name: '閱讀 PDF 文字 講義.pdf' }));
  const preview = await screen.findByRole('region', { name: '講義.pdf 文字預覽' });
  expect(client.downloadMaterial).toHaveBeenCalledWith(scope, expect.any(AbortSignal));
  expect(readPersonalImportDocumentFile).toHaveBeenCalledWith(expect.objectContaining({ name: '講義.pdf' }), expect.any(AbortSignal));
  expect(within(preview).getByText('第一章 概要')).toBeTruthy();
  fireEvent.click(within(preview).getByRole('button', { name: '下一頁' }));
  expect(within(preview).getByText('第 2 頁，共 2 頁')).toBeTruthy();
  expect(within(preview).getByText(/沒有可顯示的文字/)).toBeTruthy();
  expect(createUrl).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '關閉預覽 講義.pdf' }));
  expect(screen.queryByRole('region')).toBeNull();
  expect(screen.getByRole('button', { name: '下載 講義.pdf' })).toBeTruthy();
});

it.each(['close', 'leave'] as const)('revokes the private raster preview on %s', async (action) => {
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:private-image');
  const revoke = vi.spyOn(URL, 'revokeObjectURL');
  const { view } = show('課程圖.png', material('課程圖.png', 'image/png', Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])));
  fireEvent.click(screen.getByRole('button', { name: '預覽圖片 課程圖.png' }));
  expect((await screen.findByRole('img', { name: '課程圖.png' })).getAttribute('src')).toBe('blob:private-image');
  expect(create).toHaveBeenCalledOnce();
  if (action === 'close') fireEvent.click(screen.getByRole('button', { name: '關閉預覽 課程圖.png' }));
  else view.unmount();
  expect(revoke).toHaveBeenCalledWith('blob:private-image');
  expect(screen.queryByRole('img')).toBeNull();
});

it.each([
  ['report.png', 'image/svg+xml', '<svg/>'],
  ['report.png', 'text/html', '<html/>'],
  ['report.png', 'image/png', '<svg/>'],
  ['report.svg', 'image/png', '<svg/>'],
] as const)('refuses incompatible names, MIME or bytes: %s %s %s', async (filename, type, content) => {
  const create = vi.spyOn(URL, 'createObjectURL');
  show('report.png', material(filename, type, content));
  fireEvent.click(screen.getByRole('button', { name: '預覽圖片 report.png' }));
  await screen.findByRole('alert');
  expect(create).not.toHaveBeenCalled();
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.getByRole('button', { name: '下載 report.png' })).toBeTruthy();
});

it.each(['cancel', 'leave'] as const)('aborts the school read on %s and discards a late preview', async (action) => {
  let finish!: (value: Material) => void;
  const { client, view } = show('講義.pdf', new Promise(resolve => { finish = resolve; }));
  fireEvent.click(screen.getByRole('button', { name: '閱讀 PDF 文字 講義.pdf' }));
  const signal = client.downloadMaterial.mock.calls[0][1];
  if (action === 'cancel') fireEvent.click(screen.getByRole('button', { name: '取消讀取 講義.pdf' }));
  else view.unmount();
  expect(signal?.aborted).toBe(true);
  await act(async () => finish(material('講義.pdf', 'application/pdf', '%PDF-1.5')));
  expect(readPersonalImportDocumentFile).not.toHaveBeenCalled();
  expect(screen.queryByRole('region')).toBeNull();
});

it('returns binding errors to the workspace before presenting the preview', async () => {
  const denied = new TronClassRequestError('TRONCLASS_RECONNECT_REQUIRED', '請重新登入', 401);
  const s = show('講義.pdf', material('講義.pdf', 'application/pdf', '%PDF-1.5'));
  s.client.downloadMaterial.mockRejectedValue(denied);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '閱讀 PDF 文字 講義.pdf' })));
  expect(s.onConnectionChanged).toHaveBeenCalledWith(denied);
  expect(readPersonalImportDocumentFile).not.toHaveBeenCalled();
});

it('offers download alone for file types without a safe preview', () => {
  const s = show('附件.svg', material('附件.svg', 'image/svg+xml', '<svg/>'));
  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(screen.getByRole('button', { name: '下載 附件.svg' })).toBeTruthy();
  expect(s.client.downloadMaterial).not.toHaveBeenCalled();
});

it('renders UTF-8 text as plain content without navigating or creating a URL', async () => {
  const create = vi.spyOn(URL, 'createObjectURL');
  const { client } = show('notes.txt', material('notes.txt', 'text/plain', 'nuni notes <script>never executed</script>'));
  fireEvent.click(screen.getByRole('button', { name: '閱讀文字 notes.txt' }));
  const preview = await screen.findByRole('region', { name: 'notes.txt 文字預覽' });
  expect(preview.textContent).toBe('nuni notes <script>never executed</script>');
  expect(preview.querySelector('script')).toBeNull();
  expect(create).not.toHaveBeenCalled();
  expect(client.downloadMaterial).toHaveBeenCalledWith(scope, expect.any(AbortSignal));
  fireEvent.click(screen.getByRole('button', { name: '關閉預覽 notes.txt' }));
  expect(screen.queryByRole('region')).toBeNull();
});
it.each([new Uint8Array([255]), new Uint8Array([0]), new Uint8Array(65537).fill(65)])('rejects invalid or oversized text bytes', async bytes => {
  show('notes.txt', material('notes.txt', 'text/plain', bytes));
  fireEvent.click(screen.getByRole('button', { name: '閱讀文字 notes.txt' }));
  await screen.findByRole('alert');
  expect(screen.queryByRole('region')).toBeNull();
});
