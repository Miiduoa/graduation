import type { PDFDocumentProxy } from 'pdfjs-dist';

const MAX_PAGES = 100;

export async function checkStaticPdf(doc: PDFDocumentProxy, signal: AbortSignal) {
  if (doc.numPages < 1 || doc.numPages > MAX_PAGES || doc.isPureXfa) throw new Error('Unsupported PDF');
  // Check all pages before exposing the first one, including actions in compressed objects.
  const actions = await Promise.all([
    doc.hasJSActions(), doc.getJSActions(), doc.getOpenAction(), doc.getAttachments(), doc.getFieldObjects(),
  ]);
  if (actions.some(Boolean)) throw new Error('Interactive PDF');
  for (let i = 1; i <= doc.numPages; i++) {
    signal.throwIfAborted();
    const page = await doc.getPage(i);
    if (page.isPureXfa || await page.getJSActions() || (await page.getAnnotations()).length) {
      throw new Error('Interactive page');
    }
  }
}

export async function openStaticPdf(data: Uint8Array, signal: AbortSignal) {
  const pdf = await import('pdfjs-dist');
  signal.throwIfAborted();
  const port = new Worker(new URL('./PrivateAttachmentPdf.worker.ts', import.meta.url), { type: 'module' });
  const worker = pdf.PDFWorker.create({ port, verbosity: 0 });
  const task = pdf.getDocument({
    data, worker, verbosity: 0, disableAutoFetch: true, disableStream: true, useWorkerFetch: false,
    useWasm: false, disableFontFace: true, useSystemFonts: false, enableXfa: false,
    stopAtErrors: true, maxImageSize: 12_000_000, canvasMaxAreaInBytes: 48_000_000,
  });

  const dispose = () => {
    signal.removeEventListener('abort', dispose);
    // An invalid or hung document must not keep a worker alive indefinitely.
    const stop = () => {
      worker.destroy();
      port.terminate();
    };
    const timer = setTimeout(stop, 1000);
    void task.destroy().catch(() => {}).finally(() => {
      clearTimeout(timer);
      stop();
    });
  };
  signal.addEventListener('abort', dispose, { once: true });
  try {
    const doc = await task.promise;
    await checkStaticPdf(doc, signal);
    signal.throwIfAborted();
    return {
      count: doc.numPages,
      async render(canvas: HTMLCanvasElement, number: number, pageSignal: AbortSignal) {
        const page = await doc.getPage(number);
        pageSignal.throwIfAborted();
        const { width, height } = page.getViewport({ scale: 1 });
        const scale = Math.min(1800 / width, 3000 / height);
        if (!Number.isFinite(scale) || scale <= 0) throw new Error('Invalid page');
        const viewport = page.getViewport({ scale });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const painting = page.render({ canvas, viewport, annotationMode: pdf.AnnotationMode.DISABLE });
        const cancel = () => painting.cancel();
        pageSignal.addEventListener('abort', cancel, { once: true });
        try {
          await painting.promise;
        } finally {
          pageSignal.removeEventListener('abort', cancel);
          page.cleanup();
        }
      },
    };
  } catch (error) {
    if (!signal.aborted) dispose();
    throw error;
  }
}

export type StaticPdf = Awaited<ReturnType<typeof openStaticPdf>>;
