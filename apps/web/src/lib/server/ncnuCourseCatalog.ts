import { readImportDelimitedRecords } from '@campus/shared/src/imports/aiDelimitedText';
import { resolvePublicCourseOperation } from '@campus/shared/src/publicCourseOperations';
import type { PublicCatalogCourse } from '@campus/shared/src/publicCourseCatalog';
import { boundedBytes } from '../nuni/server';
import { createPublicCourseCatalogSearch, normalizeCatalogSearchText } from './publicCourseCatalogSearch';

// The public guest list links to a complete current-semester CSV export, without a session.
const operation = resolvePublicCourseOperation('ncnu')!;
const MAX_BYTES = 2 * 1024 * 1024;
const columns: Record<Exclude<keyof PublicCatalogCourse, 'meetings'>, string> = {
  code: '課號', section: '班別', title: '中文課名', department: '開課系所', teacher: '開課教師',
  time: '時間', room: '地點', semester: '學期', credits: '學分數',
};

function parseCatalog(csv: string): PublicCatalogCourse[] {
  const records = readImportDelimitedRecords(csv, ',');
  const header = records?.[0]?.cells;
  if (!records || !header || new Set(header).size !== header.length) throw new Error('Invalid course catalog');
  const keys = Object.keys(columns) as (keyof typeof columns)[];
  const indices = keys.map(key => header.indexOf(columns[key]));
  if (indices.includes(-1)) throw new Error('Unrecognized course catalog columns');

  return records.slice(1).map(({ cells }) => {
    if (cells.length !== header.length) throw new Error('Incomplete course row');
    const row = {} as PublicCatalogCourse;
    keys.forEach((key, i) => { row[key] = cells[indices[i]].trim(); });
    if (!row.code || !row.title || !row.semester) throw new Error('Missing course identity');
    return row;
  });
}

async function loadCourses() {
  const response = await fetch(operation.upstreamUrl, {
    headers: { Accept: 'text/csv' },
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  });
  try {
    if (!response.ok || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'text/csv') {
      throw new Error('Course catalog unavailable');
    }
    const bytes = await boundedBytes(response, MAX_BYTES);
    return { rows: parseCatalog(new TextDecoder('utf-8', { fatal: true }).decode(bytes)), fetchedAt: new Date().toISOString() };
  } finally {
    // Release unconsumed bodies as well (e.g. wrong MIME type or declared size).
    if (!response.bodyUsed) await response.body?.cancel();
  }
}

export const searchNcnuCourseCatalog = createPublicCourseCatalogSearch({
  schoolId: 'ncnu', sourceUrl: operation.sourceUrl, load: loadCourses,
  course: row => row,
  searchText: row => normalizeCatalogSearchText([row.code, row.title, row.department, row.teacher, row.room].join(' ')),
});
