import { describe, expect, it } from 'vitest';
import {
  isLoginTronClassWorkspaceAvailable,
  isTronClassConnectEntryVisible,
} from './tronClassConnectEntry';

const eligible = {
  platformSignedIn: true,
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

describe('isTronClassConnectEntryVisible', () => {
  it('hides the connect entry from guests', () => {
    expect(isTronClassConnectEntryVisible({ ...eligible, platformSignedIn: false })).toBe(false);
  });

  it('hides the connect entry when the TronClass workspace flag is off', () => {
    expect(isTronClassConnectEntryVisible({ ...eligible, tronClassWorkspace: false })).toBe(false);
  });

  it('shows the connect entry for an eligible Providence platform student', () => {
    expect(isTronClassConnectEntryVisible(eligible)).toBe(true);
    expect(isTronClassConnectEntryVisible({ ...eligible, schoolId: 'tw-pu' })).toBe(true);
  });

  it('hides the connect entry for another school even when the workspace flag is on', () => {
    expect(
      isTronClassConnectEntryVisible({
        ...eligible,
        schoolId: 'ntu',
        schoolName: '國立臺灣大學',
      }),
    ).toBe(false);
  });

  it('hides the connect entry while sign-in options are loading or failed', () => {
    expect(isTronClassConnectEntryVisible({ ...eligible, optionsLoading: true })).toBe(false);
    expect(isTronClassConnectEntryVisible({ ...eligible, optionsError: true })).toBe(false);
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
