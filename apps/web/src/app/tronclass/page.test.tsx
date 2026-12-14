import { expect, it, vi } from 'vitest';
import TronClassPage from './page';
import { getTronClassCampusLoginCapability } from '@/lib/server/tronClassCampusSignIn';

vi.mock('@/features/tronclass/TronClassWorkspace', () => ({ TronClassWorkspace: () => null }));
vi.mock('@/lib/nuni/googleAccountLink', () => ({ googleAccountManagementEnabled: () => false }));
vi.mock('@/lib/server/tronClassCampusSignIn', () => ({
  getTronClassCampusLoginCapability: vi.fn(async () => ({
    available: true, schoolIds: ['pu'], provider: 'tronclass',
  })),
}));

it('passes only the attendance intent and never URL-supplied course or identity fields', async () => {
  const page = await TronClassPage({ searchParams: Promise.resolve({
    tab: 'attendance', courseId: 'cw_nuni-course', studentId: 'someone-else',
    revision: 'forged-revision', context: 'forged-context', schoolId: 'other-school',
  }) });
  expect(page.props.initialTab).toBe('attendance');
  expect(page.props.googleManagementEnabled).toBe(false);
  expect(page.props.campusLoginAvailable).toBe(true);
  expect(page.props.fromStudentCard).toBe(false);
  expect(page.props.destination).toBe('unsupported-school');
  expect(page.props).not.toHaveProperty('courseId');
  expect(page.props).not.toHaveProperty('studentId');
  expect(page.props).not.toHaveProperty('revision');
});

it.each([
  undefined, '', 'homework', 'materials', 'Attendance', ' attendance', 'attendance ',
  'attendance&courseId=12', ['attendance'], ['attendance', 'attendance'], ['attendance', 'homework'],
].map(tab => ({ tab })))('keeps the ordinary entry for an absent, unsupported or duplicate tab: $tab', async ({ tab }) => {
  const page = await TronClassPage({ searchParams: Promise.resolve({ tab }) });
  expect(page.props.initialTab).toBe('homework');
});

it('keeps the ordinary entry without search parameters', async () => {
  const page = await TronClassPage({});
  expect(page.props.initialTab).toBe('homework');
  expect(page.props.fromStudentCard).toBe(false);
  expect(page.props.campusLoginAvailable).toBe(true);
});

it('forwards the student-card return while keeping attendance intent', async () => {
  const page = await TronClassPage({ searchParams: Promise.resolve({
    tab: 'attendance', from: 'student-card',
  }) });
  expect(page.props.initialTab).toBe('attendance');
  expect(page.props.fromStudentCard).toBe(true);
  expect(page.props.campusLoginAvailable).toBe(true);
});

it('does not offer Providence account linking when only another school is enabled', async () => {
  vi.mocked(getTronClassCampusLoginCapability).mockResolvedValueOnce({ available: true, schoolIds: ['thu'], provider: 'tronclass' });
  const page = await TronClassPage({});
  expect(page.props.campusLoginAvailable).toBe(false);
});
