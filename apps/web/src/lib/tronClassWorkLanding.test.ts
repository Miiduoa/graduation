import { describe, expect, it } from 'vitest';
import { buildTronClassWorkHref, parseTronClassWorkLanding } from './tronClassWorkLanding';

const target = { campus: 'pu' as const, courseId: 12, homeworkId: 51, revision: 'a'.repeat(32) };
const href = `/tronclass?campus=pu&courseId=12&homeworkId=51&revision=${target.revision}`;

describe('TronClass exact coursework navigation', () => {
  it('builds an internal target and round trips only navigation identifiers', () => {
    expect(buildTronClassWorkHref(target)).toBe(href);
    expect(buildTronClassWorkHref({ ...target, campus: undefined })).toBe(href);
    expect(parseTronClassWorkLanding(new URL(href, 'https://nuni.tw').searchParams)).toEqual(target);
  });

  it.each([
    { campus: 'nthu' }, { courseId: 0 }, { courseId: -1 }, { homeworkId: 1.5 },
    { homeworkId: Number.MAX_SAFE_INTEGER + 1 }, { courseId: NaN }, { homeworkId: Infinity },
    { revision: null }, { revision: undefined }, { revision: 'A'.repeat(32) }, { revision: 'a'.repeat(31) },
  ])('does not build an unbound or invalid target %j', (patch) => {
    expect(buildTronClassWorkHref({ ...target, ...patch })).toBeNull();
  });

  it.each([
    ['campus', 'tw-pu'], ['courseId', '012'], ['courseId', '12.0'], ['courseId', '1e2'],
    ['courseId', ' 12'], ['courseId', '-12'], ['homeworkId', '0'], ['homeworkId', '9007199254740992'],
    ['homeworkId', '51/submit'], ['revision', 'A'.repeat(32)], ['revision', 'a'.repeat(33)],
  ])('rejects a malformed %s parameter %s', (name, value) => {
    const search = new URL(href, 'https://nuni.tw').searchParams;
    search.set(name, value);
    expect(parseTronClassWorkLanding(search)).toBeNull();
  });

  it.each(['campus', 'courseId', 'homeworkId', 'revision'])('rejects missing or duplicated %s', (name) => {
    const search = new URL(href, 'https://nuni.tw').searchParams;
    search.append(name, search.get(name)!);
    expect(parseTronClassWorkLanding(search)).toBeNull();
    search.delete(name);
    expect(parseTronClassWorkLanding(search)).toBeNull();
  });

  it('does not turn arbitrary submit, contents or redirect parameters into an operation', () => {
    const search = new URL(href, 'https://nuni.tw').searchParams;
    search.set('action', 'submit');
    search.set('content', 'untrusted');
    search.set('returnUrl', 'https://evil.test');
    expect(parseTronClassWorkLanding(search)).toEqual(target);
    expect(buildTronClassWorkHref(parseTronClassWorkLanding(search)!)).toBe(href);
  });
});
