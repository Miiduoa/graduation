'use client';

import {
  PERSONAL_IMPORT_IMAGE_UNREADABLE,
  PERSONAL_IMPORT_OCR_CORE,
  PERSONAL_IMPORT_OCR_LANG,
  PERSONAL_IMPORT_OCR_LANGUAGES,
  PERSONAL_IMPORT_OCR_SCRIPT,
  PERSONAL_IMPORT_OCR_WORKER,
  type PersonalImportKind,
} from '@campus/shared';
import { isPersonalImportCloudMaskSafe } from '@campus/shared/src/imports/aiCloud';
import { recognizeRuledTimetableGrid } from '@campus/shared/src/imports/ruledTimetableGrid';
import type { PeriodProfileId } from '@campus/shared/src/timetable/schoolPeriods';
import {
  prepareTimetableImage,
  readTimetableOcr,
  timetableReadingScore,
  type PreparedTimetableImage,
} from '@campus/shared/src/imports/timetableImage';

type Worker = {
  recognize: (
    file: File | HTMLCanvasElement,
    options?: object,
    output?: { text: boolean; tsv: boolean },
  ) => Promise<{ data: { text: string; tsv?: string } }>;
  setParameters: (parameters: Record<string, string>) => Promise<unknown>;
  terminate: () => Promise<unknown>;
};
type Engine = {
  createWorker: (
    language: string,
    engine: number,
    options: {
      logger: (entry: { status: string; progress: number }) => void;
      workerPath: string;
      corePath: string;
      langPath: string;
      workerBlobURL: boolean;
    },
  ) => Promise<Worker>;
};
let enginePromise: Promise<Engine> | null = null;

function loadEngine(): Promise<Engine> {
  if (enginePromise) return enginePromise;
  enginePromise = new Promise<Engine>((resolve, reject) => {
    const script = document.createElement('script');
    const timer = setTimeout(() => {
      script.remove();
      reject(new Error('辨識工具下載逾時，請確認網路後重試。'));
    }, 25_000);
    script.src = PERSONAL_IMPORT_OCR_SCRIPT;
    script.onload = () => {
      clearTimeout(timer);
      const engine = (window as unknown as { Tesseract?: Engine }).Tesseract;
      if (engine?.createWorker) resolve(engine);
      else reject(new Error('辨識工具未能啟動，請改貼文字或重試。'));
    };
    script.onerror = () => {
      clearTimeout(timer);
      script.remove();
      reject(new Error('辨識工具下載失敗，請確認網路後重試。'));
    };
    document.head.append(script);
  }).catch((error) => {
    enginePromise = null;
    throw error;
  });
  return enginePromise;
}

/** Sparse-text segmentation keeps table cells apart instead of reading across rows. */
const TIMETABLE_PAGE_SEGMENTATION = '11';

/** Scale and clean a timetable screenshot so OCR sees black text on white, with grid lines removed. */
async function prepareTimetableFile(
  file: File,
): Promise<{ canvas: HTMLCanvasElement; image: PreparedTimetableImage } | null> {
  let bitmap: ImageBitmap | undefined;
  const source = document.createElement('canvas');
  try {
    bitmap = await createImageBitmap(file);
    source.width = bitmap.width;
    source.height = bitmap.height;
    const context = source.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(bitmap, 0, 0);
    const image = prepareTimetableImage(context.getImageData(0, 0, source.width, source.height));
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const output = canvas.getContext('2d');
    if (!output) return null;
    output.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
    return { canvas, image };
  } catch {
    // A browser without pixel readback falls back to reading the original image.
    return null;
  } finally {
    bitmap?.close();
    source.width = 0;
    source.height = 0;
  }
}

export async function recognizePersonalImportImage(
  file: File,
  signal: AbortSignal,
  progress: (message: string) => void,
  kind?: PersonalImportKind,
  profile: PeriodProfileId = 'pu',
): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
    throw new Error('請選 PNG、JPEG 或 WebP 圖片。');
  if (file.size > 10 * 1024 * 1024) throw new Error('圖片超過 10 MB，請裁切後再選一次。');
  let worker: Worker | null = null;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  let onAbort: () => void = () => {};
  const stop = new Promise<never>((_, reject) => {
    onAbort = () => {
      stopped = true;
      reject(new Error('已取消讀取，草稿沒有改變。'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      stopped = true;
      reject(new Error('辨識超過兩分鐘，請裁切圖片或改貼文字。'));
    }, 120_000);
    if (signal.aborted) onAbort();
  });
  const recognize = async () => {
    let checkWeekGrid = false;
    try {
      const bitmap = await createImageBitmap(file);
      const pixels = bitmap.width * bitmap.height;
      checkWeekGrid =
        kind === 'timetable' &&
        pixels <= 4_000_000 &&
        Math.max(bitmap.width, bitmap.height) <= 4096;
      bitmap.close();
      if (pixels > 24_000_000) throw new Error('圖片尺寸太大，請裁切到需要的表格後再試。');
    } catch (error) {
      if (error instanceof Error && error.message.includes('圖片尺寸太大')) throw error;
      throw new Error(PERSONAL_IMPORT_IMAGE_UNREADABLE);
    }
    if (stopped) throw new Error('已取消');
    progress('正在準備辨識工具…');
    const engine = await loadEngine();
    if (stopped) throw new Error('已取消');
    const created = await engine.createWorker(PERSONAL_IMPORT_OCR_LANGUAGES, 1, {
      workerPath: PERSONAL_IMPORT_OCR_WORKER,
      corePath: PERSONAL_IMPORT_OCR_CORE,
      langPath: PERSONAL_IMPORT_OCR_LANG,
      workerBlobURL: false,
      logger: (entry) => {
        if (!stopped && entry.status === 'recognizing text')
          progress(`正在讀取文字 ${Math.round(entry.progress * 100)}%`);
      },
    });
    if (stopped) {
      await created.terminate();
      throw new Error('已取消');
    }
    worker = created;
    await worker.setParameters({ preserve_interword_spaces: '1' });
    if (kind === 'timetable') {
      const prepared = await prepareTimetableFile(file);
      if (stopped) throw new Error('已取消');
      if (prepared) {
        await worker.setParameters({ tessedit_pageseg_mode: TIMETABLE_PAGE_SEGMENTATION });
        const { data } = await worker.recognize(prepared.canvas, {}, { text: true, tsv: true });
        if (stopped) throw new Error('已取消');
        let rows = data.tsv ? readTimetableOcr(data.tsv, prepared.image, profile) : null;
        // Printed grids with long cells read better as whole blocks: try that too and keep the cleaner result.
        if (prepared.image.tables.some((table) => table.xs.length >= 6 && table.ys.length >= 6)) {
          await worker.setParameters({ tessedit_pageseg_mode: '3' });
          const second = await worker.recognize(prepared.canvas, {}, { text: true, tsv: true });
          if (stopped) throw new Error('已取消');
          const other = second.data.tsv ? readTimetableOcr(second.data.tsv, prepared.image, profile) : null;
          if (timetableReadingScore(other) > timetableReadingScore(rows)) rows = other;
        }
        prepared.canvas.width = 0;
        prepared.canvas.height = 0;
        if (rows) {
          progress('已對上課表格線，正在整理各格的課程。');
          return rows;
        }
        if (!checkWeekGrid) return data.text;
        await worker.setParameters({ tessedit_pageseg_mode: '3' });
      }
    }
    const { data } = checkWeekGrid
      ? await worker.recognize(file, {}, { text: true, tsv: true })
      : await worker.recognize(file);
    // Check the original OCR before replacing any of its text with cell coordinates.
    if (
      checkWeekGrid &&
      !stopped &&
      data.tsv &&
      data.tsv.length <= 256_000 &&
      data.text.length <= 40_000 &&
      /(?:星期|週|周)[一二三四五六日天]/u.test(data.text) &&
      isPersonalImportCloudMaskSafe(data.text)
    ) {
      let bitmap: ImageBitmap | undefined;
      const canvas = document.createElement('canvas');
      try {
        bitmap = await createImageBitmap(file);
        if (stopped) return data.text;
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (context) {
          context.drawImage(bitmap, 0, 0);
          const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
          const table = recognizeRuledTimetableGrid(pixels, data.tsv);
          if (table) {
            progress('已對上週課表格線，正在整理各格的課程。');
            return table;
          }
        }
      } catch {
        // A browser without pixel readback can still return its original OCR text.
      } finally {
        bitmap?.close();
        canvas.width = 0;
        canvas.height = 0;
      }
    }
    return data.text;
  };
  try {
    return await Promise.race([recognize(), stop]);
  } finally {
    stopped = true;
    clearTimeout(timer!);
    signal.removeEventListener('abort', onAbort);
    if (worker) await (worker as Worker).terminate().catch(() => {});
  }
}
