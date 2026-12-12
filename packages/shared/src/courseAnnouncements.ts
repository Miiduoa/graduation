/**
 * Course announcements adapter (g03 · M72). Only TronClass courses carry announcements today;
 * nuni workspaces and school-account course spaces have no announcement model, so they
 * report `unavailable` and the screen says 「尚無課程公告」 — never invented rows.
 */

export type CourseAnnouncement = {
  id: string;
  courseId: string;
  title: string;
  body: string;
  publishedAt: string | null;
  author?: string;
};

export type CourseAnnouncementSource =
  | { kind: 'tronclass'; courseId: string | number; announcements: readonly TronClassAnnouncementRow[]; partial?: boolean }
  | { kind: 'nuni' | 'school'; courseId: string };

export type TronClassAnnouncementRow = {
  id: string | number;
  courseId: string | number;
  title: string;
  content?: string | null;
  publishedAt?: string | null;
  author?: string | null;
};

export type CourseAnnouncementsResult =
  | { status: 'ready'; items: CourseAnnouncement[] }
  | { status: 'partial'; items: CourseAnnouncement[] }
  | { status: 'unavailable' };

export function courseAnnouncements(source: CourseAnnouncementSource): CourseAnnouncementsResult {
  if (source.kind !== 'tronclass') return { status: 'unavailable' };
  const courseId = String(source.courseId);
  const items = source.announcements
    .filter((row) => String(row.courseId) === courseId && row.title?.trim())
    .map((row) => ({
      id: String(row.id),
      courseId,
      title: row.title.trim(),
      body: (row.content ?? '').trim(),
      publishedAt: row.publishedAt ?? null,
      ...(row.author?.trim() ? { author: row.author.trim() } : {}),
    }))
    .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''));
  return source.partial ? { status: 'partial', items } : { status: 'ready', items };
}
