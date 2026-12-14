import type { PuTimetableConnection } from '../puTimetable';
import type { CallableRequest } from './groupInviteHandlers';
import { HttpsError } from './httpsError';

/**
 * 靜宜 E校園課表只在使用者用 TronClass 登入時讀一次（擁有者 2026-12-14 指示「恢復，但只在登入時讀取一次就好」），
 * 由 ecampusLoginCourseTimes 在登入流程裡完成。這個連線不再登入 E校園、不收 E校園密碼、
 * 不保存也不使用任何 E校園 cookie，所以永遠回報「沒有連線」，讀取與連線一律拒絕。
 */
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function uidOf(request: CallableRequest): string {
  const uid = request.auth?.uid;
  const token = request.auth?.token;
  const firebase = object(token?.firebase) ? token.firebase : {};
  if (!uid || !/^[^\s/\x00-\x1f\x7f]{1,128}$/.test(uid) || firebase.sign_in_provider === 'anonymous') {
    throw new HttpsError('unauthenticated', '請先用 TronClass 登入。');
  }
  return uid;
}

export function createPuTimetableHandler() {
  return async (request: CallableRequest): Promise<PuTimetableConnection> => {
    const uid = uidOf(request);
    const data = request.data;
    if (!object(data) || !['status', 'read', 'connect'].includes(String(data.action))) {
      throw new HttpsError('invalid-argument', '課表連線請求格式不正確。');
    }
    if (data.action !== 'status') {
      throw new HttpsError('failed-precondition', 'E 校園課表只在用 TronClass 登入時讀取一次。', {
        code: 'PU_TIMETABLE_LOGIN_ONLY',
      });
    }
    return {
      kind: 'pu-timetable-connection', ownerUid: uid, schoolId: 'pu', connected: false,
      revision: null, expiresAt: null,
    };
  };
}
