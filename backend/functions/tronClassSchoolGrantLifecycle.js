'use strict';

const { createHash } = require('node:crypto');

// 開放 TronClass 登入的學校代號。必須和 packages/shared/src/tronClassLoginSchools.ts 一致
// （有測試比對）。這個檔也被網站直接引用，所以不讀 functions 的 generated 資料夾。
const TRONCLASS_LOGIN_SCHOOL_IDS = Object.freeze(['pu', 'thu', 'nsysu', 'yuntech', 'cyut', 'cgust', 'ntut', 'ncut']);

function isTronClassLoginSchoolId(value) {
  return typeof value === 'string' && TRONCLASS_LOGIN_SCHOOL_IDS.includes(value);
}

function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function grantUid(value) {
  return typeof value === 'string' && /^[^\s/]{1,128}$/.test(value) &&
    ![...value].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
}

function expiresAt(value) {
  if (value instanceof Date) return value.getTime();
  if (value && typeof value.toMillis === 'function') return value.toMillis();
  return NaN;
}

/**
 * Reads all records before returning writes for the caller's existing binding
 * transaction. An omitted expectedRevision is reserved for permanent account
 * closure. Reconnect/unlink supply the exact revision being replaced, or null
 * only after their transaction has read a missing binding (retention cleanup).
 *
 * @template Ref
 * @param {{
 *   doc: (path: string) => Ref,
 *   read: (ref: Ref) => Promise<{exists: boolean, data: () => Record<string, any> | undefined}>,
 *   ownerKey: string,
 *   expectedRevision?: string | null,
 *   expectedUid?: string,
 *   revokedAt: number,
 * }} input
 * @returns {Promise<{grant: Record<string, any> | null, writes: Array<{ref: Ref, data: Record<string, any>}>}>}
 */
async function planTronClassSchoolGrantRevocation({ doc, read, ownerKey, expectedRevision, expectedUid, revokedAt }) {
  const grantId = createHash('sha256').update(ownerKey).digest('hex');
  const grantRef = doc(`_tronClassSchoolGrants/${grantId}`);
  const snapshot = await read(grantRef);
  const grant = snapshot.exists ? snapshot.data() : null;
  if (!grant || grant.ownerKey !== ownerKey || !isTronClassLoginSchoolId(grant.schoolId) || !grantUid(grant.uid) ||
      typeof grant.bindingRevision !== 'string' || !/^[a-f0-9]{32}$/.test(grant.bindingRevision) ||
      (expectedRevision != null && grant.bindingRevision !== expectedRevision) ||
      (expectedUid !== undefined && grant.uid !== expectedUid)) return { grant: null, writes: [] };

  const refs = [doc(`users/${grant.uid}`), doc(`schools/${grant.schoolId}/members/${grant.uid}`)];
  const mirrors = await Promise.all(refs.map(read));
  const previousExpiry = expiresAt(grant.expiresAt);
  const writes = [{ ref: grantRef, data: { ...grant, state: 'revoked', revokedAt: new Date(revokedAt),
    expiresAt: new Date(Number.isFinite(previousExpiry) ? Math.min(previousExpiry, revokedAt) : revokedAt) } }];
  mirrors.forEach((mirror, index) => {
    const data = mirror.exists ? mirror.data() : null;
    const grants = object(data?.tronClassSchoolGrants);
    const entry = object(grants?.[grantId]);
    if (!data || !grants || !entry || entry.ownerKey !== ownerKey || entry.bindingRevision !== grant.bindingRevision) return;
    const remaining = { ...grants };
    delete remaining[grantId];
    // Keep every canonical account/member field and every other owner's grant.
    // Setting the snapshot is safe because it was read in this same transaction.
    writes.push({ ref: refs[index], data: { ...data, tronClassSchoolGrants: remaining } });
  });
  return { grant, writes };
}

module.exports = { planTronClassSchoolGrantRevocation, TRONCLASS_LOGIN_SCHOOL_IDS, isTronClassLoginSchoolId };
