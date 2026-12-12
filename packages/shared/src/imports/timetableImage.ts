/**
 * Timetable screenshots → structured rows, without a model.
 *
 * 1. prepareTimetableImage: scale for OCR, flatten coloured page backgrounds,
 *    find ruled tables (including merged cells), erase rules and invert dark
 *    header cells so the OCR engine sees black text on white.
 * 2. readTimetableOcr: place each OCR word into its table cell and read either
 *    a weekly grid (weekday header × period rows) or a course list
 *    (課程名稱／上課時間／教室 columns).
 *
 * Coordinates are in the prepared image. Nothing here touches the DOM.
 */
import { periodSlots, type PeriodProfileId } from '../timetable/schoolPeriods';

export type RgbaImage = { width: number; height: number; data: Uint8ClampedArray | Uint8Array };

type Band = { first: number; last: number; from: number; to: number; ink: number };
export type TimetableTable = {
  /** Column and row boundaries (rule centres), ascending, including the outer edges. */
  xs: number[];
  ys: number[];
  /** joined[r][c]: the rule between row r and r + 1 is missing in column c (merged cell). */
  joined: boolean[][];
};
export type TimetableBlock = { x: number; y: number; w: number; h: number };
export type PreparedTimetableImage = RgbaImage & {
  scale: number;
  tables: TimetableTable[];
  /** Filled course blocks (app timetables), so a block spanning several periods is read as one. */
  blocks?: TimetableBlock[];
};

/** First line of the rows readTimetableOcr returns: already structured, nothing left for a model to do. */
export const TIMETABLE_IMAGE_HEADER = '課程名稱\t星期\t開始節次\t結束節次\t教師\t教室';

const MAX_PIXELS = 14_000_000;
const TARGET_WIDTH = 2600;

function toGray(image: RgbaImage): Uint8Array {
  const { width, height, data } = image;
  const gray = new Uint8Array(width * height);
  for (let i = 0, k = 0; i < gray.length; i++, k += 4) {
    const alpha = data[k + 3] / 255;
    const value = 0.299 * data[k] + 0.587 * data[k + 1] + 0.114 * data[k + 2];
    gray[i] = Math.round(value * alpha + 255 * (1 - alpha));
  }
  return gray;
}

function resize(gray: Uint8Array, width: number, height: number, scale: number) {
  if (Math.abs(scale - 1) < 0.02) return { gray, width, height };
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(w * h);
  if (scale < 1) {
    // Box filter keeps thin rules visible when shrinking.
    for (let y = 0; y < h; y++) {
      const y0 = Math.floor(y / scale), y1 = Math.min(height, Math.max(y0 + 1, Math.floor((y + 1) / scale)));
      for (let x = 0; x < w; x++) {
        const x0 = Math.floor(x / scale), x1 = Math.min(width, Math.max(x0 + 1, Math.floor((x + 1) / scale)));
        let sum = 0, min = 255;
        for (let yy = y0; yy < y1; yy++)
          for (let xx = x0; xx < x1; xx++) {
            const v = gray[yy * width + xx];
            sum += v;
            if (v < min) min = v;
          }
        const mean = sum / ((y1 - y0) * (x1 - x0));
        out[y * w + x] = Math.round(mean * 0.6 + min * 0.4);
      }
    }
    return { gray: out, width: w, height: h };
  }
  for (let y = 0; y < h; y++) {
    const sy = Math.min(height - 1, (y + 0.5) / scale - 0.5);
    const y0 = Math.max(0, Math.floor(sy)), y1 = Math.min(height - 1, y0 + 1), fy = Math.max(0, sy - y0);
    for (let x = 0; x < w; x++) {
      const sx = Math.min(width - 1, (x + 0.5) / scale - 0.5);
      const x0 = Math.max(0, Math.floor(sx)), x1 = Math.min(width - 1, x0 + 1), fx = Math.max(0, sx - x0);
      const top = gray[y0 * width + x0] * (1 - fx) + gray[y0 * width + x1] * fx;
      const bottom = gray[y1 * width + x0] * (1 - fx) + gray[y1 * width + x1] * fx;
      out[y * w + x] = Math.round(top * (1 - fy) + bottom * fy);
    }
  }
  return { gray: out, width: w, height: h };
}

/** A coloured page (for example a lavender portal background) becomes white. */
function flattenBackground(gray: Uint8Array, width: number, height: number, minimum: number) {
  const histogram = new Uint32Array(256);
  for (const value of gray) histogram[value]++;
  const near = (value: number) => {
    let count = 0;
    for (let d = -3; d <= 3; d++) if (value + d >= 0 && value + d < 256) count += histogram[value + d];
    return count;
  };
  let mode = 255, best = 0;
  for (let value = 120; value < 230; value++) {
    const count = near(value);
    if (count > best) { best = count; mode = value; }
  }
  if (best < gray.length * 0.15) return;
  // Only wide areas of the page colour: table rules drawn in the same grey stay.
  const like = (i: number) => Math.abs(gray[i] - mode) <= 14;
  const tall = new Uint16Array(gray.length);
  for (let x = 0; x < width; x++) {
    let start = 0;
    for (let y = 0; y <= height; y++) {
      if (y < height && like(y * width + x)) continue;
      for (let yy = start; yy < y; yy++) tall[yy * width + x] = Math.min(65535, y - start);
      start = y + 1;
    }
  }
  for (let y = 0; y < height; y++) {
    let start = 0;
    for (let x = 0; x <= width; x++) {
      if (x < width && like(y * width + x)) continue;
      if (x - start >= minimum)
        for (let xx = start; xx < x; xx++) if (tall[y * width + xx] >= minimum) gray[y * width + xx] = 255;
      start = x + 1;
    }
  }
}

const INK = 222;

function rowBands(gray: Uint8Array, width: number, height: number, maxThickness: number): Band[] {
  const rows: Array<{ y: number; from: number; to: number; ink: number } | null> = [];
  for (let y = 0; y < height; y++) {
    // Count only long dark runs: a rule is continuous, a line of text is not.
    let ink = 0, from = -1, to = -1, run = 0;
    for (let x = 0; x <= width; x++) {
      if (x < width && gray[y * width + x] < INK) { run++; continue; }
      if (run >= 24) {
        ink += run;
        if (from < 0) from = x - run;
        to = x - 1;
      }
      run = 0;
    }
    rows.push(ink >= width * 0.3 && to - from >= width * 0.3 ? { y, from, to, ink } : null);
  }
  return group(rows, maxThickness);
}

function group(rows: Array<{ y: number; from: number; to: number; ink: number } | null>, maxThickness: number): Band[] {
  const bands: Band[] = [];
  let current: Band | null = null;
  rows.forEach((row, index) => {
    if (row && current && current.last + 1 === index) {
      current.last = index;
      current.from = Math.min(current.from, row.from);
      current.to = Math.max(current.to, row.to);
      current.ink = Math.max(current.ink, row.ink);
      return;
    }
    if (current) bands.push(current);
    current = row ? { first: index, last: index, from: row.from, to: row.to, ink: row.ink } : null;
  });
  if (current) bands.push(current);
  return bands.filter((band) => band.last - band.first + 1 <= maxThickness);
}

function columnBands(gray: Uint8Array, width: number, top: number, bottom: number, left: number, right: number, maxThickness: number): Band[] {
  const span = bottom - top + 1;
  const columns: Array<{ y: number; from: number; to: number; ink: number } | null> = [];
  for (let x = 0; x < width; x++) {
    if (x < left - maxThickness || x > right + maxThickness) { columns.push(null); continue; }
    let ink = 0, run = 0;
    for (let y = top; y <= bottom + 1; y++) {
      if (y <= bottom && gray[y * width + x] < INK) { run++; continue; }
      if (run >= 12) ink += run;
      run = 0;
    }
    columns.push(ink >= span * 0.5 ? { y: x, from: top, to: bottom, ink } : null);
  }
  return group(columns, maxThickness);
}

const centre = (band: Band) => (band.first + band.last) / 2;

/** Drop a weaker rule that sits right beside a stronger one (block borders, accent bars). */
function prune(bands: Band[]): Band[] {
  if (bands.length < 3) return bands;
  const gaps = bands.slice(1).map((band, i) => centre(band) - centre(bands[i])).sort((a, b) => a - b);
  const typical = gaps[Math.floor(gaps.length / 2)];
  const kept: Band[] = [];
  for (const band of bands) {
    const previous = kept[kept.length - 1];
    if (previous && centre(band) - centre(previous) < Math.max(14, typical * 0.25)) {
      if (band.ink > previous.ink) kept[kept.length - 1] = band;
    } else kept.push(band);
  }
  return kept;
}

function hasRule(gray: Uint8Array, width: number, y: number, x0: number, x1: number): boolean {
  if (x1 - x0 < 6) return true;
  let ink = 0;
  for (let x = x0; x < x1; x++) {
    let dark = false;
    for (let d = -3; d <= 3 && !dark; d++) {
      const yy = Math.round(y) + d;
      if (yy >= 0 && gray[yy * width + x] < INK) dark = true;
    }
    if (dark) ink++;
  }
  return ink >= (x1 - x0) * 0.6;
}

/** Two rules belong to one table when some vertical rule joins them. */
function connected(gray: Uint8Array, width: number, upper: Band, lower: Band): boolean {
  const y0 = upper.last + 1, y1 = lower.first;
  if (y1 <= y0) return true;
  const allowed = Math.floor((y1 - y0) * 0.08);
  for (let x = Math.max(upper.from, lower.from); x <= Math.min(upper.to, lower.to); x++) {
    let misses = 0;
    for (let y = y0; y < y1 && misses <= allowed; y++) if (gray[y * width + x] >= INK) misses++;
    if (misses <= allowed) return true;
  }
  return false;
}

/** Solid dark areas (page margins, filled cells) hide rules from the detector. */
function withoutSolids(source: Uint8Array, width: number, height: number, minimum: number): Uint8Array {
  const gray = new Uint8Array(source);
  const tall = new Uint16Array(gray.length);
  for (let x = 0; x < width; x++) {
    let start = 0;
    for (let y = 0; y <= height; y++) {
      if (y < height && source[y * width + x] < INK) continue;
      for (let yy = start; yy < y; yy++) tall[yy * width + x] = Math.min(65535, y - start);
      start = y + 1;
    }
  }
  for (let y = 0; y < height; y++) {
    let start = 0;
    for (let x = 0; x <= width; x++) {
      if (x < width && source[y * width + x] < INK) continue;
      if (x - start >= minimum)
        for (let xx = start; xx < x; xx++) if (tall[y * width + xx] >= minimum) gray[y * width + xx] = 255;
      start = x + 1;
    }
  }
  return gray;
}

/**
 * Box outlines, accent bars and underlines: ink runs longer than any glyph stroke with
 * blank space on both sides. OCR otherwise reads a boxed course as a picture.
 */
function eraseLongLines(gray: Uint8Array, width: number, height: number, length: number, clearance: number) {
  const erase: Array<[number, number, number, boolean]> = [];
  const blank = (x: number, y: number) => x < 0 || y < 0 || x >= width || y >= height || gray[y * width + x] >= INK;
  for (let y = 0; y < height; y++) {
    let start = -1;
    for (let x = 0; x <= width; x++) {
      const ink = x < width && gray[y * width + x] < INK;
      if (ink && start < 0) start = x;
      if (ink || start < 0) continue;
      if (x - start >= length) {
        let clear = 0;
        for (let xx = start; xx < x; xx++) if (blank(xx, y - clearance) && blank(xx, y + clearance)) clear++;
        if (clear >= (x - start) * 0.8) erase.push([y, start, x, true]);
      }
      start = -1;
    }
  }
  for (let x = 0; x < width; x++) {
    let start = -1;
    for (let y = 0; y <= height; y++) {
      const ink = y < height && gray[y * width + x] < INK;
      if (ink && start < 0) start = y;
      if (ink || start < 0) continue;
      if (y - start >= length) {
        let clear = 0;
        for (let yy = start; yy < y; yy++) if (blank(x - clearance, yy) && blank(x + clearance, yy)) clear++;
        if (clear >= (y - start) * 0.8) erase.push([x, start, y, false]);
      }
      start = -1;
    }
  }
  for (const [line, from, to, horizontal] of erase)
    for (let i = from; i < to; i++) gray[horizontal ? line * width + i : i * width + line] = 255;
}

/** Solid tinted rectangles that differ from the page colour. Coordinates in the prepared image. */
function findBlocks(image: RgbaImage, scale: number): TimetableBlock[] {
  const { width, height, data } = image;
  const step = Math.max(1, Math.round(width / 600));
  const columns = Math.floor(width / step), rows = Math.floor(height / step);
  const colour = (x: number, y: number) => {
    const k = (y * step * width + x * step) * 4;
    return [data[k], data[k + 1], data[k + 2]];
  };
  const counts = new Map<number, number>();
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < columns; x++) {
      const [r, g, b] = colour(x, y);
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  const page = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  const pr = ((page >> 10) & 31) * 8 + 4, pg = ((page >> 5) & 31) * 8 + 4, pb = (page & 31) * 8 + 4;
  const mask = new Uint8Array(columns * rows);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < columns; x++) {
      const [r, g, b] = colour(x, y);
      // Tinted, but not ink: course blocks are pale.
      const light = 0.299 * r + 0.587 * g + 0.114 * b;
      mask[y * columns + x] = Math.max(Math.abs(r - pr), Math.abs(g - pg), Math.abs(b - pb)) > 10 && light > 150 ? 1 : 0;
    }
  const seen = new Uint8Array(mask.length);
  const blocks: TimetableBlock[] = [];
  const minimum = Math.max(6, Math.round(24 / step));
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    const stack = [start];
    seen[start] = 1;
    let x0 = columns, y0 = rows, x1 = 0, y1 = 0, area = 0;
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % columns, y = (i - x) / columns;
      area++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (const n of [i - 1, i + 1, i - columns, i + columns]) {
        if (n < 0 || n >= mask.length || seen[n] || !mask[n]) continue;
        if (Math.abs((n % columns) - x) > 1) continue;
        seen[n] = 1;
        stack.push(n);
      }
    }
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    // Text inside the block is not tinted, so the fill covers most but not all of it.
    if (w < minimum || h < minimum || area < w * h * 0.6 || w > columns * 0.5) continue;
    blocks.push({ x: x0 * step * scale, y: y0 * step * scale, w: w * step * scale, h: h * step * scale });
  }
  return blocks;
}

function findTables(source: Uint8Array, width: number, height: number, scale: number): { tables: TimetableTable[]; rules: { h: Band[]; v: Band[] } } {
  const thickness = Math.max(6, Math.round(6 * Math.max(1, scale)));
  const gray = withoutSolids(source, width, height, thickness + 4);
  const horizontal = rowBands(gray, width, height, thickness);
  // Rules of one table share the same left and right extent.
  const groups: Band[][] = [];
  for (const band of horizontal) {
    const tolerance = width * 0.03;
    const found = groups.find((items) => {
      const last = items[items.length - 1];
      // Merged cells shorten a rule, so share one edge and overlap mostly.
      const overlap = Math.min(last.to, band.to) - Math.max(last.from, band.from);
      const shorter = Math.min(last.to - last.from, band.to - band.from);
      return (Math.abs(last.from - band.from) <= tolerance || Math.abs(last.to - band.to) <= tolerance) &&
        overlap >= shorter * 0.6 && connected(gray, width, last, band);
    });
    if (found) found.push(band);
    else groups.push([band]);
  }
  const tables: TimetableTable[] = [];
  const verticalRules: Band[] = [];
  const horizontalRules: Band[] = [];
  for (const items of groups) {
    const rows = prune(items);
    if (rows.length < 3) continue;
    const left = Math.min(...rows.map((band) => band.from));
    const right = Math.max(...rows.map((band) => band.to));
    // A dark header bar hides its lower rule: its bottom edge, one row above, is the rule.
    const steps = rows.slice(1).map((band, i) => band.first - rows[i].first).sort((a, b) => a - b);
    const rowStep = steps[Math.floor(steps.length / 2)];
    for (let y = Math.round(rows[0].first - rowStep * 0.7); y >= Math.max(0, rows[0].first - rowStep * 1.4); y--) {
      let ink = 0;
      for (let x = left; x <= right; x++) if (source[y * width + x] < INK) ink++;
      if (ink >= (right - left) * 0.9) {
        rows.unshift({ first: y, last: y, from: left, to: right, ink });
        break;
      }
    }
    const top = rows[0].first, bottom = rows[rows.length - 1].last;
    // A real column rule is unbroken through most rows; stacked text is not.
    const columns = prune(columnBands(gray, width, top, bottom, left, right, thickness + 4).filter((band) => {
      let ruled = 0;
      for (let r = 0; r + 1 < rows.length; r++) {
        const y0 = rows[r].last + 1, y1 = rows[r + 1].first;
        let dark = 0;
        for (let y = y0; y < y1; y++) {
          let hit = false;
          for (let x = band.first; x <= band.last && !hit; x++) hit = gray[y * width + x] < INK;
          if (hit) dark++;
        }
        if (y1 <= y0 || dark >= (y1 - y0) * 0.92) ruled++;
      }
      return ruled >= (rows.length - 1) * 0.6;
    }));
    if (columns.length < 2) continue;
    const xs = columns.map(centre);
    const ys = rows.map(centre);
    const step = (xs[xs.length - 1] - xs[0]) / Math.max(1, xs.length - 1);
    // Tables drawn without outer borders still have a first and last column.
    if (xs[0] - left > step * 0.4) xs.unshift(left);
    if (right - xs[xs.length - 1] > step * 0.4) xs.push(right);
    const joined = ys.slice(1, -1).map((y) =>
      xs.slice(0, -1).map((x, c) => !hasRule(gray, width, y, Math.round(x + thickness), Math.round(xs[c + 1] - thickness))));
    tables.push({ xs, ys, joined: [[], ...joined].slice(1) });
    verticalRules.push(...columns);
    horizontalRules.push(...rows);
  }
  return { tables, rules: { h: horizontalRules, v: verticalRules } };
}

/** Scale, clean and analyse a screenshot before OCR. */
export function prepareTimetableImage(image: RgbaImage): PreparedTimetableImage {
  const { width, height } = image;
  let scale = Math.min(3, TARGET_WIDTH / width);
  scale = Math.min(scale, Math.sqrt(MAX_PIXELS / (width * height)));
  scale = Math.max(0.4, scale);
  const resized = resize(toGray(image), width, height, scale);
  const gray = resized.gray;
  const w = resized.width, h = resized.height;
  flattenBackground(gray, w, h, Math.round(6 + 4 * scale));
  const { tables, rules } = findTables(gray, w, h, scale);

  // Erase rules so they are not read as 「|」「[」 or glued to neighbouring text.
  for (const band of rules.h)
    for (let y = Math.max(0, band.first - 1); y <= Math.min(h - 1, band.last + 1); y++)
      for (let x = band.from; x <= band.to; x++) if (gray[y * w + x] < INK) gray[y * w + x] = 255;
  for (const band of rules.v)
    for (let x = Math.max(0, band.first - 1); x <= Math.min(w - 1, band.last + 1); x++)
      for (let y = band.from; y <= band.to; y++) if (gray[y * w + x] < INK) gray[y * w + x] = 255;

  eraseLongLines(gray, w, h, Math.max(60, Math.round(50 * scale)), Math.max(10, Math.round(10 * scale)));

  // Filled cells (grey headers, white text on dark): keep only the contrast with the fill.
  for (const table of tables)
    for (let r = 0; r + 1 < table.ys.length; r++)
      for (let c = 0; c + 1 < table.xs.length; c++) {
        const x0 = Math.round(table.xs[c]) + 3, x1 = Math.round(table.xs[c + 1]) - 3;
        const y0 = Math.round(table.ys[r]) + 3, y1 = Math.round(table.ys[r + 1]) - 3;
        if (x1 <= x0 || y1 <= y0) continue;
        const histogram = new Uint32Array(256);
        let total = 0;
        for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) { histogram[gray[y * w + x]]++; total++; }
        let fill = 0;
        for (let seen = 0; fill < 255 && seen + histogram[fill] < total / 2; fill++) seen += histogram[fill];
        let even = 0;
        for (let v = Math.max(0, fill - 20); v <= Math.min(255, fill + 20); v++) even += histogram[v];
        if (fill >= 200 || even < total * 0.6) continue;
        for (let y = y0; y < y1; y++)
          for (let x = x0; x < x1; x++) {
            const contrast = Math.abs(gray[y * w + x] - fill);
            gray[y * w + x] = contrast < 30 ? 255 : Math.max(0, 255 - Math.round(contrast * 2.2));
          }
      }

  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0, k = 0; i < gray.length; i++, k += 4) {
    // Light fills (coloured course blocks, header shading) become plain white.
    const value = gray[i] >= 205 ? 255 : Math.round(gray[i] * 0.85);
    data[k] = data[k + 1] = data[k + 2] = value;
    data[k + 3] = 255;
  }
  return { width: w, height: h, data, scale, tables, blocks: findBlocks(image, scale) };
}

// ---------------------------------------------------------------------------
// Reading OCR words.

type Word = { x: number; y: number; w: number; h: number; text: string; line: string; confidence: number };

export function readOcrWords(tsv: string): Word[] {
  const words: Word[] = [];
  for (const row of String(tsv ?? '').split(/\r?\n/u)) {
    const columns = row.split('\t');
    if (columns.length < 12 || columns[0] !== '5') continue;
    const [x, y, w, h] = columns.slice(6, 10).map(Number);
    const text = columns.slice(11).join('\t').trim();
    if (!text || ![x, y, w, h].every(Number.isFinite)) continue;
    words.push({ x, y, w, h, text, line: columns.slice(1, 5).join('/'), confidence: Number(columns[10]) });
  }
  return words;
}

const HAN = /\p{Script=Han}/u;

/** Words of one cell → visual lines, top to bottom. */
function cellLines(words: Word[]): string[] {
  const sorted = [...words].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2));
  const lines: Word[][] = [];
  for (const word of sorted) {
    const middle = word.y + word.h / 2;
    const line = lines.find((items) => {
      const first = items[0];
      return Math.abs(first.y + first.h / 2 - middle) <= Math.min(first.h, word.h) * 0.6;
    });
    if (line) line.push(word);
    else lines.push([word]);
  }
  return lines.map((items) => {
    items.sort((a, b) => a.x - b.x);
    let text = '';
    let previous: Word | undefined;
    for (const word of items) {
      const gap = previous ? word.x - (previous.x + previous.w) : 0;
      const glue = previous && (HAN.test(text.slice(-1)) || HAN.test(word.text[0])) && gap < Math.max(word.h, previous.h) * 0.6;
      text += previous && !glue ? ' ' + word.text : word.text;
      previous = word;
    }
    return text.normalize('NFKC').replace(/\s+/gu, ' ').trim();
  }).filter((line) => /[\p{L}\p{N}]/u.test(line));
}

const DAY_CHARS = '一二三四五六日';
const EN_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

function weekdayLabel(text: string): number {
  const clean = text.normalize('NFKC').replace(/[\s()（）]/gu, '').toLowerCase();
  const han = /^(?:星期|週|周|禮拜)?([一二三四五六日天])(?:mon|tue|wed|thu|fri|sat|sun)?[a-z]*$/u.exec(clean);
  if (han) return DAY_CHARS.indexOf(han[1] === '天' ? '日' : han[1]) + 1;
  const en = EN_DAYS.findIndex((day) => clean.startsWith(day));
  return en >= 0 && clean.length <= 9 ? en + 1 : 0;
}

function periodLabel(text: string, profile: PeriodProfileId): number {
  const clean = text.normalize('NFKC').replace(/\s+/gu, '');
  const slots = periodSlots(profile);
  const named = /第(\d{1,2})節/u.exec(clean);
  if (named) return Number(named[1]) <= slots.length ? Number(named[1]) : 0;
  const leading = /^(\d{1,2})(?![\d:：.])/u.exec(clean);
  if (leading && Number(leading[1]) >= 1 && Number(leading[1]) <= slots.length) return Number(leading[1]);
  // A start time, or a range: the end of one period is often minutes before the next one starts.
  const time = /(\d{1,2})[:：.](\d{2})/u.exec(clean);
  if (time) {
    const minutes = Number(time[1]) * 60 + Number(time[2]);
    const index = slots.findIndex((slot) => {
      const [h, m] = slot.start.split(':').map(Number);
      return Math.abs(h * 60 + m - minutes) <= 2;
    });
    return index + 1;
  }
  return 0;
}

const ROOM = /(?:[\p{Script=Han}]{1,4}\s?[A-Z]?\d{2,4}[A-Z]?(?:\s?\([A-Z]{1,3}-?\d{2,4}[A-Z]?\))?|\b[A-Z]{1,3}-?\d{2,4}[A-Z]?\b|[\p{Script=Han}]{1,6}(?:館|堂|場)(?:\(\))?)/u;

type Entry = { title: string; teacher?: string; room?: string };

function cleanTitle(value: string) {
  return value
    .replace(/[_|~`'"‘’“”]/gu, '')
    .replace(/^[^\p{L}\p{N}(（]+/u, '')
    .replace(/[^\p{L}\p{N})）]+$/u, '')
    .replace(/\s*([()（）])\s*/gu, '$1')
    .replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '')
    .trim()
    // 「資訊數學(二」: OCR often drops the closing bracket.
    .replace(/\(([^()]*)$/u, '($1)');
}

/** Cell text → course entries. Several courses in one cell are separated by ==== lines. */
function readCell(lines: string[]): Entry[] {
  const parts: string[][] = [[]];
  for (const line of lines) {
    if (/^[=＝\-—_~]{3,}$/u.test(line.replace(/\s/gu, ''))) parts.push([]);
    else parts[parts.length - 1].push(line);
  }
  const entries: Entry[] = [];
  for (const part of parts) {
    const content = part.filter((line) => !/^(?:午休|休息|空堂)/u.test(line.replace(/[\s—-]/gu, '')));
    if (!content.length) continue;
    const joined = content.reduce((text, line) =>
      text && !(HAN.test(text.slice(-1)) && HAN.test(line[0])) && !/[/／]$/u.test(text) ? `${text} ${line}` : text + line, '');
    if (/[/／]/u.test(joined)) {
      // 校務系統格式：「課名 / 老師 教室」。
      const [rawTitle, ...rest] = joined.split(/\s*[/／]\s*/u);
      let tail = rest.join(' ').trim();
      // Several teachers of one course stacked in a cell: keep the first copy.
      const head = rawTitle.replace(/\s/gu, '').slice(0, 4);
      if (head.length >= 4 && tail.replace(/\s/gu, '').includes(head)) {
        const compactTail = tail.replace(/\s/gu, '');
        tail = compactTail.slice(0, compactTail.indexOf(head));
      }
      let room: string | undefined;
      const roomMatch = /(?:[\p{Script=Han}]{2}|[A-Za-z]{1,4})\d{2,4}(?:\([A-Z]{1,3}\d{2,4}\))?|[\p{Script=Han}]{2,6}(?:館|堂|場)(?:\(\))?/u.exec(tail.replace(/\s/gu, ''));
      const compact = tail.replace(/\s/gu, '');
      let teacher = compact;
      if (roomMatch && roomMatch.index > 0) {
        teacher = compact.slice(0, roomMatch.index);
        room = roomMatch[0];
      } else if (compact.length > 4) {
        teacher = compact.slice(0, 3);
        room = compact.slice(3);
      }
      if (!/^[\p{Script=Han}]{2,4}$/u.test(teacher)) teacher = '';
      const title = cleanTitle(rawTitle);
      if (title) entries.push({ title, ...(teacher ? { teacher } : {}), ...(room ? { room: room.replace(/\(\)$/u, '') } : {}) });
      continue;
    }
    // App 格式：第一行課名，接著課號、教室，課名可能換行。
    let title = '';
    let room: string | undefined;
    let teacher: string | undefined;
    content.forEach((line, index) => {
      const bare = line.replace(/^[^\p{L}\p{N}]+/u, '').trim();
      if (index > 0 && /^\d{3,6}$/u.test(bare)) return;
      // 「📍 主顧217」: an icon read as noise, then a building and room number.
      const pinned = /([\p{Script=Han}]{0,4}[A-Z]{0,3}-?\d{3,4}[A-Z]?(?:\([A-Z]{1,3}-?\d{2,4}\))?)$/u.exec(bare.replace(/\s/gu, ''));
      if (index > 0 && title && pinned && (bare.match(/\p{Script=Han}/gu)?.length ?? 0) <= 4) {
        room ??= pinned[1];
        return;
      }
      const roomMatch = index > 0 ? ROOM.exec(bare) : null;
      if (roomMatch && roomMatch[0].length >= bare.length - 2) {
        room = roomMatch[0].replace(/\s/gu, '').replace(/\(\)$/u, '');
        return;
      }
      if (index > 0 && title && /^[\p{Script=Han}]{2,4}$/u.test(bare) && (room || index === content.length - 1 || /\d/u.test(content[index + 1] ?? '') || ROOM.test(content[index + 1] ?? ''))) {
        teacher ??= bare;
        return;
      }
      // Below a Chinese title, a short line without Chinese is a misread teacher or room.
      if (index > 0 && HAN.test(title) && !HAN.test(bare) && (/\d/u.test(bare) || bare.replace(/\s/gu, '').length <= 6)) {
        if (/\d{2,}/u.test(bare)) room ??= bare.replace(/\s/gu, '');
        return;
      }
      title += title && !(HAN.test(title.slice(-1)) && HAN.test(bare[0])) ? ` ${bare}` : bare;
    });
    title = cleanTitle(title);
    if (title && /\p{L}/u.test(title)) entries.push({ title, ...(teacher ? { teacher } : {}), ...(room ? { room } : {}) });
  }
  return entries;
}

type Meeting = Entry & { day: number; start: number; end: number };

const titleKey = (value: string) => value.normalize('NFKC').replace(/[\s()（）]/gu, '');

function similar(a: string, b: string) {
  const x = titleKey(a), y = titleKey(b);
  if (x === y) return true;
  if (!x || !y) return false;
  const rows = Array.from({ length: x.length + 1 }, (_, i) => i);
  for (let j = 1; j <= y.length; j++) {
    let previous = rows[0];
    rows[0] = j;
    for (let i = 1; i <= x.length; i++) {
      const saved = rows[i];
      rows[i] = Math.min(rows[i] + 1, rows[i - 1] + 1, previous + (x[i - 1] === y[j - 1] ? 0 : 1));
      previous = saved;
    }
  }
  return rows[x.length] <= Math.max(1, Math.floor(Math.max(x.length, y.length) * 0.25));
}

function mergeMeetings(meetings: Meeting[]): Meeting[] {
  const sorted = [...meetings].sort((a, b) => a.day - b.day || a.start - b.start);
  const result: Meeting[] = [];
  for (const meeting of sorted) {
    const same = result.find((item) => item.day === meeting.day && similar(item.title, meeting.title) &&
      meeting.start <= item.end + 1 && meeting.end >= item.start - 1);
    if (same) {
      same.start = Math.min(same.start, meeting.start);
      same.end = Math.max(same.end, meeting.end);
      if (meeting.title.length > same.title.length && titleKey(meeting.title).includes(titleKey(same.title))) same.title = meeting.title;
      same.room ??= meeting.room;
      same.teacher ??= meeting.teacher;
    } else result.push({ ...meeting });
  }
  return result;
}

function cellOf(edges: number[], value: number) {
  for (let i = 0; i + 1 < edges.length; i++) if (value >= edges[i] && value < edges[i + 1]) return i;
  return -1;
}

type Chunk = { x: number; y: number; w: number; h: number; text: string; words: Word[] };

/** Words → short phrases: same visual line, no wide gap between them. */
function phrases(words: Word[], tables: TimetableTable[] = []): Chunk[] {
  // Never join words across a ruled column edge.
  const ruleBetween = (a: Word, b: Word) => tables.some((table) => {
    const y = b.y + b.h / 2;
    if (y < table.ys[0] - b.h || y > table.ys[table.ys.length - 1] + b.h) return false;
    return table.xs.some((x) => x > a.x + a.w / 2 && x < b.x + b.w / 2);
  });
  const lines: Word[][] = [];
  for (const word of [...words].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2))) {
    const middle = word.y + word.h / 2;
    const line = lines.find((items) => {
      const first = items[0];
      return Math.abs(first.y + first.h / 2 - middle) <= Math.max(first.h, word.h) * 0.5;
    });
    if (line) line.push(word);
    else lines.push([word]);
  }
  const chunks: Chunk[] = [];
  for (const line of lines) {
    line.sort((a, b) => a.x - b.x);
    let current: Word[] = [];
    const flush = () => {
      if (!current.length) return;
      const x = Math.min(...current.map((w) => w.x)), y = Math.min(...current.map((w) => w.y));
      const right = Math.max(...current.map((w) => w.x + w.w)), bottom = Math.max(...current.map((w) => w.y + w.h));
      chunks.push({ x, y, w: right - x, h: bottom - y, text: current.map((w) => w.text).join(''), words: current });
      current = [];
    };
    for (const word of line) {
      const previous = current[current.length - 1];
      if (previous && (word.x - (previous.x + previous.w) > Math.max(previous.h, word.h) * 1.2 || ruleBetween(previous, word))) flush();
      current.push(word);
    }
    flush();
  }
  return chunks;
}

type DayColumn = { day: number; left: number; right: number };

/** Weekday columns: a header line naming at least three days, or one day in a ruled header row. */
function findDayColumns(chunks: Chunk[], tables: TimetableTable[]): { columns: DayColumn[]; bottom: number; table?: TimetableTable } | null {
  const named = chunks.map((chunk) => ({ chunk, day: weekdayLabel(chunk.text) })).filter((item) => item.day);
  const rows: Array<typeof named> = [];
  for (const item of named) {
    const middle = item.chunk.y + item.chunk.h / 2;
    const row = rows.find((items) => Math.abs(items[0].chunk.y + items[0].chunk.h / 2 - middle) <= items[0].chunk.h);
    if (row) row.push(item);
    else rows.push([item]);
  }
  for (const row of rows.sort((a, b) => b.length - a.length)) {
    row.sort((a, b) => a.chunk.x - b.chunk.x);
    const days = row.map((item) => item.day);
    if (row.length < 3 || !days.every((day, i) => i === 0 || day > days[i - 1])) continue;
    const centres = row.map((item) => item.chunk.x + item.chunk.w / 2);
    // Columns per day step, so a skipped (unread) weekday still gets its own column.
    const step = (centres[centres.length - 1] - centres[0]) / (days[days.length - 1] - days[0]);
    const columns: DayColumn[] = [];
    for (let day = Math.max(1, days[0] - 7); day <= 7; day++) {
      const centre = centres[0] + (day - days[0]) * step;
      if (centre - step / 2 < -step * 0.1) continue;
      columns.push({ day, left: centre - step / 2, right: centre + step / 2 });
    }
    const bottom = Math.max(...row.map((item) => item.chunk.y + item.chunk.h));
    const table = tables.find((t) => bottom >= t.ys[0] - step && bottom <= t.ys[t.ys.length - 1]);
    if (table) {
      // Prefer the ruled column edges when the header sits on them.
      const snapped = columns.map((column) => {
        const c = cellOf(table.xs, (column.left + column.right) / 2);
        return c >= 0 ? { day: column.day, left: table.xs[c], right: table.xs[c + 1] } : column;
      });
      return { columns: snapped, bottom, table };
    }
    return { columns, bottom };
  }
  // Ruled grid whose header OCR caught only one or two weekdays: count columns from them.
  for (const table of tables) {
    if (table.xs.length < 4) continue;
    for (let r = 0; r + 1 < table.ys.length && r < 3; r++) {
      const hits = named.filter((item) => cellOf(table.ys, item.chunk.y + item.chunk.h / 2) === r)
        .map((item) => ({ c: cellOf(table.xs, item.chunk.x + item.chunk.w / 2), day: item.day }))
        .filter((hit) => hit.c > 0);
      if (!hits.length) continue;
      const offset = hits[0].day - hits[0].c;
      if (!hits.every((hit) => hit.day - hit.c === offset) || offset > 0) continue;
      const columns: DayColumn[] = [];
      for (let c = 1; c + 1 < table.xs.length; c++) {
        const day = c + offset;
        if (day >= 1 && day <= 7) columns.push({ day, left: table.xs[c], right: table.xs[c + 1] });
      }
      if (columns.length >= 5) return { columns, bottom: table.ys[r + 1], table };
    }
  }
  // Header unreadable (light text on a dark bar): a ruled grid of a label column and
  // five to seven day columns is read Monday first. Period labels must still be found.
  for (const table of tables) {
    const count = table.xs.length - 2;
    if (count < 5 || count > 7 || table.ys.length < 5) continue;
    const columns = table.xs.slice(1, -1).map((left, i) => ({ day: i + 1, left, right: table.xs[i + 2] }));
    const top = Math.max(0, table.ys[0] - (table.ys[1] - table.ys[0]) * 1.2);
    return { columns, bottom: top, table };
  }
  return null;
}

type PeriodRow = { period: number; top: number; bottom: number };

function readWeekLayout(words: Word[], tables: TimetableTable[], profile: PeriodProfileId, blocks: TimetableBlock[] = []): Meeting[] | null {
  const chunks = phrases(words);
  const found = findDayColumns(chunks, tables);
  if (!found) return null;
  const { columns, bottom, table } = found;
  const labelEdge = columns[0].left;
  const labels = chunks
    .filter((chunk) => chunk.y >= bottom - 2 && chunk.x + chunk.w / 2 < labelEdge)
    .map((chunk) => ({ chunk, period: periodLabel(chunk.text, profile), middle: chunk.y + chunk.h / 2 }))
    .filter((item) => item.period);

  // Period rows: ruled rows that carry a label, else bands around each label.
  let rows: PeriodRow[] = [];
  if (table) {
    for (let r = 0; r + 1 < table.ys.length; r++) {
      const inside = labels.filter((item) => item.middle >= table.ys[r] && item.middle < table.ys[r + 1]);
      if (!inside.length) continue;
      const counts = new Map<number, number>();
      for (const item of inside) counts.set(item.period, (counts.get(item.period) ?? 0) + 1);
      const period = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
      rows.push({ period, top: table.ys[r], bottom: table.ys[r + 1] });
    }
    // Single-digit labels are often missed: number unlabelled rows from their neighbours.
    const index = (row: PeriodRow) => table.ys.indexOf(row.top);
    const labelled = [...rows];
    const limit = periodSlots(profile).length;
    labelled.forEach((row, i) => {
      const next = labelled[i + 1];
      const from = index(row);
      const to = next ? index(next) : table.ys.length - 1;
      if (next && to - from !== next.period - row.period) return;
      for (let r = from + 1, period = row.period + 1; r < to && period <= limit; r++, period++)
        rows.push({ period, top: table.ys[r], bottom: table.ys[r + 1] });
    });
  }
  if (rows.length < 2) {
    const centres = new Map<number, number[]>();
    for (const item of labels) centres.set(item.period, [...(centres.get(item.period) ?? []), item.middle]);
    const anchors = [...centres].map(([period, ys]) => ({ period, y: ys.reduce((a, b) => a + b, 0) / ys.length }))
      .sort((a, b) => a.y - b.y)
      .filter((anchor, i, list) => i === 0 || anchor.period > list[i - 1].period);
    if (anchors.length < 2) return null;
    const gaps = anchors.slice(1).map((anchor, i) => (anchor.y - anchors[i].y) / (anchor.period - anchors[i].period)).sort((a, b) => a - b);
    const half = gaps[Math.floor(gaps.length / 2)] / 2;
    rows = anchors.map((anchor) => ({ period: anchor.period, top: anchor.y - half, bottom: anchor.y + half }));
  }
  else {
    // Labels past the ruled area (a grid that stops before the last periods).
    const heights = rows.map((row) => row.bottom - row.top).sort((a, b) => a - b);
    const half = heights[Math.floor(heights.length / 2)] / 2;
    for (const item of labels)
      if (!rows.some((row) => row.period === item.period || (item.middle >= row.top && item.middle < row.bottom)))
        rows.push({ period: item.period, top: item.middle - half, bottom: item.middle + half });
  }
  rows.sort((a, b) => a.top - b.top);
  const rowAt = (y: number) => rows.findIndex((row) => y >= row.top && y < row.bottom);

  const groups = new Map<string, { day: number; start: number; end: number; words: Word[] }>();
  for (const word of words) {
    const x = word.x + word.w / 2, y = word.y + word.h / 2;
    if (y < bottom || x < labelEdge) continue;
    const column = columns.find((item) => x >= item.left && x < item.right);
    if (!column) continue;
    let periods: number[] = [];
    if (table && x >= table.xs[0] && x <= table.xs[table.xs.length - 1] && y >= table.ys[0] && y <= table.ys[table.ys.length - 1]) {
      // A merged cell covers every ruled row whose lower rule is missing.
      const c = cellOf(table.xs, x);
      let first = cellOf(table.ys, y), last = first;
      while (first > 0 && table.joined[first - 1]?.[c]) first--;
      while (last + 2 < table.ys.length && table.joined[last]?.[c]) last++;
      const top = table.ys[first], end = table.ys[last + 1];
      periods = rows.filter((row) => row.top >= top - 2 && row.bottom <= end + 2).map((row) => row.period);
    } else {
      // A tinted block covers every period whose middle lies inside it.
      const block = blocks.find((item) => x >= item.x && x <= item.x + item.w && y >= item.y && y <= item.y + item.h);
      if (block) periods = rows.filter((row) => {
        const middle = (row.top + row.bottom) / 2;
        return middle >= block.y && middle <= block.y + block.h;
      }).map((row) => row.period);
      if (!periods.length) {
        const index = rowAt(y);
        if (index >= 0) periods = [rows[index].period];
      }
    }
    if (!periods.length) continue;
    const start = Math.min(...periods), end = Math.max(...periods);
    const key = `${column.day}|${start}|${end}`;
    const group = groups.get(key) ?? { day: column.day, start, end, words: [] };
    group.words.push(word);
    groups.set(key, group);
  }
  const meetings: Meeting[] = [];
  for (const group of groups.values())
    for (const entry of readCell(cellLines(group.words)))
      meetings.push({ ...entry, day: group.day, start: group.start, end: group.end });
  const merged = mergeMeetings(meetings);
  // Same course listed by several teachers in one cell counts once.
  return merged.filter((item, index) => merged.findIndex((other) =>
    other.day === item.day && other.start === item.start && other.end === item.end && similar(other.title, item.title)) === index);
}

const LIST_COLUMNS: Array<[keyof Entry | 'time', RegExp]> = [
  ['title', /科目|課程名稱|課名|課程|course\s*title/iu],
  ['time', /上課時間|時間|節次|class\s*time/iu],
  ['room', /教室|地點|place|room/iu],
  ['teacher', /授課教師|教師|老師|instructor|teacher/iu],
];

/** 「二(Tue) 3, 4:PH303」「(二)3-4 主顧205」→ meetings. */
export function readMeetingText(value: string): Array<{ day: number; start: number; end: number; room?: string }> {
  const text = value.normalize('NFKC');
  // 「二(Tue)」: the English day decides when OCR misreads the Chinese one (三 → =).
  const marks = [...text.matchAll(/(?:(?:星期|週|周)?[一二三四五六日=]?\s*\(\s*(mon|tue|wed|thu|fri|sat|sun)[a-z]*\s*\))|(?:星期|週|周)?([一二三四五六日])\)?/giu)];
  const result: Array<{ day: number; start: number; end: number; room?: string }> = [];
  marks.forEach((mark, index) => {
    const rest = text.slice((mark.index ?? 0) + mark[0].length, index + 1 < marks.length ? marks[index + 1].index : text.length);
    const [timePart, ...roomParts] = rest.split(/[:：]/u);
    const numbers = [...timePart.matchAll(/\d{1,2}/gu)].map(Number);
    let start = 0, end = 0;
    const range = /(\d{1,2})\s*[-–~～至到]\s*(\d{1,2})/u.exec(timePart);
    if (range) { start = Number(range[1]); end = Number(range[2]); }
    else if (numbers.length) { start = Math.min(...numbers); end = Math.max(...numbers); }
    if (!start) return;
    const room = (roomParts.join(':') || timePart.replace(/[\d,，\s\-–~～至到節第]+/gu, ' ')).trim();
    const day = mark[1] ? EN_DAYS.indexOf(mark[1].toLowerCase()) + 1 : DAY_CHARS.indexOf(mark[2]) + 1;
    result.push({ day, start, end, ...(room && /[\p{L}\d]{2}/u.test(room) ? { room: room.replace(/\s/gu, '') } : {}) });
  });
  return result;
}

function readCourseList(cells: string[][][]): { meetings: Meeting[]; undated: Entry[] } | null {
  for (let r = 0; r < cells.length; r++) {
    const roles = new Map<string, number>();
    cells[r].forEach((lines, c) => {
      const label = lines.join(' ');
      for (const [role, pattern] of LIST_COLUMNS) if (!roles.has(role) && pattern.test(label)) { roles.set(role, c); break; }
    });
    if (!roles.has('title') || !roles.has('time')) continue;
    const meetings: Meeting[] = [];
    const undated: Entry[] = [];
    for (const row of cells.slice(r + 1)) {
      const titleLines = row[roles.get('title')!] ?? [];
      // Bilingual cells: keep the Chinese lines, drop the English translation.
      const hanLines = titleLines.filter((line) => HAN.test(line));
      const title = cleanTitle((hanLines.length ? hanLines : titleLines).join(''));
      if (!title) continue;
      const teacherLines = roles.has('teacher') ? row[roles.get('teacher')!] : [];
      const teacher = teacherLines.join('').includes('@') ? undefined : cleanTitle(teacherLines.join('')) || undefined;
      const roomText = roles.has('room') && roles.get('room') !== roles.get('time') ? row[roles.get('room')!].join('') : '';
      const found = readMeetingText(row[roles.get('time')!].join(' '));
      if (!found.length) undated.push({ title, ...(teacher ? { teacher } : {}) });
      for (const meeting of found)
        meetings.push({ title, ...(teacher ? { teacher } : {}), ...meeting, ...(roomText ? { room: roomText } : {}) });
    }
    return meetings.length ? { meetings, undated } : null;
  }
  return null;
}

/** A course list (選課結果): rows anchored on course codes or meeting times, columns on the header. */
function readListLayout(words: Word[], tables: TimetableTable[]): { meetings: Meeting[]; undated: Entry[] } | null {
  const chunks = phrases(words, tables);
  const titleHead = chunks.find((chunk) => /科\s*目|課程名稱|課\s*名|course\s*title/iu.test(chunk.text));
  const timeHead = chunks.find((chunk) => /上課時間|時間地點|class\s*time/iu.test(chunk.text));
  if (!titleHead || !timeHead) return null;
  const roomHead = chunks.find((chunk) => /^(?:教室|上課地點|地點|room|place)$/iu.test(chunk.text));
  const teacherHead = chunks.find((chunk) => /^(?:授課教師|任課教師|教師|老師|instructor|teacher)$/iu.test(chunk.text));
  const unit = Math.max(titleHead.h, timeHead.h);
  const headTop = Math.min(titleHead.y, timeHead.y) - unit * 0.5;
  const headBottom = Math.max(titleHead.y + titleHead.h, timeHead.y + timeHead.h) + unit * 0.5;
  const heads = chunks.filter((chunk) => chunk.y + chunk.h / 2 >= headTop && chunk.y + chunk.h / 2 <= headBottom);
  const centre = (chunk: Chunk) => chunk.x + chunk.w / 2;
  // Header cells → column ranges; a cell's text starts inside its column even when left-aligned.
  type Role = 'title' | 'time' | 'room' | 'teacher' | 'other';
  const ranges: Array<{ left: number; right: number; role: Role }> = [];
  for (const head of [...heads].sort((a, b) => a.x - b.x)) {
    const last = ranges[ranges.length - 1];
    if (last && head.x < last.right) last.right = Math.max(last.right, head.x + head.w);
    else ranges.push({ left: head.x, right: head.x + head.w, role: 'other' });
  }
  const covers = (range: { left: number; right: number }, chunk: Chunk) => range.left < chunk.x + chunk.w && chunk.x < range.right;
  for (const range of ranges) {
    if (covers(range, titleHead)) range.role = 'title';
    else if (covers(range, timeHead)) range.role = 'time';
    else if (roomHead && covers(range, roomHead)) range.role = 'room';
    else if (teacherHead && covers(range, teacherHead)) range.role = 'teacher';
  }
  // Ruled columns, when found, are the true cell edges.
  const ruled = tables.find((table) => table.xs.length - 1 >= ranges.length - 1 &&
    ranges.every((range) => cellOf(table.xs, (range.left + range.right) / 2) >= 0));
  const cellRoles = ruled?.xs.slice(0, -1).map((left, c) => {
    const inside = ranges.filter((range) => cellOf(ruled.xs, (range.left + range.right) / 2) === c);
    return inside.find((range) => range.role !== 'other')?.role ?? 'other';
  });
  const role = (chunk: Chunk): Role => {
    const x = chunk.x + Math.min(chunk.w, chunk.h) / 2;
    if (chunk.text.includes('@')) return 'other';
    if (ruled && cellRoles) {
      const c = cellOf(ruled.xs, x);
      if (c >= 0) return cellRoles[c];
    }
    for (let i = 0; i < ranges.length; i++) {
      const edge = i + 1 < ranges.length ? (ranges[i].right + ranges[i + 1].left) / 2 : Infinity;
      if (x < edge) return ranges[i].role;
    }
    return 'other';
  };
  const below = chunks.filter((chunk) => chunk.y + chunk.h / 2 > headBottom);
  const titleLeft = ranges.find((range) => range.role === 'title')?.left ?? titleHead.x;
  const codes = below.filter((chunk) => /^[A-Z]{0,3}\d{4,6}[A-Z]?$/u.test(chunk.text) && centre(chunk) < titleLeft);
  const times = below.filter((chunk) => role(chunk) === 'time' && readMeetingText(chunk.text).length);
  const anchors = (codes.length >= 2 ? codes : times).map((chunk) => chunk.y + chunk.h / 2).sort((a, b) => a - b);
  if (!anchors.length) return null;
  const spacing = anchors.length > 1 ? (anchors[anchors.length - 1] - anchors[0]) / (anchors.length - 1) : unit * 4;
  const meetings: Meeting[] = [];
  const undated: Entry[] = [];
  anchors.forEach((anchor, i) => {
    const top = i ? (anchors[i - 1] + anchor) / 2 : anchor - spacing / 2;
    const bottom = i + 1 < anchors.length ? (anchor + anchors[i + 1]) / 2 : anchor + spacing * 0.8;
    const inside = below.filter((chunk) => chunk.y + chunk.h / 2 >= top && chunk.y + chunk.h / 2 < bottom);
    const titleWords = inside.filter((chunk) => role(chunk) === 'title').flatMap((chunk) => chunk.words);
    // Bilingual cells: keep the Chinese lines, drop the English translation.
    const lines = cellLines(titleWords).filter((line) => HAN.test(line));
    const title = cleanTitle(lines.join(''));
    if (!title) return;
    const timeText = inside.filter((chunk) => role(chunk) === 'time').sort((a, b) => a.y - b.y || a.x - b.x).map((chunk) => chunk.text).join(' ');
    const found = readMeetingText(timeText);
    const cell = (wanted: Role) => inside.filter((chunk) => role(chunk) === wanted).map((chunk) => chunk.text).join('').replace(/\s/gu, '');
    const teacher = /^[\p{Script=Han}]{2,4}$/u.test(cell('teacher')) ? cell('teacher') : undefined;
    // Room column header unread: a cell that looks like a room (主顧205, 體育館) still counts.
    const room = cell('room') || inside.filter((chunk) => role(chunk) === 'other')
      .map((chunk) => chunk.text.replace(/\s/gu, ''))
      .find((text) => /^[\p{Script=Han}]{1,3}\d{2,4}[A-Z]?$|^[\p{Script=Han}]{1,4}(?:館|場)$/u.test(text)) || undefined;
    const extra = { ...(teacher ? { teacher } : {}) };
    if (!found.length) undated.push({ title, ...extra });
    for (const meeting of found) meetings.push({ title, ...extra, ...meeting, ...(room ? { room } : {}) });
  });
  return meetings.length ? { meetings, undated } : null;
}

/**
 * Read OCR words against the tables found in the prepared image.
 * Returns tab-separated rows the personal import parser understands, or null.
 */
export function readTimetableOcr(
  tsv: string,
  prepared: Pick<PreparedTimetableImage, 'tables' | 'blocks'>,
  profile: PeriodProfileId = 'pu',
): string | null {
  // Words Tesseract has no confidence in are noise (rules, icons, shading), unless they are Chinese.
  const read = readOcrWords(tsv).filter((word) => word.confidence >= 15 || (word.confidence >= 0 && HAN.test(word.text)));
  // Specks far smaller than the text (box corners, icons) are not words.
  const heights = read.map((word) => word.h).sort((a, b) => a - b);
  const typical = heights[Math.floor(heights.length / 2)] ?? 0;
  const words = read.filter((word) => word.h >= typical * 0.5 || word.w >= typical || /^[/／]$/u.test(word.text));
  if (!words.length) return null;
  const meetings: Meeting[] = [];
  const undated: Entry[] = [];
  const week = readWeekLayout(words, prepared.tables, profile, prepared.blocks);
  const list = week?.length ? null : readListLayout(words, prepared.tables);
  if (week?.length) meetings.push(...week);
  else if (list) { meetings.push(...list.meetings); undated.push(...list.undated); }
  else
    for (const table of prepared.tables) {
      const rows = table.ys.length - 1, columns = table.xs.length - 1;
      const buckets: Word[][][] = Array.from({ length: rows }, () => Array.from({ length: columns }, () => []));
      for (const word of words) {
        const r = cellOf(table.ys, word.y + word.h / 2), c = cellOf(table.xs, word.x + word.w / 2);
        if (r >= 0 && c >= 0) buckets[r][c].push(word);
      }
      const list = readCourseList(buckets.map((row) => row.map(cellLines)));
      if (list) { meetings.push(...list.meetings); undated.push(...list.undated); }
    }
  if (!meetings.length) return null;
  const clean = (value?: string) => (value ?? '').replace(/\t/gu, ' ');
  return [
    TIMETABLE_IMAGE_HEADER,
    ...meetings.map((m) => [clean(m.title), '星期' + DAY_CHARS[m.day - 1], m.start, m.end, clean(m.teacher), clean(m.room)].join('\t')),
    ...undated.map((m) => [clean(m.title), '', '', '', clean(m.teacher), ''].join('\t')),
  ].join('\n');
}

/** How believable a reading is: course titles that are mostly Chinese count for, garbled ones against. */
export function timetableReadingScore(text: string | null): number {
  if (!text) return -1;
  let score = 0;
  for (const line of text.split('\n').slice(1)) {
    const [title = '', day] = line.split('\t');
    if (!day) continue;
    const letters = [...title.replace(/[\s()（）\d]/gu, '')];
    const han = letters.filter((char) => HAN.test(char)).length;
    score += han >= 2 && han >= letters.length * 0.8 ? 1 : -1;
  }
  return score;
}
