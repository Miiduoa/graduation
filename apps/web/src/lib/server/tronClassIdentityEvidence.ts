import { PU_TRONCLASS_LOGIN_SCHOOL, type TronClassLoginSchool } from '@campus/shared/src/tronClassLoginSchools';

/** 靜宜的 TronClass 登入身分發行者。別校的發行者是學校清單上的該校 TronClass 網址。 */
export const TRONCLASS_IDENTITY_ORIGIN = PU_TRONCLASS_LOGIN_SCHOOL.lmsOrigin;

export type TronClassProfileEvidence = {
  readonly schoolId: string;
  readonly source: 'authenticated-profile';
  /** 登入的那間學校的 TronClass 網址。 */
  readonly issuer: string;
  readonly subject: string;
};

/** Shape-only facts for failure logs. Never holds a profile value or the typed account. */
export type TronClassIdentityEvidenceInspection = {
  readonly hasId: boolean;
  readonly idAliasConflict: boolean;
  readonly nestedUserMalformed: boolean;
};

const ID_ALIASES = ['id', 'user_id', 'userId'] as const;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function readProfileIdentity(body: unknown): {
  id: number | null;
  inspection: TronClassIdentityEvidenceInspection;
} {
  const profile = record(body);
  if (!profile) {
    return { id: null, inspection: { hasId: false, idAliasConflict: false, nestedUserMalformed: false } };
  }
  const id = Object.hasOwn(profile, 'id') ? profile.id : undefined;
  const hasId = typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
  const nestedUserMalformed = Object.hasOwn(profile, 'user') && profile.user !== null && !record(profile.user);
  const nested = Object.hasOwn(profile, 'user') ? record(profile.user) : null;
  // Two different ids in one profile must never silently pick a subject.
  const idAliasConflict = hasId && [profile, nested].some(source => source !== null &&
    ID_ALIASES.some(key => Object.hasOwn(source, key) && source[key] !== id));
  return {
    id: hasId && !idAliasConflict && !nestedUserMalformed ? id : null,
    inspection: { hasId, idAliasConflict, nestedUserMalformed },
  };
}

/**
 * The one positive id an older-shape TronClass JSON body names across id/user_id/userId,
 * at the top level or in `user`. Disagreeing or non-numeric ids are a conflict, never a pick.
 */
export function readTronClassUserId(body: unknown): { id: number | null; conflict: boolean } {
  const profile = record(body);
  if (!profile) return { id: null, conflict: false };
  const nested = Object.hasOwn(profile, 'user') ? record(profile.user) : null;
  if (Object.hasOwn(profile, 'user') && profile.user !== null && !nested) return { id: null, conflict: true };
  const ids = new Set<number>();
  for (const source of [profile, nested]) {
    if (!source) continue;
    for (const key of ID_ALIASES) {
      if (!Object.hasOwn(source, key) || source[key] === null || source[key] === undefined || source[key] === '') continue;
      const value = typeof source[key] === 'string' && /^[1-9][0-9]{0,15}$/.test(source[key] as string)
        ? Number(source[key]) : source[key];
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) return { id: null, conflict: true };
      ids.add(value);
    }
  }
  if (ids.size > 1) return { id: null, conflict: true };
  const [id] = [...ids];
  return { id: id ?? null, conflict: false };
}

export function inspectTronClassProfileIdentity(body: unknown): TronClassIdentityEvidenceInspection {
  return readProfileIdentity(body).inspection;
}

/**
 * TronClass 登入後，只認 TronClass 自己回傳的身分：已登入 session 讀到的 /api/profile 數字 id。
 * 使用者輸入的帳號只是送去 TronClass 的登入帳號，不拿來跟 profile 的學號、信箱或任何欄位
 * 比對或拆解，因為每間學校的帳號格式都不同。
 *
 * 這個 id 能代表登入的人，前提由呼叫端保證：每次登入都從全新的 cookie jar 開始，只帶這次
 * 登入拿到的那一個 session；profile 只從固定的 TronClass 網址、以 JSON 回應讀取。
 * 這只是登入身分，不代表在學身分或任何角色。
 */
export function parseTronClassProfileIdentity(
  body: unknown,
  school: Pick<TronClassLoginSchool, 'schoolId' | 'lmsOrigin'> = PU_TRONCLASS_LOGIN_SCHOOL,
): TronClassProfileEvidence | null {
  const { id } = readProfileIdentity(body);
  if (id === null) return null;
  return Object.freeze({
    schoolId: school.schoolId,
    source: 'authenticated-profile',
    issuer: school.lmsOrigin,
    subject: String(id),
  });
}

export function campusIdentityEvidenceLogFields(inspection: TronClassIdentityEvidenceInspection) {
  return {
    hasId: inspection.hasId,
    idAliasConflict: inspection.idAliasConflict,
    nestedUserMalformed: inspection.nestedUserMalformed,
  };
}
