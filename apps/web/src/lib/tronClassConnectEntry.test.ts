import { beforeEach, describe, expect, it } from 'vitest';
import { schoolPreferenceKey } from '@/components/SelectedSchoolProvider';
import {
  isLoginTronClassWorkspaceAvailable,
  isProvidenceSchoolAccountUid,
  isTronClassConnectEntryVisible,
  isTronClassConnectSignedIn,
  readGuestBrowseSchoolId,
  resolveTronClassConnectSchoolId,
  tronClassConnectEntryBlockReason,
} from './tronClassConnectEntry';

const eligible = {
  signedIn: true,
  schoolId: 'pu',
  schoolName: '靜宜大學',
  tronClassWorkspace: true,
};

const loginEligible = {
  schoolTask: false,
  officialLms: true,
  schoolId: 'pu',
  tronClassWorkspace: true,
};

/** Post-login identity actually produced by each nuni.tw web login path. */
const loginPaths = {
  studentId: {
    label: '學號登入',
    platformSession: false,
    firebaseUid: 'pu-1110700321',
    firebaseAnonymous: false,
    selectedSchoolId: null as string | null,
    guestSchoolId: 'pu' as string | null,
  },
  google: {
    label: 'Google',
    platformSession: true,
    firebaseUid: null as string | null,
    firebaseAnonymous: false,
    selectedSchoolId: null as string | null,
    guestSchoolId: 'pu' as string | null,
  },
  nuniAccount: {
    label: 'nuni 帳號',
    platformSession: true,
    firebaseUid: null as string | null,
    firebaseAnonymous: false,
    selectedSchoolId: null as string | null,
    guestSchoolId: 'pu' as string | null,
  },
} as const;

describe('isTronClassConnectEntryVisible', () => {
  it('hides the connect entry from guests', () => {
    expect(isTronClassConnectEntryVisible({ ...eligible, signedIn: false })).toBe(false);
    expect(tronClassConnectEntryBlockReason({ ...eligible, signedIn: false })).toBe('signedIn');
  });

  it('hides the connect entry when the TronClass workspace flag is off', () => {
    expect(isTronClassConnectEntryVisible({ ...eligible, tronClassWorkspace: false })).toBe(false);
    expect(tronClassConnectEntryBlockReason({ ...eligible, tronClassWorkspace: false })).toBe(
      'tronClassWorkspace',
    );
  });

  it('shows the connect entry for an eligible Providence platform student', () => {
    expect(isTronClassConnectEntryVisible(eligible)).toBe(true);
    expect(isTronClassConnectEntryVisible({ ...eligible, schoolId: 'tw-pu' })).toBe(true);
  });

  it('shows the connect entry for a signed-in Providence school-account student without a nuni session', () => {
    expect(isTronClassConnectEntryVisible(eligible)).toBe(true);
  });

  it('hides the connect entry for another school even when the workspace flag is on', () => {
    expect(
      isTronClassConnectEntryVisible({
        ...eligible,
        schoolId: 'ntu',
        schoolName: '國立臺灣大學',
      }),
    ).toBe(false);
    expect(
      tronClassConnectEntryBlockReason({
        ...eligible,
        schoolId: 'ntu',
        schoolName: '國立臺灣大學',
      }),
    ).toBe('school');
  });

  it('hides the connect entry while sign-in options are loading or failed', () => {
    expect(isTronClassConnectEntryVisible({ ...eligible, optionsLoading: true })).toBe(false);
    expect(isTronClassConnectEntryVisible({ ...eligible, optionsError: true })).toBe(false);
  });
});

describe('real login-path state after a 靜宜 student signs in', () => {
  it('學號登入 has a Firebase school uid and no nuni platform session', () => {
    const path = loginPaths.studentId;
    const signedInByPlatform = isTronClassConnectSignedIn({
      platformSession: path.platformSession,
    });
    const signedIn = isTronClassConnectSignedIn({
      platformSession: path.platformSession,
      firebaseUid: path.firebaseUid,
    });
    const schoolId = resolveTronClassConnectSchoolId({
      selectedSchoolId: path.selectedSchoolId,
      firebaseUid: path.firebaseUid,
      guestSchoolId: path.guestSchoolId,
    });
    // The previous gate required platform.session, which this login never issues.
    expect(signedInByPlatform).toBe(false);
    expect(signedIn).toBe(true);
    expect(schoolId).toBe('pu');
    expect(
      tronClassConnectEntryBlockReason({
        signedIn: signedInByPlatform,
        schoolId,
        schoolName: '靜宜大學',
        tronClassWorkspace: true,
      }),
    ).toBe('signedIn');
    expect(
      isTronClassConnectEntryVisible({
        signedIn,
        schoolId,
        schoolName: '靜宜大學',
        tronClassWorkspace: true,
      }),
    ).toBe(true);
  });

  it.each([loginPaths.google, loginPaths.nuniAccount])(
    '$label has a nuni session but browse-school is reset, so options used to miss the workspace flag',
    (path) => {
      const signedIn = isTronClassConnectSignedIn({ platformSession: path.platformSession });
      const unresolvedSchoolId = resolveTronClassConnectSchoolId({
        selectedSchoolId: path.selectedSchoolId,
      });
      const schoolId = resolveTronClassConnectSchoolId({
        selectedSchoolId: path.selectedSchoolId,
        firebaseUid: path.firebaseUid,
        guestSchoolId: path.guestSchoolId,
      });
      expect(signedIn).toBe(true);
      expect(unresolvedSchoolId).toBeNull();
      // sign-in-options with no schoolId never returns tronClassWorkspace.
      expect(
        tronClassConnectEntryBlockReason({
          signedIn,
          schoolId: unresolvedSchoolId,
          tronClassWorkspace: false,
        }),
      ).toBe('tronClassWorkspace');
      expect(schoolId).toBe('pu');
      expect(
        isTronClassConnectEntryVisible({
          signedIn,
          schoolId,
          schoolName: '靜宜大學',
          tronClassWorkspace: true,
        }),
      ).toBe(true);
    },
  );

  it('a returning nuni account that already has 靜宜 selected stays visible', () => {
    expect(
      isTronClassConnectEntryVisible({
        signedIn: isTronClassConnectSignedIn({ platformSession: true }),
        schoolId: resolveTronClassConnectSchoolId({ selectedSchoolId: 'pu' }),
        schoolName: '靜宜大學',
        tronClassWorkspace: true,
      }),
    ).toBe(true);
  });
});

describe('isTronClassConnectSignedIn', () => {
  it('treats a nuni platform session as signed in', () => {
    expect(isTronClassConnectSignedIn({ platformSession: true })).toBe(true);
  });

  it('treats a Firebase school or Google-linked account as signed in without a platform session', () => {
    expect(isTronClassConnectSignedIn({ firebaseUid: 'pu-1110700321' })).toBe(true);
    expect(isTronClassConnectSignedIn({ firebaseUid: 'google-uid-abc' })).toBe(true);
  });

  it.each([true, false])('hides a stale Firebase bridge during explicit platform logout (platform session: %s)', (platformSession) => {
    expect(isTronClassConnectSignedIn({
      platformSession,
      platformPendingLogout: true,
      firebaseUid: 'pu-1110700321',
      firebaseAnonymous: false,
    })).toBe(false);
  });

  it('does not treat guests, anonymous Firebase, or in-flight platform logout as signed in', () => {
    expect(isTronClassConnectSignedIn({})).toBe(false);
    expect(isTronClassConnectSignedIn({ firebaseUid: 'anon', firebaseAnonymous: true })).toBe(false);
    expect(isTronClassConnectSignedIn({ firebaseUid: 'pu-1', firebaseLoading: true })).toBe(false);
    expect(
      isTronClassConnectSignedIn({ platformSession: true, platformPendingLogout: true }),
    ).toBe(false);
    expect(isTronClassConnectSignedIn({ platformSession: true, platformError: true })).toBe(false);
  });
});

describe('resolveTronClassConnectSchoolId', () => {
  it('uses a Providence school-account uid even when browse-school was cleared after login', () => {
    expect(
      resolveTronClassConnectSchoolId({
        selectedSchoolId: null,
        firebaseUid: 'pu-1110700321',
        guestSchoolId: 'ntu',
      }),
    ).toBe('pu');
    expect(
      resolveTronClassConnectSchoolId({
        selectedSchoolId: 'ntu',
        firebaseUid: 'pu-t-changyi',
      }),
    ).toBe('pu');
  });

  it('keeps a selected Providence campus for Google / nuni login', () => {
    expect(
      resolveTronClassConnectSchoolId({ selectedSchoolId: 'pu', firebaseUid: null }),
    ).toBe('pu');
    expect(
      resolveTronClassConnectSchoolId({ selectedSchoolId: 'tw-pu', firebaseUid: null }),
    ).toBe('tw-pu');
  });

  it('falls back to the guest browse school when Google / nuni login reset the account preference', () => {
    expect(
      resolveTronClassConnectSchoolId({
        selectedSchoolId: null,
        firebaseUid: null,
        guestSchoolId: 'pu',
      }),
    ).toBe('pu');
  });

  it('does not take a guest Providence preference while another campus is selected', () => {
    expect(
      resolveTronClassConnectSchoolId({
        selectedSchoolId: 'ntu',
        firebaseUid: null,
        guestSchoolId: 'pu',
      }),
    ).toBe('ntu');
  });

  it('leaves other campuses and unsigned guests without a Providence school id', () => {
    expect(resolveTronClassConnectSchoolId({ selectedSchoolId: 'fju' })).toBe('fju');
    expect(resolveTronClassConnectSchoolId({ selectedSchoolId: null })).toBeNull();
    expect(isProvidenceSchoolAccountUid('google-uid-abc')).toBe(false);
    expect(isProvidenceSchoolAccountUid('pu-1110700321')).toBe(true);
  });
});

describe('readGuestBrowseSchoolId', () => {
  beforeEach(() => localStorage.clear());

  it('reads the guest campus preference written before login', () => {
    localStorage.setItem(schoolPreferenceKey(null), JSON.stringify({ schoolId: 'pu' }));
    expect(readGuestBrowseSchoolId()).toBe('pu');
  });

  it('ignores an explicit all-campus guest preference and invalid storage', () => {
    localStorage.setItem(schoolPreferenceKey(null), JSON.stringify({ schoolId: null }));
    expect(readGuestBrowseSchoolId()).toBeNull();
    localStorage.setItem(schoolPreferenceKey(null), 'not-json');
    expect(readGuestBrowseSchoolId()).toBeNull();
  });
});

describe('isLoginTronClassWorkspaceAvailable', () => {
  it('shows the login-page workspace link for Providence when the school flag is on', () => {
    expect(isLoginTronClassWorkspaceAvailable(loginEligible)).toBe(true);
    expect(isLoginTronClassWorkspaceAvailable({ ...loginEligible, schoolId: 'tw-pu' })).toBe(true);
  });

  it('does not require the login destination to be the home path', () => {
    expect(isLoginTronClassWorkspaceAvailable({ ...loginEligible, schoolTask: false })).toBe(true);
  });

  it('hides the login-page workspace link for school-only tasks, other campuses, and a closed flag', () => {
    expect(isLoginTronClassWorkspaceAvailable({ ...loginEligible, schoolTask: true })).toBe(false);
    expect(isLoginTronClassWorkspaceAvailable({ ...loginEligible, schoolId: 'fju' })).toBe(false);
    expect(isLoginTronClassWorkspaceAvailable({ ...loginEligible, officialLms: false })).toBe(false);
    expect(
      isLoginTronClassWorkspaceAvailable({ ...loginEligible, tronClassWorkspace: false }),
    ).toBe(false);
    expect(isLoginTronClassWorkspaceAvailable({ ...loginEligible, optionsLoading: true })).toBe(false);
    expect(isLoginTronClassWorkspaceAvailable({ ...loginEligible, optionsError: true })).toBe(false);
  });
});
