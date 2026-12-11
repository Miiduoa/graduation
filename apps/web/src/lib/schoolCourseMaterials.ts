import { materialSearchScore } from './courseMaterials';
import { schoolCourseHref } from './schoolCourseRoutes';
import type { TronClassSnapshot } from './tronClassIntegrationTypes';

export type SchoolMaterialHit = {
  key: string;
  title: string;
  courseTitle: string;
  fileNames: string[];
  href: string;
};

/** Search the already verified view. These display rows never enter nuni's material APIs. */
export function searchSchoolCourseMaterials(query: string, snapshot: TronClassSnapshot | null) {
  const courses = new Map(snapshot?.courses.map(course => [course.id, course]) ?? []);
  const rows = new Map<string, { item: SchoolMaterialHit; score: number }>();
  let incomplete = !snapshot || snapshot.partial || snapshot.errors.length > 0 ||
    [...courses.values()].some(course => course.courseRole !== 'student' && course.courseRole !== 'teacher');
  const term = query.trim().slice(0, 120);
  if (query.trim().length > term.length) incomplete = true;
  for (const material of snapshot?.materials ?? []) {
    const course = material.courseId === null ? null : courses.get(material.courseId);
    const id = typeof material.id === 'number'
      ? Number.isSafeInteger(material.id) && material.id > 0 ? String(material.id) : ''
      : material.id.trim();
    if (!course || !Number.isSafeInteger(course.id) || course.id <= 0 ||
      (course.courseRole !== 'student' && course.courseRole !== 'teacher') ||
      !id || id.length > 160 || !material.title.trim()) {
      incomplete = true;
      continue;
    }
    const fileNames = material.files.map(file => file.name.trim()).filter(Boolean);
    const fileText = fileNames.join('\n');
    if (fileText.length > 8_000) incomplete = true;
    const score = term ? materialSearchScore(term, {
      title: material.title,
      courseTitle: course.name,
      unitTitle: null,
      body: fileText.slice(0, 8_000),
    }) : 0;
    if (score <= 0) continue;
    const key = `school:pu:${course.id}:${id}`;
    rows.set(key, { score, item: {
      key,
      title: material.title,
      courseTitle: course.name,
      fileNames,
      href: schoolCourseHref(course.id, { tab: 'materials' }),
    } });
  }
  const matches = [...rows.values()].sort((a, b) => b.score - a.score ||
    a.item.courseTitle.localeCompare(b.item.courseTitle, 'zh-TW') ||
    a.item.title.localeCompare(b.item.title, 'zh-TW'));
  return { items: matches.slice(0, 24).map(row => row.item), total: matches.length, incomplete };
}
