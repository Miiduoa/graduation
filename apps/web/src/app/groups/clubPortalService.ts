import { getAuth, getCloudFunctionUrl } from '@/lib/firebase';
import type { ClubPortalView } from '@campus/shared/src/clubPortal';
function accessError(message: string) {
  const error = new Error(message);
  error.name = 'ClubAccessDenied';
  return error;
}
export async function callClubPortal(
  uid: string,
  schoolId: string,
  input: Record<string, unknown> = {},
): Promise<ClubPortalView> {
  const user = getAuth()?.currentUser;
  if (!user || user.uid !== uid) throw accessError('請重新登入');
  const token = await user.getIdToken();
  if (getAuth()?.currentUser !== user) throw accessError('帳號已變更');
  const response = await fetch(getCloudFunctionUrl('clubPortal'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ data: { ...input, schoolId } }),
    cache: 'no-store',
    signal: AbortSignal.timeout(20000),
  });
  if ([401, 403].includes(response.status)) throw accessError('社團權限已變更，請重新讀取社團資料。');
  const payload = await response.json();
  if (getAuth()?.currentUser !== user) throw accessError('帳號已變更');
  if (!response.ok || payload.error) {
    if (['PERMISSION_DENIED', 'UNAUTHENTICATED'].includes(payload.error?.status)) {
      throw accessError('社團權限已變更，請重新讀取社團資料。');
    }
    throw new Error(payload.error?.message || '伺服器尚未確認，請重試');
  }
  if (payload.result?.success !== true) throw new Error('伺服器尚未確認，請重試');
  return payload.result;
}
