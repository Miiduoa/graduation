import { httpsCallable } from 'firebase/functions';
import { getFunctionsInstance, isFirebaseMockMode } from '../firebase';

import { validQrId } from '@campus/shared/src/campusQr';
export { parseCampusQrAction, type CampusQrAction } from '@campus/shared/src/campusQr';

export async function joinCampusGroupFromQr(input: {
  uid: string;
  schoolId: string;
  joinCode: string;
}): Promise<{ groupId: string; name: string }> {
  if (
    !validQrId(input.uid, 128) ||
    !validQrId(input.schoolId) ||
    !/^[A-Z0-9]{8}$/.test(input.joinCode) ||
    isFirebaseMockMode()
  )
    throw new Error('group-join-unavailable');
  const response = await httpsCallable<
    { schoolId: string; joinCode: string },
    {
      success?: unknown;
      ownerUid?: unknown;
      status?: unknown;
      groupId?: unknown;
      groupName?: unknown;
    }
  >(
    getFunctionsInstance(),
    'joinGroupByCode',
  )({
    schoolId: input.schoolId,
    joinCode: input.joinCode,
  });
  const data = response.data;
  if (
    !data ||
    data.success !== true ||
    data.ownerUid !== input.uid ||
    data.status !== 'active' ||
    !validQrId(data.groupId)
  )
    throw new Error('group-join-unconfirmed');
  return {
    groupId: data.groupId,
    name:
      typeof data.groupName === 'string' && data.groupName.trim() ? data.groupName.trim() : '群組',
  };
}
