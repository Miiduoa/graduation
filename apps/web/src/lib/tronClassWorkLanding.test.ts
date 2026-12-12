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

  it('round trips only the opaque draft handoff identifier alongside the exact target', () => {
    const draftHandoff = '11111111-1111-4111-8111-111111111111';
    const result = buildTronClassWorkHref({ ...target, draftHandoff });
    expect(result).toBe(href + '&draftHandoff=' + draftHandoff);
    expect(parseTronClassWorkLanding(new URL(result!, 'https://nuni.tw').searchParams))
      .toEqual({ ...target, draftHandoff });
  });

  it.each(['', 'draft-content', '11111111-1111-4111-8111-11111111111',
    '11111111-1111-1111-8111-111111111111', 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
    'https://evil.test/draft'])('rejects an invalid handoff identifier %s', draftHandoff => {
    expect(buildTronClassWorkHref({ ...target, draftHandoff })).toBeNull();
    const search = new URL(href, 'https://nuni.tw').searchParams;
    search.set('draftHandoff', draftHandoff);
    expect(parseTronClassWorkLanding(search)).toBeNull();
  });

  it('rejects duplicate handoff identifiers', () => {
    const search = new URL(href, 'https://nuni.tw').searchParams;
    search.append('draftHandoff', '11111111-1111-4111-8111-111111111111');
    search.append('draftHandoff', '22222222-2222-4222-8222-222222222222');
    expect(parseTronClassWorkLanding(search)).toBeNull();
  });
});

const query = () => new URLSearchParams({ campus: target.campus, courseId: '12', homeworkId: '51', revision: target.revision });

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

  it('round trips only the opaque draft handoff identifier alongside the exact target', () => {
    const draftHandoff = '11111111-1111-4111-8111-111111111111';
    const result = buildTronClassWorkHref({ ...target, draftHandoff });
    expect(result).toBe(href + '&draftHandoff=' + draftHandoff);
    expect(parseTronClassWorkLanding(new URL(result!, 'https://nuni.tw').searchParams))
      .toEqual({ ...target, draftHandoff });
  });

  it.each(['', 'draft-content', '11111111-1111-4111-8111-11111111111',
    '11111111-1111-1111-8111-111111111111', 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
    'https://evil.test/draft'])('rejects an invalid handoff identifier %s', draftHandoff => {
    expect(buildTronClassWorkHref({ ...target, draftHandoff })).toBeNull();
    const search = new URL(href, 'https://nuni.tw').searchParams;
    search.set('draftHandoff', draftHandoff);
    expect(parseTronClassWorkLanding(search)).toBeNull();
  });

  it('rejects duplicate handoff identifiers', () => {
    const search = new URL(href, 'https://nuni.tw').searchParams;
    search.append('draftHandoff', '11111111-1111-4111-8111-111111111111');
    search.append('draftHandoff', '22222222-2222-4222-8222-222222222222');
    expect(parseTronClassWorkLanding(search)).toBeNull();
  });
});

describe('TronClass source-bound work landing', () => {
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

  it.each([['tab', 'members'], ['homework', '51'], ['school', 'ntu'], ['schoolId', 'ntu']])(
    'rejects a mixed or cross-campus selector %s=%s', (name, value) => {
      const search = query(); search.append(name, value);
      expect(parseTronClassWorkLanding(search)).toBeNull();
    });
});
