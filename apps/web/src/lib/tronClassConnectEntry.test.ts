import { describe, expect, it } from 'vitest';
import { isTronClassConnectEntryVisible } from './tronClassConnectEntry';

const eligible = {
  platformSignedIn: true,
  schoolId: 'pu',
  schoolName: '靜宜大學',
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
