import { beforeEach, expect, it, vi } from 'vitest';
import SchoolCoursePage from './page';
import { getTronClassCampusLoginCapability } from '@/lib/server/tronClassCampusSignIn';

vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not-found'); } }));
vi.mock('@/features/tronclass/SchoolCourseWorkspace', () => ({ SchoolCourseWorkspace: () => null }));
vi.mock('@/lib/server/tronClassCampusSignIn', () => ({ getTronClassCampusLoginCapability: vi.fn() }));

beforeEach(() => {
  vi.mocked(getTronClassCampusLoginCapability).mockResolvedValue({ available: true, schoolIds: ['pu'], provider: 'tronclass' });
});

it('offers the same canonical connection on a deep course task as the main TronClass entry', async () => {
  const revision = 'a'.repeat(32);
  const page = await SchoolCoursePage({ params: Promise.resolve({ courseId: '12' }),
    searchParams: Promise.resolve({ campus: 'pu', tab: 'homework', homework: '51', revision }) });
  expect(page.props.campusLoginAvailable).toBe(true);
  expect(page.props.destination).toEqual({ courseId: 12, tab: 'homework', homeworkId: 51, revision });
});

it('keeps the existing connection flow when campus login is unavailable for this school', async () => {
  vi.mocked(getTronClassCampusLoginCapability).mockResolvedValueOnce({ available: true, schoolIds: ['thu'], provider: 'tronclass' });
  const page = await SchoolCoursePage({ params: Promise.resolve({ courseId: '12' }), searchParams: Promise.resolve({}) });
  expect(page.props.campusLoginAvailable).toBe(false);
});

it('rejects an invalid task before checking login capabilities', async () => {
  vi.mocked(getTronClassCampusLoginCapability).mockClear();
  await expect(SchoolCoursePage({ params: Promise.resolve({ courseId: '12' }),
    searchParams: Promise.resolve({ campus: 'other-school', tab: 'homework' }) })).rejects.toThrow('not-found');
  expect(getTronClassCampusLoginCapability).not.toHaveBeenCalled();
});
