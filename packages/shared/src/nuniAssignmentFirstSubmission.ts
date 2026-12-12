import {
  NuniError,
  nuniId,
  parseNuniAssignment,
  type NuniAccountContext,
  type NuniAssignment,
  type NuniTransport,
} from './nuni';

/** Older hosts must reject this atomic route; never fall back to the updating submit route. */
export async function submitFirstNuniAssignment(
  transport: NuniTransport,
  accountContext: NuniAccountContext,
  workspaceId: string,
  assignmentId: string,
  body: string,
  idempotencyKey: string,
): Promise<NuniAssignment> {
  const workspace = nuniId(workspaceId, 'cw');
  const assignment = nuniId(assignmentId, 'cwa');
  const item = parseNuniAssignment(
    await transport(`class-workspaces/${workspace}/assignments/${assignment}/submit-first`, {
      body,
      idempotencyKey,
    }),
  );
  if (item.workspaceId !== workspace || item.id !== assignment || !item.mySubmission)
    throw new NuniError(502, 'INVALID_RESPONSE');
  // Resolve the current account after the response, as the existing classes client does.
  const account = nuniId(
    typeof accountContext === 'function' ? await accountContext() : accountContext,
    'pa',
  );
  if (item.mySubmission.platformAccountId !== account)
    throw new NuniError(502, 'INVALID_RESPONSE');
  return item;
}
