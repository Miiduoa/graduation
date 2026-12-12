import { getAuth } from './firebase';
import { hostedWebCallablePath } from './hostedCallables';

export function isCallableMissing(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: unknown; name?: unknown; status?: unknown; response?: { status?: unknown } };
  return e.name === 'FunctionsUnconfiguredError' ||
    ['functions/not-found', 'functions/unconfigured', 'functions-unconfigured', 'NOT_FOUND'].includes(String(e.code)) ||
    e.status === 404 || e.status === 'NOT_FOUND' || e.response?.status === 404;
}

/** Use the same-origin hosted callable with the expected account's ID token. */
export async function callWithHostedFallback<Input, Output>(
  name: 'prepareDmConversation' | 'sendDmText' | 'replyToCampusStory' | 'listCourseVerifications' | 'decideCourseVerification',
  data: Input,
  viewerUid: string,
  signal?: AbortSignal,
): Promise<{ data: Output }> {
  const user = getAuth()?.currentUser;
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (!user || user.uid !== viewerUid) throw Object.assign(new Error('請先登入。'), { code: 'functions/unauthenticated' });
  const token = await user.getIdToken();
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (getAuth()?.currentUser?.uid !== viewerUid) throw Object.assign(new Error('請先登入。'), { code: 'functions/unauthenticated' });
  const response = await fetch(hostedWebCallablePath(name), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ data }),
    signal,
  });
  const body = await response.json();
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (getAuth()?.currentUser?.uid !== viewerUid) throw Object.assign(new Error('請先登入。'), { code: 'functions/unauthenticated' });
  if (!response.ok || body.error) {
    const status = String(body.error?.status || 'internal').toLowerCase().replaceAll('_', '-');
    throw Object.assign(new Error(body.error?.message || '目前無法使用。'), { code: `functions/${status}`, details: body.error?.details });
  }
  return { data: body.result as Output };
}
