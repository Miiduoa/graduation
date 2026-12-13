import { getAuth, getCloudFunctionUrl } from '@/lib/firebase';
import type { ClubPortalView } from '@campus/shared/src/clubPortal';
function accessError(message: string, status?: number, code?: string) {
  const error = new Error(message) as Error & { status?: number; code?: string };
  error.name = 'ClubAccessDenied';
  if (status !== undefined) error.status = status;
  if (code !== undefined) error.code = code;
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
  if ([401, 403].includes(response.status))
    throw accessError(
      '社團權限已變更，請重新讀取社團資料。',
      response.status,
      response.status === 403 ? 'permission-denied' : 'unauthenticated',
    );
  const payload = await response.json();
  if (getAuth()?.currentUser !== user) throw accessError('帳號已變更');
  if (!response.ok || payload.error) {
    const code = typeof payload.error?.status === 'string' ? payload.error.status : undefined;
    if (code && ['PERMISSION_DENIED', 'UNAUTHENTICATED'].includes(code)) {
      throw accessError(
        '社團權限已變更，請重新讀取社團資料。',
        response.status,
        code === 'PERMISSION_DENIED' ? 'permission-denied' : 'unauthenticated',
      );
    }
    const failure = new Error(payload.error?.message || '伺服器尚未確認，請重試') as Error & {
      status?: number;
      code?: string;
    };
    failure.status = response.status;
    if (code) failure.code = code;
    throw failure;
  }
  if (payload.result?.success !== true) throw new Error('伺服器尚未確認，請重試');
  return payload.result;
}
