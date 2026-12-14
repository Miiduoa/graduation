import { campusSourceSubject } from "./campus-login-assertion.mjs";
import { isCampusSourceIssuer } from "./campus-login-schools.mjs";

// These credentials establish ownership of a platform account, never campus eligibility.
// A TronClass credential from any listed school stays valid; opening new sign-ins is the verifier's job.
export function trustedPlatformEntryCredential(row) {
  if (row?.state !== "active" || row.verified_at == null || typeof row.provider_subject !== "string" ||
      !row.provider_subject.length || row.provider_subject.length > 255 || row.provider_subject.trim() !== row.provider_subject ||
      /[\u0000-\u001f\u007f]/u.test(row.provider_subject)) return false;
  if (row.method === "tronclass") return isCampusSourceIssuer(row.provider_issuer) && campusSourceSubject(row.provider_subject);
  return row.method === "google" && row.provider_issuer === "https://accounts.google.com" ||
    row.method === "apple" && row.provider_issuer === "https://appleid.apple.com";
}
