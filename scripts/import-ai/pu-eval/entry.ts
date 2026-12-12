// Browser entry for the evaluation: the same OCR module and parser the Web import uses.
import { parsePersonalImport, type PersonalImportRow } from '@campus/shared';
import { recognizePersonalImportImage } from '../../../apps/web/src/lib/personalImportOcr';

declare global {
  interface Window {
    runSample: (url: string, name: string) => Promise<{ text: string; rows: PersonalImportRow[]; error?: string; ms: number }>;
  }
}

window.runSample = async (url, name) => {
  const started = performance.now();
  const blob = await (await fetch(url)).blob();
  const file = new File([blob], name, { type: blob.type });
  try {
    const text = await recognizePersonalImportImage(file, new AbortController().signal, () => {}, 'timetable');
    const parsed = parsePersonalImport(text, {
      kind: 'timetable',
      schoolId: 'pu',
      academicYear: '115',
      semester: '1',
      periodProfile: 'pu',
      source: { type: 'screenshot', name },
    });
    return { text, rows: parsed.rows, ms: performance.now() - started };
  } catch (error) {
    return { text: '', rows: [], error: String(error), ms: performance.now() - started };
  }
};

// Debug view: the cleaned image, the tables found and the raw OCR words.
import { prepareTimetableImage } from '@campus/shared/src/imports/timetableImage';

declare global {
  interface Window {
    debugSample: (url: string, psm: string) => Promise<{ png: string; tables: unknown; blocks: unknown; tsv: string }>;
  }
}

window.debugSample = async (url, psm) => {
  const blob = await (await fetch(url)).blob();
  const bitmap = await createImageBitmap(blob);
  const source = document.createElement('canvas');
  source.width = bitmap.width;
  source.height = bitmap.height;
  const context = source.getContext('2d')!;
  context.drawImage(bitmap, 0, 0);
  const image = prepareTimetableImage(context.getImageData(0, 0, source.width, source.height));
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
  // The engine script is loaded by a previous runSample call.
  const engine = (window as unknown as { Tesseract: { createWorker: (...args: unknown[]) => Promise<{ setParameters: (p: object) => Promise<unknown>; recognize: (...args: unknown[]) => Promise<{ data: { tsv: string } }>; terminate: () => Promise<unknown> }> } }).Tesseract;
  const worker = await engine.createWorker('chi_tra+eng', 1, {
    workerPath: '/ocr/worker.min.js', corePath: '/ocr/', langPath: '/ocr/', workerBlobURL: false,
  });
  await worker.setParameters({ preserve_interword_spaces: '1', tessedit_pageseg_mode: psm });
  const { data } = await worker.recognize(canvas, {}, { text: true, tsv: true });
  await worker.terminate();
  return { png: canvas.toDataURL('image/png'), tables: image.tables.map((t) => ({ xs: t.xs.map(Math.round), ys: t.ys.map(Math.round), joined: t.joined })), blocks: image.blocks ?? [], tsv: data.tsv };
};
