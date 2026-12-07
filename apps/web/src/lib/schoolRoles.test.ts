import { expect, it } from 'vitest';
import { parseSchoolRoles, schoolAdminHref, schoolRoleHints, schoolRoleLabel } from './schoolRoles';

const admin = { tenantId: 'school-one', schoolName: '第一學校', role: 'school_admin' };
const staff = { tenantId: 'school-two', schoolName: '第二學校', role: 'school_staff' };

it('reads the schools an account works for', () => {
  expect(parseSchoolRoles([admin, { ...staff, extra: 'ignored' }])).toEqual([admin, staff]);
  expect(schoolRoleLabel('school_admin')).toBe('學校管理員');
  expect(schoolRoleLabel('school_staff')).toBe('學校職員');
});

it.each([
  ['a missing list', undefined],
  ['a non-list', { school: admin }],
  ['an unknown role', [{ ...admin, role: 'owner' }]],
  ['a blank school name', [{ ...admin, schoolName: '  ' }]],
  ['an unsafe school code', [{ ...admin, tenantId: '../admin' }]],
  ['a row that is not an object', ['school-one']],
])('rejects %s when the roles decide access', (_name, rows) => {
  expect(() => parseSchoolRoles(rows)).toThrow();
});

it('hides the shortcut instead of failing sign-in when the list is unusable', () => {
  expect(schoolRoleHints(undefined)).toEqual([]);
  expect(schoolRoleHints([admin, { ...staff, role: 'owner' }])).toEqual([]);
  expect(schoolRoleHints([admin])).toEqual([admin]);
});

it('links to the school page, naming the school only when asked', () => {
  expect(schoolAdminHref()).toBe('/school/admin');
  expect(schoolAdminHref(null)).toBe('/school/admin');
  expect(schoolAdminHref('school-one')).toBe('/school/admin?tenantId=school-one');
});
