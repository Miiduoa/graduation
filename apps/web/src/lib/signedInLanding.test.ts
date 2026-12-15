import { afterEach, describe, expect, it } from 'vitest';
import { rememberSignedInLanding, takeSignedInLanding, workbenchLanding } from './signedInLanding';

afterEach(() => window.sessionStorage.clear());

describe('signed-in landing', () => {
  it('remembers only a sign-in that returns to the home page, once', () => {
    rememberSignedInLanding('/calendar', 1000);
    expect(takeSignedInLanding(1000)).toBe(false);
    rememberSignedInLanding('/?campus=pu', 1000);
    expect(takeSignedInLanding(2000)).toBe(true);
    expect(takeSignedInLanding(2000)).toBe(false);
  });

  it('ignores an old or malformed mark', () => {
    rememberSignedInLanding('/', 0);
    expect(takeSignedInLanding(3 * 60_000)).toBe(false);
    window.sessionStorage.setItem('campus:signed-in-landing', 'soon');
    expect(takeSignedInLanding(1000)).toBe(false);
  });

  it('opens the platform workbench for operators and the school page for school roles', () => {
    expect(workbenchLanding({ isPlatformOperator: true, schoolRoles: [] })).toBe('/admin');
    expect(workbenchLanding({
      schoolRoles: [{ tenantId: 'pu', schoolName: '靜宜大學', role: 'school_admin' }],
    })).toBe('/school/admin?tenantId=pu');
    expect(workbenchLanding({
      schoolRoles: [
        { tenantId: 'pu', schoolName: '靜宜大學', role: 'school_admin' },
        { tenantId: 'nthu', schoolName: '國立清華大學', role: 'school_staff' },
      ],
    })).toBe('/school/admin');
    expect(workbenchLanding({ isPlatformOperator: false, schoolRoles: [] })).toBeNull();
    expect(workbenchLanding({})).toBeNull();
  });
});
