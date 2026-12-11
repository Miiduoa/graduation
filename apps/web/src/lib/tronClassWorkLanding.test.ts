import { expect, it } from 'vitest';
import { buildTronClassWorkHref, parseTronClassWorkLanding } from './tronClassWorkLanding';

const target = { campus: 'pu' as const, courseId: 12, homeworkId: 51, revision: 'a'.repeat(32) };
const query = () => new URLSearchParams({ campus: target.campus, courseId: '12', homeworkId: '51', revision: target.revision });

it('round-trips the source-bound internal destination without private titles or action authority', () => {
  const href = buildTronClassWorkHref(target)!;
  expect(href).toBe(`/tronclass?${query()}`);
  expect(parseTronClassWorkLanding(new URL(href, 'https://nuni.tw').searchParams)).toEqual(target);
  expect(href).not.toContain('workspaceId');
  expect(buildTronClassWorkHref({ ...target, campus: undefined })).toBe(href);
});

it.each(['campus', 'courseId', 'homeworkId', 'revision'])('rejects missing or duplicate %s', name => {
  const missing = query(); missing.delete(name);
  expect(parseTronClassWorkLanding(missing)).toBeNull();
  const duplicate = query(); duplicate.append(name, duplicate.get(name)!);
  expect(parseTronClassWorkLanding(duplicate)).toBeNull();
});

it.each([
  ['campus', 'ntu'], ['courseId', '0012'], ['courseId', '12e0'], ['courseId', '-12'],
  ['courseId', '9007199254740992'], ['homeworkId', '0'], ['homeworkId', '51.0'],
  ['homeworkId', ' 51'], ['revision', 'b'.repeat(31)], ['revision', 'A'.repeat(32)],
])('rejects unbound or coercible selector %s=%s', (name, value) => {
  const search = query(); search.set(name, value);
  expect(parseTronClassWorkLanding(search)).toBeNull();
});

it.each([
  { campus: 'ntu' }, { courseId: 0 }, { courseId: 12.1 }, { homeworkId: Infinity },
  { homeworkId: '51' }, { revision: undefined }, { revision: null }, { revision: 'other-binding' },
])('does not build malformed source destinations %j', patch => {
  expect(buildTronClassWorkHref({ ...target, ...patch } as never)).toBeNull();
});
