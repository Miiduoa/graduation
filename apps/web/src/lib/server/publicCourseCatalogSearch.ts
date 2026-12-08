import {
  evaluatePublicCourseFilters,
  hasPublicCourseFilters,
  parsePublicCourseFilters,
  type PublicCourseFilters,
} from '@campus/shared/src/publicCourseFilters';
import type { PublicCatalogCourse, PublicCourseCatalogResponse } from '@campus/shared/src/publicCourseCatalog';

type CatalogSnapshot<Row> = { rows: Row[]; fetchedAt: string };
type CatalogSearchOptions<Row> = Pick<PublicCourseCatalogResponse, 'schoolId' | 'sourceUrl'> & {
  load: () => Promise<CatalogSnapshot<Row>>;
  course: (row: Row) => PublicCatalogCourse;
  searchText: (row: Row) => string;
};
const MATCH_LIMIT = 50;

export function normalizeCatalogSearchText(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/臺/g, '台');
}

/** Each provider owns one snapshot, including its in-flight read and failure backoff. */
export function createPublicCourseCatalogSearch<Row>({
  schoolId, sourceUrl, load, course, searchText,
}: CatalogSearchOptions<Row>) {
  let snapshot: { rows: Promise<CatalogSnapshot<Row>>; expires: number } | undefined;

  return async (query: string, requestedFilters?: PublicCourseFilters): Promise<PublicCourseCatalogResponse> => {
    const filters = parsePublicCourseFilters(requestedFilters === undefined ? {} : requestedFilters);
    if (!filters) throw new Error('Invalid course filters');
    const filtered = hasPublicCourseFilters(filters);
    if (!snapshot || Date.now() >= snapshot.expires) {
      const next = { rows: load(), expires: Date.now() + 15 * 60_000 };
      snapshot = next;
      // A late failure belongs to this read, not a newer snapshot that replaced it.
      next.rows.catch(() => { next.expires = Date.now() + 15_000; });
    }
    const terms = normalizeCatalogSearchText(query).trim().split(/\s+/).filter(Boolean);
    const { rows, fetchedAt } = await snapshot.rows;
    let unresolvedCount = 0;
    const matches = rows.filter(row => {
      const text = searchText(row);
      if (!terms.every(term => text.includes(term))) return false;
      const match = evaluatePublicCourseFilters(course(row), schoolId, filters);
      if (match === 'unresolved') unresolvedCount += 1;
      return match === 'match';
    });
    return {
      schoolId, sourceUrl, fetchedAt,
      courses: matches.slice(0, MATCH_LIMIT).map(course),
      truncated: matches.length > MATCH_LIMIT,
      ...(filtered ? { filters, unresolvedCount } : {}),
    };
  };
}
