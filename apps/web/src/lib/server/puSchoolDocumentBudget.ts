import { Timestamp } from 'firebase-admin/firestore';

export const PU_SCHOOL_DOCUMENT_MAX_BYTES = 1_048_576;
/** Leave room for later claim metadata and differences at the storage boundary. */
export const PU_SCHOOL_DOCUMENT_RESERVE_BYTES = 16 * 1024;
export const PU_SCHOOL_DOCUMENT_BUDGET_BYTES = PU_SCHOOL_DOCUMENT_MAX_BYTES - PU_SCHOOL_DOCUMENT_RESERVE_BYTES;

const MAX_DEPTH = 20;
const MAX_NAME_BYTES = 1_500;
const MIN_TIMESTAMP_MS = -62_135_596_800_000;
const MAX_TIMESTAMP_MS = 253_402_300_799_999;
const stringBytes = (value: string) => Buffer.byteLength(value, 'utf8') + 1;
const plainRecord = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

function mapBytes(value: Record<string, unknown>, depth: number, ancestors: Set<object>): number {
  if (depth > MAX_DEPTH || ancestors.has(value) || Object.getOwnPropertySymbols(value).length) return Infinity;
  ancestors.add(value);
  try {
    let bytes = 32;
    // Descriptors avoid executing getters in an unsupported payload.
    for (const [key, field] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
      if (!field.enumerable) continue;
      const nameBytes = stringBytes(key);
      if (!key || nameBytes - 1 > MAX_NAME_BYTES || !('value' in field)) return Infinity;
      bytes += nameBytes + valueBytes(field.value, depth, ancestors);
      if (!Number.isFinite(bytes)) return Infinity;
    }
    return bytes;
  } finally {
    ancestors.delete(value);
  }
}

function valueBytes(value: unknown, depth: number, ancestors: Set<object>): number {
  if (value === null || typeof value === 'boolean') return 1;
  if (typeof value === 'string') return stringBytes(value);
  if (typeof value === 'number') return Number.isFinite(value) ? 8 : Infinity;
  if (value instanceof Date) {
    const milliseconds = Date.prototype.getTime.call(value);
    return milliseconds >= MIN_TIMESTAMP_MS && milliseconds <= MAX_TIMESTAMP_MS ? 8 : Infinity;
  }
  // Reads return SDK Timestamps; counting their internal object fields would
  // differ from the eight-byte timestamp that a subsequent set stores.
  if (value instanceof Timestamp) return Number.isInteger(value.seconds) &&
    value.seconds >= MIN_TIMESTAMP_MS / 1_000 && value.seconds <= Math.floor(MAX_TIMESTAMP_MS / 1_000) &&
    Number.isInteger(value.nanoseconds) && value.nanoseconds >= 0 && value.nanoseconds < 1_000_000_000 ? 8 : Infinity;
  if (Array.isArray(value)) {
    if (depth >= MAX_DEPTH || ancestors.has(value) || Object.getOwnPropertySymbols(value).length ||
        Object.keys(value).length !== value.length) return Infinity;
    ancestors.add(value);
    try {
      let bytes = 0;
      for (let index = 0; index < value.length; index += 1) {
        const element = Object.getOwnPropertyDescriptor(value, String(index));
        if (!element || !('value' in element) || Array.isArray(element.value)) return Infinity;
        bytes += valueBytes(element.value, depth + 1, ancestors);
        if (!Number.isFinite(bytes)) return Infinity;
      }
      return bytes;
    } finally {
      ancestors.delete(value);
    }
  }
  return plainRecord(value) ? mapBytes(value, depth + 1, ancestors) : Infinity;
}

/**
 * Firestore storage accounting for the primitive/map/array/date school records.
 * Includes the complete relative document path, every field name, the extra
 * byte per UTF-8 string, and 32 bytes per map (including the document). Arrays sum their
 * values; they do not add JSON brackets or commas. No document is changed.
 *
 * https://firebase.google.com/docs/firestore/storage-size
 * https://firebase.google.com/docs/firestore/quotas
 *
 * Unsupported or malformed shapes return Infinity, never an underestimate.
 * This is a capacity guard, not a replacement for the school schema decoders.
 */
export function estimatePuSchoolDocumentBytes(path: string, data: unknown): number {
  try {
    if (typeof path !== 'string' || !plainRecord(data)) return Infinity;
    const segments = path.split('/');
    if (segments.length < 2 || segments.length % 2 !== 0 || segments.some(segment =>
      !segment || segment === '.' || segment === '..' || Buffer.byteLength(segment, 'utf8') > MAX_NAME_BYTES,
    )) return Infinity;
    const nameBytes = 16 + segments.reduce((total, segment) => total + stringBytes(segment), 0);
    if (nameBytes > 6 * 1024) return Infinity;
    return nameBytes + mapBytes(data, 0, new Set());
  } catch {
    return Infinity;
  }
}

export function fitsPuSchoolDocument(path: string, data: unknown, options: { reserveBytes?: number } = {}): boolean {
  const reserveBytes = options.reserveBytes ?? PU_SCHOOL_DOCUMENT_RESERVE_BYTES;
  return Number.isSafeInteger(reserveBytes) && reserveBytes >= 0 && reserveBytes <= PU_SCHOOL_DOCUMENT_MAX_BYTES &&
    estimatePuSchoolDocumentBytes(path, data) <= PU_SCHOOL_DOCUMENT_MAX_BYTES - reserveBytes;
}
