export type CampusQrAction =
  | { kind: 'friend'; uid: string }
  | { kind: 'group'; joinCode: string }
  | { kind: 'link'; url: string }
  | { kind: 'unsupported'; purpose: 'attendance' | 'group' | 'other' }
  | { kind: 'text'; text: string }
  | { kind: 'invalid' };

export function validQrId(value: unknown, maxLength = 160): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= maxLength &&
    value.trim() === value &&
    value !== '.' &&
    value !== '..' &&
    !/[\\\p{Cf}\uFFFD]/u.test(value) &&
    !/[\s/]/.test(value) &&
    !Array.from(value).some(
      (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    )
  );
}

export function parseCampusQrAction(raw: string): CampusQrAction {
  const value = raw.trim();
  if (!value || value.length > 4096) return { kind: 'invalid' };
  if (value.startsWith('{')) {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed.qrToken === 'string' && typeof parsed.sessionId === 'string')
        return { kind: 'unsupported', purpose: 'attendance' };
    } catch {
      /* Plain text is still shareable. */
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) && /[\s\\\p{Cc}\p{Cf}]/u.test(value))
    return { kind: 'invalid' };
  try {
    const url = new URL(value);
    if (url.protocol === 'campusone:' && url.hostname === 'classroom' && url.pathname === '/join')
      return { kind: 'unsupported', purpose: 'attendance' };
    if (url.protocol === 'nuni-club:') return { kind: 'unsupported', purpose: 'other' };
    if (url.protocol === 'campus:') {
      if (url.username || url.password || url.port || url.hash) return { kind: 'invalid' };
      if (url.hostname === 'add-friend') {
        const entries = Array.from(url.searchParams.entries());
        const uid = url.searchParams.get('uid');
        return /^campus:\/\/add-friend\/?\?uid=[^&#]+$/i.test(value) &&
          entries.length === 1 &&
          entries[0][0] === 'uid' &&
          validQrId(uid, 128)
          ? { kind: 'friend', uid }
          : { kind: 'invalid' };
      }
      if (url.hostname === 'group') {
        const match = /^campus:\/\/group\/join\/([a-z0-9]{8})$/i.exec(value);
        return match && !url.search
          ? { kind: 'group', joinCode: match[1].toUpperCase() }
          : { kind: 'unsupported', purpose: 'group' };
      }
      if (url.hostname === 'checkin' || url.hostname === 'attendance') {
        // Legacy checksums are not attendance authorization. Never reinterpret them as private tokens.
        return { kind: 'unsupported', purpose: 'attendance' };
      }
      return { kind: 'unsupported', purpose: 'other' };
    }
    if ((url.protocol === 'https:' || url.protocol === 'http:') && url.hostname) {
      if (!/^https?:\/\/[^/]/i.test(value) || url.username || url.password)
        return { kind: 'invalid' };
      return { kind: 'link', url: url.toString() };
    }
    return { kind: 'unsupported', purpose: 'other' };
  } catch {
    return /^[a-z][a-z0-9+.-]*:/i.test(value) ? { kind: 'invalid' } : { kind: 'text', text: value };
  }
}

export function buildAddFriendDeepLink(uid: string): string {
  return 'campus://add-friend?uid=' + encodeURIComponent(uid.trim());
}
