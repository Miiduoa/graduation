import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { decodeTronClassAcknowledgedReadbackResult, type TronClassAcknowledgedReadbackResult } from '@campus/shared/src/tronClassSubmissionConfirmation';
import { acknowledgedFirstTextDigest, tronClassOperationDocumentId } from './tronClassControlledJournal';
import { TRONCLASS_SUBMISSION_COLLECTION, type TronClassSubmissionFirestore } from './tronClassSubmission';

const PROTOCOL = 'pu-first-individual-text-v1';
const HASH = /^[a-f0-9]{64}$/;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
function instant(value: unknown): number {
  if (typeof value !== 'string' || value.length !== 24) return NaN;
  const n = Date.parse(value);
  return Number.isFinite(n) && new Date(n).toISOString() === value ? n : NaN;
}
function mac(secret: string, documentId: string, digest: string, result: TronClassAcknowledgedReadbackResult): string {
  const c = result.confirmation;
  return createHmac('sha256', secret).update(JSON.stringify([
    'nuni-tronclass-acceptance-readback', PROTOCOL, documentId, digest, result.operationId,
    c.courseId, c.homeworkId, c.submissionId, c.confirmedAt, c.sourceRecordedAt,
  ])).digest('hex');
}

export type TronClassFirstTextProof = { documentId: string; signature: string };

/** Issued only by the private acceptance CLI after a captured acknowledgment and exact own readback. */
export function firstTextAcceptanceProof(secret: string, ownerKey: string, digest: string,
  result: TronClassAcknowledgedReadbackResult): TronClassFirstTextProof {
  const documentId = tronClassOperationDocumentId(ownerKey, result.operationId);
  return { documentId, signature: mac(secret, documentId, digest, result) };
}

/** Admin-provisioned, course-scoped release. Every successful check reads the current release and its journal together. */
export function createTronClassFirstTextReleaseReader(db: TronClassSubmissionFirestore,
  secret: string | undefined, now = Date.now) {
  return async (courseId: number): Promise<boolean> => {
    if (!secret || secret.trim().length < 32 || !Number.isSafeInteger(courseId) || courseId < 1) return false;
    try {
      return await db.runTransaction(async tx => {
        const policy = (await tx.get(db.doc(`_tronClassWriteReleases/pu-first-text-${courseId}`))).data();
        if (!policy || policy.state !== 'approved' || policy.protocol !== PROTOCOL || policy.courseId !== courseId ||
          typeof policy.teacherReceiptRef !== 'string' || !policy.teacherReceiptRef.trim() || policy.teacherReceiptRef.length > 500 ||
          !record(policy.acceptance) || policy.acceptance.contractVerified !== false) return false;
        const { operationId, status, receipt, confirmation, releaseProof } = policy.acceptance;
        const result = decodeTronClassAcknowledgedReadbackResult({ operationId, status, receipt, confirmation }, { courseId });
        if (!result || policy.teacherConfirmedSubmissionId !== result.confirmation.submissionId ||
          !record(releaseProof) || typeof releaseProof.documentId !== 'string' || !HASH.test(releaseProof.documentId) ||
          typeof releaseProof.signature !== 'string' || !HASH.test(releaseProof.signature)) return false;
        const acceptedAt = instant(result.confirmation.confirmedAt);
        const reviewedAt = instant(policy.reviewedAt);
        const expiresAt = instant(policy.expiresAt);
        const op = await tx.get(db.doc(`${TRONCLASS_SUBMISSION_COLLECTION}/${releaseProof.documentId}`));
        const digest = acknowledgedFirstTextDigest(op, releaseProof.documentId, result);
        const at = now();
        return !!digest && acceptedAt <= reviewedAt && reviewedAt <= at && at < expiresAt &&
          timingSafeEqual(Buffer.from(releaseProof.signature, 'hex'), Buffer.from(mac(secret, releaseProof.documentId, digest, result), 'hex'));
      });
    } catch { return false; }
  };
}
