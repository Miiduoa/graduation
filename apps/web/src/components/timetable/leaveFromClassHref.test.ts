import { expect, it } from 'vitest';
import { leaveFromClassHref } from './leaveFromClassHref';

function parse(href: string) {
  const url = new URL(href, 'http://localhost');
  return { path: url.pathname, params: url.searchParams };
}

it('builds a prefilled leave link with every recognised field', () => {
  const { path, params } = parse(
    leaveFromClassHref({ courseId: 'c1', courseName: '資料庫', courseCode: 'CS101', date: '2026-12-18' }),
  );
  expect(path).toBe('/leave');
  expect(params.get('course')).toBe('c1');
  expect(params.get('name')).toBe('資料庫');
  expect(params.get('code')).toBe('CS101');
  expect(params.get('date')).toBe('2026-12-18');
});

it('keeps the course key empty when there is no course id', () => {
  const href = leaveFromClassHref({ courseId: null, courseName: '資料庫' });
  const { params } = parse(href);
  expect(href.startsWith('/leave?course=&name=')).toBe(true);
  expect(params.get('course')).toBe('');
  expect(params.get('name')).toBe('資料庫');
  expect(params.has('date')).toBe(false);
});

it('encodes reserved characters so values round-trip', () => {
  const { params } = parse(
    leaveFromClassHref({ courseId: 'a&b=c#d', courseName: '微積分 & 線代=1#2', courseCode: 'X Y/Z' }),
  );
  expect(params.get('course')).toBe('a&b=c#d');
  expect(params.get('name')).toBe('微積分 & 線代=1#2');
  expect(params.get('code')).toBe('X Y/Z');
});

it('truncates long values', () => {
  const { params } = parse(
    leaveFromClassHref({
      courseId: 'i'.repeat(300),
      courseName: 'n'.repeat(300),
      courseCode: 'c'.repeat(300),
    }),
  );
  expect(params.get('name')).toHaveLength(120);
  expect(params.get('code')).toHaveLength(40);
  expect(params.get('course')).toHaveLength(120);
});

it.each(['2026-13-01', '2026-02-30', '2026-2-3', '12/18', '', 'tomorrow', '2026-12-18T00:00'])(
  'omits the invalid date %j',
  (date) => {
    const { params } = parse(leaveFromClassHref({ courseId: 'c1', courseName: '資料庫', date }));
    expect(params.has('date')).toBe(false);
  },
);

it('omits a missing date', () => {
  expect(parse(leaveFromClassHref({ courseId: 'c1', courseName: '資料庫', date: undefined })).params.has('date')).toBe(false);
});

it('falls back to the plain leave page when nothing identifies a course', () => {
  expect(leaveFromClassHref({ courseId: null, courseName: '', courseCode: '  ' })).toBe('/leave');
  expect(leaveFromClassHref({ courseName: '   ', date: '2026-12-18' })).toBe('/leave');
});
