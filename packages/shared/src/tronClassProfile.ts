/** Display fields from one authenticated TronClass profile. These never grant a role or identity. */
export type TronClassProfileAffiliation = Readonly<{
  department: string | null;
  grade: string | null;
  className: string | null;
  program: string | null;
}>;

export type TronClassProfileDetails = Readonly<{
  displayName: string | null;
  loginName: string | null;
  /** Only the school's explicit user_no, never a number guessed from the login name. */
  userNo: string | null;
  email: string | null;
  avatarUrl: string | null;
  affiliation: TronClassProfileAffiliation | null;
}>;

type ProfileRecord = Record<string, unknown>;

const isControlCharacter = (character: string): boolean =>
  character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127;
const hasControlCharacter = (value: string): boolean => Array.from(value).some(isControlCharacter);

function record(value: unknown): ProfileRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null ? value as ProfileRecord : null;
}

function displayText(value: unknown, maximum: number): string | null {
  if (typeof value !== 'string') return null;
  return Array.from(value).filter(character => !isControlCharacter(character)).join('').trim().slice(0, maximum) || null;
}

function firstText(sources: ProfileRecord[], keys: readonly string[], maximum: number): string | null {
  for (const source of sources) {
    for (const key of keys) {
      const label = displayText(source[key], maximum);
      if (label) return label;
    }
  }
  return null;
}

/** Unit names may be a name object, a label string, or a separate *_name field. IDs are not names. */
function namedUnit(sources: ProfileRecord[], keys: readonly string[]): string | null {
  for (const source of sources) {
    for (const key of keys) {
      const value = source[key];
      const label = displayText(record(value)?.name ?? value, 100);
      if (label) return label;
    }
  }
  return null;
}

function userNumber(sources: ProfileRecord[]): string | null {
  const values = new Set<string>();
  for (const source of sources) {
    if (!Object.prototype.hasOwnProperty.call(source, 'user_no')) continue;
    const value = source.user_no;
    if (value === null || value === undefined || value === '') continue;
    const text = typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? String(value)
      : typeof value === 'string' ? value.trim() : '';
    if (!text || text.length > 128 || hasControlCharacter(text)) return null;
    values.add(text.toLowerCase());
  }
  return values.size === 1 ? [...values][0]! : null;
}

const EMAIL = /^[^\s@<>"'`\\,;:()[\]]{1,64}@[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)+$/;

function profileEmail(sources: ProfileRecord[]): string | null {
  for (const source of sources) {
    const value = typeof source.email === 'string' ? source.email.trim().toLowerCase() : '';
    if (value.length <= 254 && EMAIL.test(value)) return value;
  }
  return null;
}

function profileAvatar(sources: ProfileRecord[], origin: string): string | null {
  for (const source of sources) {
    for (const key of ['avatar_url', 'avatar_big_url', 'avatarUrl']) {
      const value = source[key];
      if (typeof value !== 'string' || !value.trim() || value.length > 2048 || hasControlCharacter(value)) continue;
      try {
        const url = new URL(value.trim(), origin);
        if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
      } catch { /* An invalid image URL does not prevent the other profile fields from syncing. */ }
    }
  }
  return null;
}

/**
 * Read only fields from this profile and its optional user object. Callers must
 * verify that profile's subject independently before saving school identity.
 */
export function readTronClassProfileDetails(body: unknown, origin: string): TronClassProfileDetails {
  const profile = record(body);
  const nested = profile && record(profile.user);
  const sources = profile ? nested ? [profile, nested] : [profile] : [];
  const affiliation: TronClassProfileAffiliation = {
    department: namedUnit(sources, ['department', 'department_name', 'departmentName']),
    grade: namedUnit(sources, ['grade', 'grade_name', 'gradeName']),
    className: namedUnit(sources, ['klass', 'klass_name', 'class_name', 'className']),
    program: namedUnit(sources, ['program', 'program_name', 'programName']),
  };
  return {
    displayName: firstText(sources, ['name', 'display_name', 'displayName'], 200),
    loginName: firstText(sources, ['login_name'], 128),
    userNo: userNumber(sources),
    email: profileEmail(sources),
    avatarUrl: profileAvatar(sources, origin),
    affiliation: Object.values(affiliation).some(Boolean) ? Object.freeze(affiliation) : null,
  };
}
