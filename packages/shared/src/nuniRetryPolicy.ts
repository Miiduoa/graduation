/**
 * Transport recovery is not permission to repeat a mutation.
 * A timeout, network failure, or 5xx can arrive after the server has committed.
 * Keep the exceptions exact: a snapshot read is logically read-only, and
 * revoking the same platform session again is safe (already revoked = 401).
 * Do not infer safety from an arbitrary body field or a path suffix.
 */
export function canWakeRetryNuniRequest(method: string, path = ''): boolean {
  const verb = method.toUpperCase();
  if (verb === 'GET' || verb === 'HEAD') return true;
  return verb === 'POST' && (path === 'personal-imports/read' || path === 'logout');
}
