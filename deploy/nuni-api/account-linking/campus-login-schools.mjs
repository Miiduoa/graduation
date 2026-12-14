// TronClass schools whose authenticated profile may own a platform account.
// Each school's TronClass origin is the source issuer of its sign-in identity.
// Must match packages/shared/src/tronClassLoginSchools.ts (campus-login-schools.test.mjs).
// Listing a school here does not open it: the host also needs NUNI_CAMPUS_LOGIN_SCHOOLS.
export const CAMPUS_LOGIN_SCHOOLS = Object.freeze(Object.assign(Object.create(null), {
  pu: "https://tronclass.pu.edu.tw",
  thu: "https://ilearn.thu.edu.tw",
  nsysu: "https://elearn.nsysu.edu.tw",
  yuntech: "https://eclass.yuntech.edu.tw",
  cyut: "https://tronclass.cyut.edu.tw",
  cgust: "https://tronclass.cgust.edu.tw",
  ntut: "https://ntut.tronclass.com",
  ncut: "https://ncut.tronclass.com"
}));
export const PU_CAMPUS_LOGIN_SCHOOL = "pu";

const ISSUERS = Object.freeze(new Set(Object.values(CAMPUS_LOGIN_SCHOOLS)));

/** The source issuer of a listed school, or null for anything else. */
export function campusSchoolIssuer(schoolId) {
  return typeof schoolId === "string" && Object.hasOwn(CAMPUS_LOGIN_SCHOOLS, schoolId)
    ? CAMPUS_LOGIN_SCHOOLS[schoolId] : null;
}

/** Whether a stored credential issuer is one listed school's TronClass origin. */
export function isCampusSourceIssuer(issuer) {
  return typeof issuer === "string" && ISSUERS.has(issuer);
}

/**
 * Schools whose new sign-ins this host accepts. PU is always open; the setting
 * may add other listed schools. Unknown IDs are ignored and never open a school.
 */
export function enabledCampusLoginSchools(setting) {
  const wanted = new Set([PU_CAMPUS_LOGIN_SCHOOL, ...(typeof setting === "string" ? setting : "")
    .split(",").map(item => item.trim().toLowerCase()).filter(Boolean)]);
  return Object.freeze(Object.keys(CAMPUS_LOGIN_SCHOOLS).filter(schoolId => wanted.has(schoolId)));
}
