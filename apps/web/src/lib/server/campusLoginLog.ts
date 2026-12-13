/** Structured campus-login failures. Never include account, password, cookies, tokens, names or IDs. */
export function logCampusLoginFailure(details: {
  code: string;
  stage: string;
  hasId?: boolean;
  loginFieldPresent?: boolean;
  loginMatched?: boolean;
  loginKeys?: string[];
  loginValueTypes?: Record<string, 'string' | 'number' | 'other'>;
  loginValueLengths?: Record<string, number>;
  nestedUserPresent?: boolean;
  loginAliasPresent?: boolean;
  canonicalizableCount?: number;
  matchingCount?: number;
  conflictCount?: number;
  alternateConflictCount?: number;
  skippedNonCanonicalCount?: number;
  unreadableCount?: number;
  wouldMatchIf?: {
    stringifyInt?: boolean;
    skipNonCanonical?: boolean;
    stripS?: boolean;
    stripPuEduTw?: boolean;
    nfkc?: boolean;
    o365st?: boolean;
    studentNoStripEnds?: boolean;
  };
  typedLength?: number;
  typedCanonicalLength?: number;
  schoolMailboxPresent?: boolean;
  schoolMailboxMatched?: boolean;
  matchedBySchoolMailbox?: boolean;
  typedDigitsAreSuffix?: boolean;
  typedDigitsArePrefix?: boolean;
  typedDigitsAreSubstring?: boolean;
  typedDigitsAreStudentNoStripEnds?: boolean;
  distinctStudentNumberCount?: number;
  consentReason?:
    | 'wrong_body_shape'
    | 'extra_key'
    | 'duplicate_key'
    | 'policy_version_mismatch'
    | 'terms_accepted'
    | 'adult_confirmed';
  sessionCookieCount?: number;
  sessionPathCoversProfile?: boolean;
  jsonContentType?: boolean;
  profileUrlPinned?: boolean;
  sessionRotated?: boolean;
  identityMatched?: boolean;
  sessionRotatedAgain?: boolean;
}): void {
  console.info(JSON.stringify({ msg: 'campus_login_failure', ...details }));
}
