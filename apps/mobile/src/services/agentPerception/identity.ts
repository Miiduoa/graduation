import type { AgentSignalDomain } from '@campus/shared/src/agentPerception';
import type { PersonalImportScope } from '../personalImports';

/**
 * Whose "nuni 注意到" this is on the phone.
 *
 * The owner is the same one the personal imports and the timetable are filed
 * under (usePersonalImportScope): 'nuni:<platformAccountId>' when a nuni
 * session exists, else 'firebase:<uid>', else 'guest:device'. Anything else is
 * not an identity the mind can belong to, so no mind is kept for it.
 */
export type AgentMindIdentity = {
  owner: string;
  schoolId: string;
  kind: 'nuni' | 'firebase' | 'guest';
  /** Set only when kind === 'firebase'. */
  firebaseUid: string | null;
  /** Set only when kind === 'nuni'. */
  platformAccountId: string | null;
};

export const AGENT_GUEST_OWNER = 'guest:device';

/** Null while the scope is unresolved (loading, logging out) or not one of the three known shapes. */
export function agentMindIdentityFromScope(scope: PersonalImportScope | null | undefined): AgentMindIdentity | null {
  if (!scope || typeof scope.owner !== 'string' || typeof scope.schoolId !== 'string') return null;
  const { owner, schoolId } = scope;
  if (!schoolId.trim()) return null;
  if (owner === AGENT_GUEST_OWNER) {
    return { owner, schoolId, kind: 'guest', firebaseUid: null, platformAccountId: null };
  }
  const nuni = owner.startsWith('nuni:') ? owner.slice(5) : '';
  if (nuni.trim()) return { owner, schoolId, kind: 'nuni', firebaseUid: null, platformAccountId: nuni };
  const firebase = owner.startsWith('firebase:') ? owner.slice(9) : '';
  if (firebase.trim()) return { owner, schoolId, kind: 'firebase', firebaseUid: firebase, platformAccountId: null };
  return null;
}

/** Same string the class-reminder opt-in and personal-event reminders use: JSON.stringify({owner, schoolId}). */
export function agentMindScopeKey(id: Pick<AgentMindIdentity, 'owner' | 'schoolId'>): string {
  return JSON.stringify({ owner: id.owner, schoolId: id.schoolId });
}

/**
 * The owner the dormitory notebook is filed under for this identity
 * (useDormitoryOwner in hooks/useDormLaundryReminder.ts): that hook prefers a
 * signed-in Firebase uid, then the platform account, then 'guest'. Pass the
 * Firebase uid signed in on this phone, if any, to get the same answer the
 * dormitory screen gets; without it the mapping is by the mind's own owner:
 * 'firebase:U' -> 'firebase:U', 'nuni:A' -> 'platform:A', 'guest:device' -> 'guest'.
 */
export function agentDormOwnerFor(id: AgentMindIdentity, firebaseUid?: string | null): string {
  if (firebaseUid) return `firebase:${firebaseUid}`;
  if (id.kind === 'firebase' && id.firebaseUid) return `firebase:${id.firebaseUid}`;
  if (id.kind === 'nuni' && id.platformAccountId) return `platform:${id.platformAccountId}`;
  return 'guest';
}

export function sameAgentIdentity(a: AgentMindIdentity | null, b: AgentMindIdentity | null): boolean {
  if (!a || !b) return a === b;
  return a.owner === b.owner && a.schoolId === b.schoolId;
}

/**
 * Who reads the account sources (coursework, feedback, unread count) for this
 * mind, given to claimAgentSources as `reader`. Same rule as the web
 * agentIdentityReader (apps/web/src/lib/agentPerception/collect.ts):
 * JSON.stringify([platformAccountId or null, Firebase uid or null]). Pass the
 * Firebase uid whose coursework and unread count are actually read, or null
 * when none is (a nuni or guest mind reads none on the phone).
 */
export function agentIdentityReader(identity: AgentMindIdentity, firebaseUid: string | null): string {
  return JSON.stringify([identity.platformAccountId ?? null, firebaseUid || null]);
}

/** The sources claimAgentSources is told about, the same list the web host passes. */
export const AGENT_ACCOUNT_DOMAINS: readonly AgentSignalDomain[] = ['coursework', 'feedback', 'notification'];
