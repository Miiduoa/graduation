/** Structured campus-login logs. Never include account, password, cookies, tokens, names or IDs. */
type CampusLoginLogDetails = {
  code?: string;
  stage: string;
  hasId?: boolean;
  loginFieldPresent?: boolean;
  loginMatched?: boolean;
  idAliasConflict?: boolean;
  nestedUserMalformed?: boolean;
  sessionCookieCount?: number;
  sessionPathCoversProfile?: boolean;
  jsonContentType?: boolean;
  profileUrlPinned?: boolean;
  sessionRotated?: boolean;
  identityMatched?: boolean;
  sessionRotatedAgain?: boolean;
  consentReason?:
    | 'wrong_body_shape'
    | 'extra_key'
    | 'duplicate_key'
    | 'policy_version_mismatch'
    | 'terms_accepted'
    | 'adult_confirmed';
};

export function logCampusLoginFailure(details: CampusLoginLogDetails & { code: string }): void {
  console.info(JSON.stringify({ msg: 'campus_login_failure', ...details }));
}

export function logCampusLoginInfo(details: CampusLoginLogDetails): void {
  console.info(JSON.stringify({ msg: 'campus_login', ...details }));
}
