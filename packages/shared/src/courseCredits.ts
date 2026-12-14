/** School-provided course weight only; this never establishes earned credits. */
export function isCourseCredit(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 40 &&
    Math.round(value * 100) / 100 === value;
}

/** Missing or malformed school values stay unknown, including blank strings. */
export function readCourseCredit(value: unknown): number | null {
  if (isCourseCredit(value)) return value === 0 ? 0 : value;
  if (typeof value !== 'string' || value.length > 40) return null;
  const text = value.normalize('NFKC').trim();
  if (!/^\d+(?:\.\d+)?$/.test(text)) return null;
  // Validate before Number() so long fractions cannot round into a valid credit.
  if ((text.split('.')[1] ?? '').replace(/0+$/, '').length > 2) return null;
  const parsed = Number(text);
  return isCourseCredit(parsed) ? parsed : null;
}
