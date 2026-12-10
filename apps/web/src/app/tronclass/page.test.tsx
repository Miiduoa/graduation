import { expect, it, vi } from 'vitest';
import TronClassPage from './page';

vi.mock('@/features/tronclass/TronClassWorkspace', () => ({ TronClassWorkspace: () => null }));
vi.mock('@/lib/nuni/googleAccountLink', () => ({ googleAccountManagementEnabled: () => false }));

it('passes only the attendance intent and never URL-supplied course or identity fields', async () => {
  const page = await TronClassPage({ searchParams: Promise.resolve({
    tab: 'attendance', courseId: 'cw_nuni-course', studentId: 'someone-else',
    revision: 'forged-revision', context: 'forged-context', schoolId: 'other-school',
  }) });
  expect(page.props).toEqual({ initialTab: 'attendance', googleManagementEnabled: false });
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
});
