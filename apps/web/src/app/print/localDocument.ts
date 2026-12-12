import { assertAssignmentFileMagic } from '@campus/shared/src/assignmentFiles';
import { openStaticPdf, type StaticPdf } from '@/components/PrivateAttachmentPdf';

const types = new Map([
  ['pdf', 'application/pdf'], ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'],
  ['doc', 'application/msword'], ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
]);
export const acceptDocuments = [...types.keys()].map(extension => '.' + extension).join(',');
export type LocalDocument = { file: File } & (
  | { kind: 'image'; url: string }
  | { kind: 'pdf'; pdf: StaticPdf | null }
  | { kind: 'office' }
);

export function sizeLabel(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 ** 2) return `${Math.ceil(size / 1024)} KB`;
  return `${(size / 1024 ** 2).toFixed(1)} MB`;
}

export class DocumentProblem extends Error {}

function localUrl(blob: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true });
  return url;
}

export async function readDocument(input: File, signal: AbortSignal): Promise<LocalDocument> {
  if (input.size > 25 * 1024 ** 2) throw new DocumentProblem('文件超過大小限制，請選擇 25 MB 以內的檔案。');
  if (!input.size) throw new DocumentProblem('這份文件沒有內容，請重新選取。');
  const extension = /\.([a-z0-9]+)$/i.exec(input.name)?.[1].toLowerCase();
  const mime = extension && types.get(extension);
  if (!mime || (input.type && input.type !== 'application/octet-stream' && input.type !== mime) ||
    /[\\/\u202a-\u202e\u2066-\u2069]/u.test(input.name)) {
    throw new DocumentProblem('請選擇格式與副檔名相符的 PDF、PNG、JPEG 或 Word 文件。');
  }
  const image = mime.startsWith('image/');
  const header = new Uint8Array(await input.slice(0, 16).arrayBuffer());
  signal.throwIfAborted();
  assertAssignmentFileMagic(image ? 'image' : 'file', mime, header);
  const file = input.type === mime ? input : new File([input], input.name, { type: mime, lastModified: input.lastModified });
  if (image) return { kind: 'image', file, url: localUrl(file, signal) };
  if (mime !== 'application/pdf') return { kind: 'office', file };

  const data = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  const decoder = new TextDecoder('latin1');
  if (!/^%PDF-(?:1\.[0-7]|2\.0)\s/.test(decoder.decode(header)) ||
    !/%%EOF\s*$/.test(decoder.decode(data.subarray(-1024)))) throw new DocumentProblem('PDF 格式不完整，請重新選取。');

  // Only the application’s static PDF reader can produce printable pages. Never
  // navigate to a blob, run PDF actions or place the original file in a frame.
  const reader = new AbortController();
  signal.addEventListener('abort', () => reader.abort(), { once: true });
  const timer = setTimeout(() => reader.abort(), 30_000);
  try {
    const pdf = await openStaticPdf(data, reader.signal);
    signal.throwIfAborted();
    return { kind: 'pdf', file, pdf };
  } catch {
    signal.throwIfAborted();
    // An unsupported PDF can still be downloaded or shared as the original file.
    return { kind: 'pdf', file, pdf: null };
  } finally {
    clearTimeout(timer);
  }
}

export function downloadOriginal(file: File) {
  const link = document.createElement('a');
  if (!('download' in link)) throw new Error('No browser download');
  const url = URL.createObjectURL(file);
  try {
    link.href = url;
    link.download = file.name;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    // The browser may dereference the URL after the click handler returns.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

async function renderPage(pdf: StaticPdf, page: number, signal: AbortSignal) {
  const canvas = document.createElement('canvas');
  try {
    await pdf.render(canvas, page, signal);
    signal.throwIfAborted();
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('Page encoding failed');
    return localUrl(blob, signal);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** Print only local images in a fresh, empty document. No file markup, URLs or app chrome. */
export async function preparePrint(
  selection: LocalDocument, signal: AbortSignal, progress: (page: number, total: number) => void,
) {
  signal.throwIfAborted();
  const frame = document.createElement('iframe');
  frame.title = '列印文件';
  frame.tabIndex = -1;
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, {
    position: 'fixed', right: '0', bottom: '0', width: '1px', height: '1px',
    pointerEvents: 'none', opacity: '0', border: '0',
  });
  document.body.append(frame);
  signal.addEventListener('abort', () => frame.remove(), { once: true });
  const target = frame.contentDocument;
  const host = frame.contentWindow;
  if (!target || !host || typeof host.print !== 'function') throw new Error('No print support');
  target.title = selection.file.name;
  target.body.style.margin = '0';
  const pdf = selection.kind === 'pdf' && selection.pdf;
  const count = pdf ? pdf.count : 1;
  for (let page = 1; page <= count; page++) {
    signal.throwIfAborted();
    progress(page, count);
    const url = pdf ? await renderPage(pdf, page, signal) : selection.kind === 'image' ? selection.url : null;
    signal.throwIfAborted();
    if (!url) throw new Error('No printable page');
    const image = target.createElement('img');
    Object.assign(image.style, {
      display: 'block', margin: 'auto', maxWidth: '100%', maxHeight: '98vh',
      objectFit: 'contain', breakBefore: page === 1 ? 'auto' : 'page', breakInside: 'avoid',
    });
    image.src = url;
    target.body.append(image);
    await image.decode();
  }
  signal.throwIfAborted();
  return host;
}
