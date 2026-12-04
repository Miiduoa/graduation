/** Typed actor/session revocation. A single school feed 401/403 is not this. */
export function isTronClassActorRevoked(code: string): boolean {
  return code === 'TRONCLASS_BINDING_CHANGED' ||
    code === 'TRONCLASS_RECONNECT_REQUIRED' ||
    code === 'SESSION_EXPIRED' ||
    code === 'SESSION_CHANGED' ||
    code === 'SIGN_IN_REQUIRED';
}

/** Public connection metadata. School cookies and passwords never belong in this contract. */
export type TronClassBindingStatus = {
  schoolId: 'pu';
  connected: boolean;
  revision: string | null;
  account: string | null;
  userName: string | null;
  expiresAt: string | null;
  /** Opaque, owner-scoped school identity for in-memory draft recovery only. */
  studentKey?: string | null;
};

export type TronClassConnectInput = {
  schoolId: 'pu';
  account: string;
  password: string;
  expectedRevision: string | null;
};
