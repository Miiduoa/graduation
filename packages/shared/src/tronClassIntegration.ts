/** True school-account binding replacement. Re-status; do not keep the old row as reconnectable. */
export function isTronClassBindingRevoked(code: string): boolean {
  return code === 'TRONCLASS_BINDING_CHANGED';
}

/**
 * School or nuni session issues that must keep the connect/reconnect entry.
 * A real binding replacement is not this.
 */
export function keepsTronClassConnectEntry(code: string): boolean {
  return code === 'TRONCLASS_RECONNECT_REQUIRED' ||
    code === 'SESSION_EXPIRED' ||
    code === 'SESSION_CHANGED' ||
    code === 'SIGN_IN_REQUIRED';
}

/**
 * Retire school-dependent views. A single school feed 401/403 is not this.
 * This does not by itself clear the connect form; school/nuni session codes
 * keep reconnect via keepsTronClassConnectEntry.
 */
export function isTronClassActorRevoked(code: string): boolean {
  return isTronClassBindingRevoked(code) || keepsTronClassConnectEntry(code);
}

/** Public connection metadata. School cookies and passwords never belong in this contract. */
export type TronClassBindingStatus = {
  /** 這個 TronClass 連線屬於哪一間學校（學校清單上的代號）；沒有連線時是 'pu'。 */
  schoolId: string;
  connected: boolean;
  revision: string | null;
  account: string | null;
  userName: string | null;
  expiresAt: string | null;
  /** Opaque, owner-scoped school identity for in-memory draft recovery only. */
  studentKey?: string | null;
};

export type TronClassConnectInput = {
  /** 學校清單上、而且伺服器有開放 TronClass 登入的學校。 */
  schoolId: string;
  account: string;
  password: string;
  expectedRevision: string | null;
};
