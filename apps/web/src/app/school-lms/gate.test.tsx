import { afterEach, expect, it, vi } from 'vitest';
import Page from './page';
import DetailPage from './homework/[courseId]/[homeworkId]/page';
import Layout from './layout';

vi.mock('next/navigation', () => ({
  redirect: (path: string) => { throw new Error(`redirect:${path}`); },
}));
vi.mock('./LmsPageClient', () => ({ default: () => null }));
vi.mock('./homework/[courseId]/[homeworkId]/LmsPageClient', () => ({ default: () => null }));
const params = Promise.resolve({ courseId: '10001', homeworkId: '20001' });
const searchParams = Promise.resolve({ campus: 'pu' });
afterEach(() => vi.unstubAllEnvs());

it.each([undefined, '', 'false', 'TRUE', '1', ' true '])('redirects all server entry points when the value is %s', async (value) => {
  vi.stubEnv('TRONCLASS_INTEGRATION_ENABLED', 'false');
  vi.stubEnv('SCHOOL_LMS_READONLY_ENABLED', value);
  await expect(Page({ searchParams })).rejects.toThrow('redirect:/classroom');
  await expect(DetailPage({ params, searchParams })).rejects.toThrow('redirect:/classroom');
  expect(() => Layout({ children: 'child' })).toThrow('redirect:/classroom');
});

it('preserves pages and nested children only with explicit true', async () => {
  vi.stubEnv('SCHOOL_LMS_READONLY_ENABLED', 'true');
  expect(await Page({ searchParams })).toBeTruthy();
  expect(await DetailPage({ params, searchParams })).toBeTruthy();
  expect(Layout({ children: 'child' })).toBe('child');
});

it('migrates exact Providence bookmarks when the independent legacy reader is disabled', async () => {
  vi.stubEnv('SCHOOL_LMS_READONLY_ENABLED', 'false');
  vi.stubEnv('TRONCLASS_INTEGRATION_ENABLED', 'true');
  expect(Layout({ children: 'child' })).toBe('child');
  await expect(DetailPage({ params, searchParams: Promise.resolve({
    campus: 'pu', school: 'PU', course: '201', view: 'materials', action: 'submit', token: 'private',
  }) })).rejects.toThrow(/^redirect:\/tronclass\?campus=pu&courseId=10001&homeworkId=20001$/);
  await expect(Page({ searchParams: Promise.resolve({
    schoolId: 'pu', course: '10001', view: 'materials', returnUrl: '/admin',
  }) })).rejects.toThrow(/^redirect:\/tronclass\?campus=pu&courseId=10001&view=materials$/);
  await expect(Page({ searchParams })).rejects.toThrow(/^redirect:\/tronclass\?campus=pu$/);
});

it.each([{}, { campus: 'all' }, { school: 'NTHU' }, { campus: 'pu', schoolId: 'nthu' }, { campus: ['pu', 'pu'] }])(
  'keeps ambiguous campus bookmarks on the classroom fallback', async (scope) => {
    vi.stubEnv('SCHOOL_LMS_READONLY_ENABLED', 'false');
    vi.stubEnv('TRONCLASS_INTEGRATION_ENABLED', 'true');
    await expect(Page({ searchParams: Promise.resolve(scope) })).rejects.toThrow('redirect:/classroom');
    await expect(DetailPage({ params, searchParams: Promise.resolve(scope) })).rejects.toThrow('redirect:/classroom');
  },
);

it('rejects malformed old targets without redirecting to another item', async () => {
  vi.stubEnv('SCHOOL_LMS_READONLY_ENABLED', 'false');
  vi.stubEnv('TRONCLASS_INTEGRATION_ENABLED', 'true');
  await expect(DetailPage({ params: Promise.resolve({ courseId: '0', homeworkId: '20001' }), searchParams }))
    .rejects.toThrow('redirect:/classroom');
  await expect(Page({ searchParams: Promise.resolve({ campus: 'pu', course: ['1', '2'] }) }))
    .rejects.toThrow('redirect:/classroom');
});
