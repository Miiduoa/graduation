import { getAuth, getCloudFunctionUrl } from '@/lib/firebase';
import type { ClubPortalView } from '@campus/shared/src/clubPortal';
export async function callClubPortal(
  uid: string,
  schoolId: string,
  input: Record<string, unknown> = {},
): Promise<ClubPortalView> {
  const user = getAuth()?.currentUser;
  if (!user || user.uid !== uid) throw new Error('請重新登入');
  const token = await user.getIdToken();
  if (getAuth()?.currentUser !== user) throw new Error('帳號已變更');
  const response = await fetch(getCloudFunctionUrl('clubPortal'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ data: { ...input, schoolId } }),
    cache: 'no-store',
    signal: AbortSignal.timeout(20000),
  });
  const payload = await response.json();
  if (getAuth()?.currentUser !== user) throw new Error('帳號已變更');
  if (!response.ok || payload.error) {
    const failure = new Error(payload.error?.message || '伺服器尚未確認，請重試') as Error & {
      status?: number;
      code?: string;
    };
    failure.status = response.status;
    if (typeof payload.error?.status === 'string') failure.code = payload.error.status;
    throw failure;
  }
  if (payload.result?.success !== true) throw new Error('伺服器尚未確認，請重試');
  return payload.result;
}
