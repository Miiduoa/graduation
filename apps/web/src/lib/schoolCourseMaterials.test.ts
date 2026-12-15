import { expect, it } from 'vitest';
import type { TronClassSnapshot } from './tronClassIntegrationTypes';
import { searchSchoolCourseMaterials } from './schoolCourseMaterials';

function snapshot(): TronClassSnapshot {
  return {
    revision: 'a'.repeat(32), fetchedAt: '2026-12-11T00:00:00.000Z', partial: false, errors: [], homework: [], announcements: [],
    courses: [{ id: 12, name: '資料庫系統', code: 'DB', teachers: [], status: 'ongoing', courseRole: 'student', semester: '115-1', href: '' }],
    materials: [{ id: 51, courseId: 12, courseName: '過期課名', title: '關聯與主鍵', type: 'file', href: 'https://untrusted.invalid/private',
      files: [{ name: '第三週講義.pdf', allowDownload: false, downloadHref: 'https://untrusted.invalid/token' }] }],
  };
}

it.each(['主鍵', '第三週', '資料庫', '關連'])('searches school titles, filenames and confirmed course names using the shared search rules (%s)', query => {
  const result = searchSchoolCourseMaterials(query, snapshot());
  expect(result.items).toEqual([{ key: 'school:pu:12:51', title: '關聯與主鍵', courseTitle: '資料庫系統',
    fileNames: ['第三週講義.pdf'], href: '/classroom/school/12?campus=pu&tab=materials' }]);
  expect(result.incomplete).toBe(false);
  expect(JSON.stringify(result)).not.toContain('untrusted.invalid');
  expect(JSON.stringify(result)).not.toContain('downloadHref');
});

it('does not invent results from empty queries or data outside the verified course list', () => {
  const data = snapshot();
  expect(searchSchoolCourseMaterials('', data).items).toEqual([]);
  data.materials[0].courseId = 999;
  expect(searchSchoolCourseMaterials('主鍵', data)).toMatchObject({ items: [], total: 0, incomplete: true });
  expect(searchSchoolCourseMaterials('主鍵', null)).toMatchObject({ items: [], incomplete: true });
});

it.each(['unknown', undefined] as const)('retains uncertainty for courses without a verified role (%s)', courseRole => {
  const data = snapshot();
  data.courses[0].courseRole = courseRole;
  expect(searchSchoolCourseMaterials('主鍵', data)).toMatchObject({ items: [], incomplete: true });
  data.materials = [];
  expect(searchSchoolCourseMaterials('主鍵', data).incomplete).toBe(true);
});

it('deduplicates exact source IDs without merging materials from different courses', () => {
  const data = snapshot();
  data.courses.push({ ...data.courses[0], id: 13, name: '資料庫實務' });
  data.materials.push({ ...data.materials[0] }, { ...data.materials[0], courseId: 13 });
  const result = searchSchoolCourseMaterials('主鍵', data);
  expect(result.total).toBe(2);
  expect(new Set(result.items.map(item => item.key)).size).toBe(2);
});

it('keeps a later course searchable when the overview snapshot is complete', () => {
  const data = snapshot();
  data.courses = Array.from({ length: 41 }, (_, index) => ({
    ...data.courses[0], id: 12 + index, name: `課程${index + 1}`,
  }));
  data.materials = [{ ...data.materials[0], id: 99, courseId: 52, courseName: '過期課名' }];
  const result = searchSchoolCourseMaterials('主鍵', data);
  expect(result.incomplete).toBe(false);
  expect(result.items).toEqual([expect.objectContaining({ courseTitle: '課程41', title: '關聯與主鍵' })]);
});

it('bounds visible hits and preserves the matching count and partial-source state', () => {
  const data = snapshot();
  data.partial = true;
  data.materials = Array.from({ length: 30 }, (_, index) => ({ ...data.materials[0], id: index + 1 }));
  expect(searchSchoolCourseMaterials('主鍵', data)).toMatchObject({ total: 30, incomplete: true });
  expect(searchSchoolCourseMaterials('主鍵', data).items).toHaveLength(24);
});

it('does not claim a complete search when an attachment filename falls outside the text budget', () => {
  const data = snapshot();
  data.materials[0].files = [
    { name: 'x'.repeat(8_001), allowDownload: false, downloadHref: null },
    { name: 'zzzzzzzzzz.pdf', allowDownload: false, downloadHref: null },
  ];
  expect(searchSchoolCourseMaterials('zzzzzzzzzz', data)).toMatchObject({ items: [], total: 0, incomplete: true });
});
